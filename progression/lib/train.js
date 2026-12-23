// Monter un métier : quelles recettes fabriquer, et quelles ressources chercher
// pour elles, selon l'XP gagnée pour l'effort. Les ressources viennent des zones
// du niveau du personnage ou des donjons qu'il peut faire.

import { jobLevel } from "asterobot:character";
import { query } from "asterobot:gamedata";

import { WORKSHOPS } from "./craft.js";
import { TRIP, WORKSHOP, effortOf } from "./effort.js";
import { jobState } from "./jobs.js";

// Au-delà de cinq fabrications, une recette ne constitue pas un plan pour
// gagner le prochain niveau. On peut encore la faire si aucune ne suffit.
const BATCH = 5;
const recipes = new Map();

// L'XP d'une fabrication, avec le coefficient de l'objet ou de son type.
export function craftXp(itemLevel, job, ratio) {
  if (job - 100 > itemLevel) {
    return 0;
  }

  return Math.floor(20 * itemLevel / ((Math.max(0, job - itemLevel) ** 1.1) / 10 + 1) * ratio / 100);
}

// L'XP qui sépare deux niveaux de métier.
export function jobXp(from, to) {
  return 10 * to * (to - 1) - 10 * from * (from - 1);
}

async function recipesOf(job) {
  if (!recipes.has(job)) {
    const { rows, truncated } = await query(
      `SELECT r.result_id, r.result_level, x.craft_xp_ratio, ty.craft_xp_ratio
         FROM recipes r JOIN items x ON x._id = r.result_id
         LEFT JOIN item_types ty ON ty._id = x.type_id
        WHERE r.job_id = ? AND r._id = (SELECT MIN(_id) FROM recipes WHERE result_id = r.result_id)`,
      [job], { limit: 5000 },
    );

    if (truncated) {
      throw new Error("la liste des recettes du métier est incomplète");
    }

    recipes.set(job, rows.map(([item, level, own, type]) => ({
      item: Number(item),
      level: Number(level),
      ratio: Number(own ?? -1) >= 0 ? Number(own) : Number(type ?? -1) >= 0 ? Number(type) : 100,
    })));
  }

  return recipes.get(job);
}

// Calcule le prochain niveau à gagner, puis recommence après chaque série.
// Une recette déjà financée par les sacs et la banque est prioritaire si elle
// suffit. Sinon les trajets, drops, récoltes et donjons sont comparés entre
// toutes les recettes qui permettent de passer le niveau en une série.
export async function trainingStep(job, target, tools) {
  const level = jobLevel(job) ?? 0;

  if (WORKSHOPS[job] === undefined || level === 0 || level >= target) {
    return undefined;
  }

  const state = jobState(job);
  const remaining = state.level === level && state.next > state.xp ? state.next - state.xp : jobXp(level, level + 1);
  const candidates = [];

  for (const { item, level: itemLevel, ratio } of await recipesOf(job)) {
    const xp = itemLevel <= level ? craftXp(itemLevel, level, ratio) : 0;

    if (xp > 0 && !tools.aside.has(item)) {
      const count = Math.min(BATCH, Math.ceil(remaining / xp));

      candidates.push({ item, xp, count, completes: xp * count >= remaining });
    }
  }

  candidates.sort((a, b) => b.xp - a.xp || a.item - b.item);

  const full = candidates.filter((candidate) => candidate.completes);
  const ready = await readyStep(candidates, remaining, tools);

  if (ready?.total >= remaining) return ready.step;

  const source = resourceSources(tools);
  const milestone = await gatherStep(full, remaining, source, tools);

  if (milestone !== undefined) return milestone;
  if (ready !== undefined) return ready.step;

  return gatherStep(candidates.filter((candidate) => !candidate.completes), remaining, source, tools);
}

// Fabriquer avec les réserves reste utile quand aucun plan ne peut faire
// passer le niveau. Comparer les séries réellement fabricables, même si la
// première fabrication est un ingrédient intermédiaire.
async function readyStep(candidates, remaining, { plan, aside }) {
  let best;

  for (const { item, xp, count } of candidates) {
    if (best?.total >= remaining && xp * BATCH < remaining) break;

    const single = await plan.make(item, 1);

    if (single === undefined || aside.has(single.item)) continue;

    for (let times = count; times > 0; times -= 1) {
      const craft = times === 1 ? single : await plan.make(item, times);

      if (craft === undefined || aside.has(craft.item)) continue;

      const total = times * xp;
      const score = Math.min(total, remaining) / (WORKSHOP + times + (craft.item === item ? 0 : WORKSHOP));

      if (best === undefined || (total >= remaining && best.total < remaining)
        || ((total >= remaining) === (best.total >= remaining) && score > best.score)) {
        best = { total, score, step: { craft, made: item, count: times } };
      }
      if (times === 1 && craft.item === item && total >= remaining) return best;

      break;
    }
  }

  return best;
}

// Une seule recherche d'origine par ingrédient pour comparer les recettes.
// Les achats restent soumis aux règles habituelles et servent si aucun
// trajet de collecte, de drop ou de donjon n'est disponible pour cet objet.
function resourceSources({ find, inside, buy }) {
  const cache = new Map();

  return (item) => {
    if (!cache.has(item)) {
      cache.set(item, (async () => await find(item, 1) ?? await inside?.(item, 1, buy !== undefined) ?? await buy?.(item, 1))());
    }

    return cache.get(item);
  };
}

async function gatherStep(candidates, remaining, source, { plan, find, inside, keyCost, buy }) {
  let best;
  let bestScore = 0;

  for (const { item: made, xp, count } of candidates) {
    const total = xp * count;
    const useful = Math.min(total, remaining);

    // Une série avec des ingrédients à récupérer implique au moins un trajet,
    // un passage à l'atelier et les fabrications qui y seront lancées.
    if (useful / (WORKSHOP + TRIP + count) <= bestScore) continue;

    const missing = await plan.requirements(made, count);

    if (missing === undefined || missing.size === 0) continue;

    const wanted = [];

    for (const [item, quantity] of missing) {
      const search = await source(item);

      if (search === undefined) break;

      wanted.push({ item, quantity, search });
    }

    if (wanted.length !== missing.size) continue;

    const effort = await effortOf(wanted, (dungeon, times) => keyCost(dungeon, times, buy !== undefined));
    if (!Number.isFinite(effort.cost)) continue;

    const cost = effort.cost + count + effort.buys;
    const score = useful / cost;

    if (score <= bestScore) continue;

    // Un passage en donjon peut donner d'autres ingrédients. Les achats
    // viennent une fois que les ressources à chercher sont réunies.
    const next = wanted.find(({ search }) => search.dungeon !== undefined)
      ?? wanted.find(({ search }) => search.buy !== true);
    const step = { made, count, missing, choice: { total, remaining, effort: { ...effort, cost } } };

    if (next === undefined) {
      best = { ...step, buy: missing };
    } else {
      const search = next.search.dungeon !== undefined
        ? await inside(next.item, next.quantity, buy !== undefined)
        : await find(next.item, next.quantity);

      if (search === undefined) continue;

      best = { ...step, search: { ...search, needs: missing } };
    }

    bestScore = score;
  }

  return best;
}
