// Ce que coûte une liste de ressources à trouver, en « monstres à battre ».
// Une estimation : sans la prospection, ni le danger des combats.

import { query } from "asterobot:gamedata";

import { possible } from "./hunt.js";

// Une récolte donne à peu près tant d'objets, et vaut tant de monstres.
const PER_HARVEST = 5;
const HARVEST = 0.5;

// Aller dans une zone ou un donjon, et aller à l'atelier, en monstres.
export const TRIP = 10;
export const WORKSHOP = 10;

// Monstres par salle pour un personnage seul. Tous sont comptés, alors que
// dans une zone seuls ceux qui donnent l'objet le sont : cela tient lieu de
// difficulté en plus.
const PER_ROOM = 4;

// Passages dans des donjons pour une même série de fabrications, au plus.
const MAX_RUNS = 10;

const rates = new Map();
const kinds = new Map();

// Les chances qu'a chaque monstre de donner cet objet : { monstre: 0 à 1 }.
export async function dropRates(item) {
  if (!rates.has(item)) {
    const { rows } = await query(
      `SELECT d.monster_id, d.min_drop_percentage, d.criterions FROM monsters__drops d
         JOIN monsters m ON m._id = d.monster_id AND (m.flags & 8) = 0
        WHERE d.object_id = ?`,
      [item], { limit: 1000 },
    );

    rates.set(item, rows);
  }

  const found = new Map();

  // Les conditions changent avec le niveau et les métiers.
  for (const [monster, percent, criterion] of rates.get(item)) {
    if (possible(criterion) && Number(percent) > 0) {
      found.set(Number(monster), Math.max(found.get(Number(monster)) ?? 0, Math.min(1, Number(percent) / 100)));
    }
  }

  return found;
}

// Combien un passage dans le donjon donne de cet objet, en moyenne.
export async function perRun(dungeon, item) {
  if (!kinds.has(dungeon.id)) {
    const { rows } = await query(
      `SELECT DISTINCT sm.value FROM sub_areas s JOIN sub_areas__monsters sm ON sm._parent_id = s._id
         JOIN monsters m ON m._id = sm.value AND (m.flags & 8) = 0
        WHERE s.dungeon_id = ?`,
      [dungeon.id], { limit: 1000 },
    );

    kinds.set(dungeon.id, rows.map(([monster]) => Number(monster)));
  }

  const chances = await dropRates(item);
  const others = kinds.get(dungeon.id).filter((monster) => !dungeon.bosses.includes(monster));
  const each = others.length > 0 ? Math.max(0, monstersIn(dungeon) - dungeon.bosses.length) / others.length : 0;

  return dungeon.bosses.reduce((sum, boss) => sum + (chances.get(boss) ?? 0), 0)
    + others.reduce((sum, monster) => sum + (chances.get(monster) ?? 0) * each, 0);
}

export function monstersIn(dungeon) {
  return Math.max(1, dungeon.rooms.length) * PER_ROOM;
}

// L'effort pour ces recherches : { item, quantity, search }, search étant ce
// que le script fera vraiment (une zone, un donjon, ou un achat).
// keyCost(donjon, passages) est l'effort des clefs à préparer. Rend { cost,
// kills, harvests, buys, runs, places }, cost à Infinity si c'est impossible.
export async function effortOf(wanted, keyCost) {
  // Un monstre qui donne plusieurs objets n'est compté qu'une fois.
  const kills = new Map();
  const places = new Set();
  const runs = new Map();
  let harvests = 0;
  let buys = 0;

  for (const { item, quantity, search } of wanted) {
    if (search.buy === true) {
      buys += quantity;
      places.add("achat");
    } else if (search.dungeon !== undefined) {
      const gain = await perRun(search.dungeon, item);

      if (!(gain > 0)) {
        return { cost: Infinity };
      }

      places.add(`donjon ${search.dungeon.id}`);
      runs.set(search.dungeon, Math.max(runs.get(search.dungeon) ?? 0, Math.ceil(quantity / gain)));
    } else if (search.monsters.length === 0) {
      places.add(search.zone.id);
      harvests += Math.ceil(quantity / PER_HARVEST);
    } else {
      const chances = await dropRates(item);
      const best = search.monsters.filter((monster) => chances.has(monster))
        .sort((a, b) => chances.get(b) - chances.get(a))[0];

      if (best === undefined) {
        return { cost: Infinity };
      }

      const key = `${search.zone.id}/${best}`;

      places.add(search.zone.id);
      kills.set(key, Math.max(kills.get(key) ?? 0, quantity / chances.get(best)));
    }
  }

  const beaten = [...kills.values()].reduce((sum, count) => sum + count, 0);
  let cost = beaten + harvests * HARVEST + places.size * TRIP + WORKSHOP;

  if ([...runs.values()].reduce((sum, times) => sum + times, 0) > MAX_RUNS) {
    return { cost: Infinity };
  }

  for (const [dungeon, times] of runs) {
    cost += times * monstersIn(dungeon) + await keyCost(dungeon, times);
  }

  return {
    cost, harvests, buys, places: places.size,
    kills: Math.round(beaten),
    runs: [...runs].map(([dungeon, times]) => ({ dungeon, times })),
  };
}

