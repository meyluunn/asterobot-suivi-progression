// Les kamas une fois le stuff terminé, ou en mode kamas : quelles activités essayer, ce qu'elles
// rapportent vraiment par heure, et ce qui se vend.

import { character, jobLevel } from "asterobot:character";
import { query, record } from "asterobot:gamedata";

import { WORKSHOPS, craftRecipe } from "./craft.js";
import { possible } from "./hunt.js";
import { averagePrice } from "./market.js";
import { originOf } from "./needs.js";
import { load, store } from "./store.js";

// Activités essayées par famille avant de garder la meilleure, et temps après
// lequel une mesure est refaite.
const TRIES = 3;
const MEASURE = 7 * 24 * 3600 * 1000;

// Ou après tant de niveaux gagnés.
const LEVELS = 10;

// Jours d'historique regardés, et objets qu'un tour peut mettre en vente.
const DAYS = 7;
const DAY = 24 * 3600 * 1000;
const SUPPLY = 200;

// Recettes regardées, les plus chères d'abord.
const RECIPES = 60;

// Types d'objets tous identiques : consommables et ressources.
const IDENTICAL = [6, 9];

// Fabrications par tour : un équipement se vend à l'unité.
const BATCH = 10;
const GEAR_BATCH = 2;

// Lots d'un même objet en attente avant d'arrêter d'en faire.
const MAX_LOTS = 20;
const MAX_GEAR = 2;

const dropsOf = new Map();
let recipeRows;

// L'activité en cours.
let trying;

// Un lot du script est parti (sold) ou attend encore après deux jours.
export function noteSale(item, sold) {
  const sales = load("sales") ?? {};
  const one = sales[item] ?? { sold: 0, unsold: 0 };

  store("sales", { ...sales, [item]: sold ? { ...one, sold: one.sold + 1 } : { ...one, unsold: one.unsold + 1 } });
}

// La valeur d'un objet : son prix moyen, baissé s'il se vend mal.
export function worth(item) {
  const { sold = 0, unsold = 0 } = (load("sales") ?? {})[item] ?? {};
  const seen = historyOf(item);

  // Sans historique, le prix moyen du jeu. Avec, ce que le serveur achète par
  // jour est comparé à ce qu'un tour peut mettre en vente.
  const price = seen === undefined ? averagePrice(item) : Math.min(seen.price, averagePrice(item));
  const demand = seen === undefined ? 1 : seen.volume / (seen.volume + (identical(item) ? SUPPLY : 1));

  return price * demand * (sold + 1) / (sold + unsold + 1);
}

// Garde le prix médian et la quantité par jour des sept derniers jours, sans
// aujourd'hui, qui n'est pas fini. Un jour sans vente compte pour zéro.
export function noteHistory(item, days) {
  const today = new Date().setUTCHours(0, 0, 0, 0);
  const recent = days.filter(({ date, price }) => date < today && date >= today - DAYS * DAY && price > 0);
  const prices = recent.map(({ price }) => price).sort((a, b) => a - b);
  const price = prices.length > 0 ? prices[Math.floor((prices.length - 1) / 2)] : 0;
  const volume = recent.reduce((sum, { quantity }) => sum + quantity, 0) / DAYS;

  store("history", { ...(load("history") ?? {}), [item]: { price, volume: Math.round(volume), date: Date.now() } });
}

function historyOf(item) {
  const seen = (load("history") ?? {})[item];

  return seen !== undefined && Date.now() - seen.date < MEASURE ? seen : undefined;
}

// Les objets dont l'historique manque, pour le prochain passage à l'hôtel de
// vente.
const wanted = new Set();

export function wantHistory(item) {
  if (historyOf(item) === undefined) {
    wanted.add(item);
  }
}

export function wantedHistory() {
  return [...wanted].filter((item) => historyOf(item) === undefined);
}

// Ce qu'un tour a rapporté par heure. Les suivants comptent pour moitié.
export function noteRound(key, kamas, time) {
  const rates = load("rates") ?? {};
  const rate = kamas * 3600 * 1000 / Math.max(time, 60000);
  const old = rates[key];

  store("rates", { ...rates, [key]: { rate: old?.rate > 0 ? (old.rate + rate) / 2 : rate, date: Date.now(), level: character().level ?? 0 } });
  trying = undefined;

  return rate;
}

export function startRound(key) {
  trying = key;
}

// Une mort pendant un tour : cette activité ne rapporte rien.
export function noteDeath() {
  if (trying !== undefined) {
    store("rates", { ...(load("rates") ?? {}), [trying]: { rate: 0, date: Date.now(), level: character().level ?? 0 } });
    trying = undefined;
  }
}

// L'activité à faire : les meilleures de chaque famille sont essayées, puis
// celle qui rapporte le plus est gardée.
export function pick(activities) {
  const rates = load("rates") ?? {};
  const level = character().level ?? 0;
  const measured = ({ key }) => Date.now() - (rates[key]?.date ?? 0) < MEASURE
    && level - (rates[key].level ?? level) < LEVELS;

  for (const family of new Set(activities.map((one) => one.family))) {
    const untried = activities.filter((one) => one.family === family)
      .sort((a, b) => b.estimate - a.estimate).slice(0, TRIES).find((one) => !measured(one));

    if (untried !== undefined) {
      return untried;
    }
  }

  return activities.filter((one) => measured(one) && rates[one.key].rate > 0)
    .sort((a, b) => rates[b.key].rate - rates[a.key].rate)[0];
}

export function rateOf(key) {
  return (load("rates") ?? {})[key]?.rate;
}

// Les zones dont les monstres donnent le plus : { zone, monsters, estimate }.
// L'estimation est la valeur moyenne d'un monstre, sans la prospection.
export async function dropChoices(zones, avoid, least) {
  const found = [];

  for (const zone of zones) {
    if (!dropsOf.has(zone.id)) {
      const { rows } = await query(
        `SELECT DISTINCT d.monster_id, d.object_id, d.min_drop_percentage, d.criterions
           FROM sub_areas__monsters sm
           JOIN monsters m ON m._id = sm.value AND (m.flags & 8) = 0
           JOIN monsters__drops d ON d.monster_id = m._id
          WHERE sm._parent_id = ?`,
        [zone.id], { limit: 5000 },
      );

      dropsOf.set(zone.id, rows);
    }

    const values = new Map();
    const best = new Map();

    for (const [monster, item, percent, criterion] of dropsOf.get(zone.id)) {
      const id = Number(item);

      if (possible(criterion) && !avoid.has(id) && identical(id) && averagePrice(id) >= Math.max(1, least)) {
        const value = worth(id) * Number(percent) / 100;

        values.set(Number(monster), (values.get(Number(monster)) ?? 0) + value);
        best.set(id, Math.max(best.get(id) ?? 0, value));
      }
    }

    if (values.size > 0) {
      found.push({
        zone,
        items: [...best].sort((a, b) => b[1] - a[1]).slice(0, TRIES).map(([id]) => id),
        estimate: [...values.values()].reduce((sum, value) => sum + value, 0) / values.size,
      });
    }
  }

  return found.sort((a, b) => b.estimate - a.estimate);
}

// Les recettes qui valent plus que leurs ingrédients, quand tous viennent des
// zones ouvertes : { recipe, count, sources, estimate }. tax est la part
// gardée par l'hôtel de vente. allowed(objet) dit si le script peut le vendre.
export async function craftChoices(zones, avoid, least, allowed, tax = 0.02) {
  if (recipeRows === undefined) {
    const all = [];

    // Métier par métier : une requête rend 5 000 lignes au plus.
    for (const job of Object.keys(WORKSHOPS).map(Number)) {
      const { rows } = await query("SELECT result_id, result_level FROM recipes WHERE job_id = ?", [job], { limit: 5000 });

      all.push(...rows.map(([item, level]) => ({ item: Number(item), job, level: Number(level) })));
    }

    recipeRows = all;
  }

  const open = new Map(zones.map((zone) => [zone.id, zone]));
  const candidates = recipeRows
    .filter(({ item, job, level }) => WORKSHOPS[job] !== undefined && (jobLevel(job) ?? 0) >= level
      && averagePrice(item) >= Math.max(1, least) && !avoid.has(item) && allowed(item))
    .sort((a, b) => worth(b.item) - worth(a.item));
  const found = [];
  let looked = 0;

  for (const { item } of candidates) {
    if (looked >= RECIPES) {
      break;
    }

    const recipe = await craftRecipe(item);

    if (recipe === undefined || recipe.harvested || recipe.ingredients.some(({ id }) => avoid.has(id) || averagePrice(id) <= 0)) {
      continue;
    }

    const cost = recipe.ingredients.reduce((sum, { id, quantity }) => sum + worth(id) * quantity, 0);
    const profit = worth(item) * (1 - tax) - cost;

    if (profit <= 0) {
      continue;
    }

    looked += 1;

    const sources = [];

    for (const { id } of recipe.ingredients) {
      const origin = await originOf(id);
      const zone = [...origin.harvest, ...origin.monsters.keys()].map((one) => open.get(one)).find((one) => one !== undefined);

      if (zone === undefined) {
        break;
      }

      sources.push({ id, zone, monsters: origin.harvest.has(zone.id) ? [] : origin.monsters.get(zone.id) });
    }

    if (sources.length === recipe.ingredients.length) {
      const units = recipe.ingredients.reduce((sum, { quantity }) => sum + quantity, 0);

      found.push({ recipe, sources, count: identical(item) ? BATCH : GEAR_BATCH, estimate: worth(item) / units });
    }
  }

  return found.sort((a, b) => b.estimate - a.estimate);
}

// Une ressource ou un consommable, sans caractéristiques à lui.
export function identical(item) {
  const type = record("item_types", Number(record("items", item)?.type_id ?? 0));

  return IDENTICAL.includes(Number(type?.super_type_id));
}

// Les objets dont assez de lots du script attendent déjà d'être vendus.
export function saturated() {
  const counts = new Map();

  for (const lots of Object.values(load("lots") ?? {})) {
    for (const { item } of Object.values(lots)) {
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }
  }

  return [...counts].filter(([item, count]) => count >= (identical(item) ? MAX_LOTS : MAX_GEAR)).map(([item]) => item);
}

export function endgameLevel() {
  return (character().level ?? 0) >= 200;
}

// Les équipements fabriqués pour être vendus.
export function craftedGear() {
  return new Set((load("crafted") ?? []).map(Number));
}

export function addCrafted(item) {
  store("crafted", [...craftedGear().add(item)]);
}
