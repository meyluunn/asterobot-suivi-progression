// Ce qu'il manque pour fabriquer les objets voulus, et où le trouver.

import { query } from "asterobot:gamedata";

import { owned } from "./bank.js";
import { possible, possibleLater } from "./hunt.js";

// Profondeur des recettes d'ingrédients suivies.
const DEPTH = 6;

const recipes = new Map();
const origins = new Map();
const harvestable = new Map();

// Toute ressource d'un métier de récolte, même si aucune zone n'est connue.
export async function isHarvestable(item) {
  if (!harvestable.has(item)) {
    const { rows } = await query("SELECT 1 FROM skills WHERE gathered_ressource_item = ? LIMIT 1", [item], { limit: 1 });
    harvestable.set(item, rows.length > 0);
  }
  return harvestable.get(item);
}

// Les ids des objets nommés, sans ceux qui n'ont pas de recette ni ceux dont
// le nom désigne plusieurs objets.
export async function itemsNamed(names) {
  const ids = [];

  for (const name of names) {
    const { rows } = await query(
      `SELECT n.record_id, EXISTS(SELECT 1 FROM recipes r WHERE r.result_id = n.record_id)
         FROM _names n WHERE n.record_table = 'items' AND n.language = 'fr' AND n.ordinal = 0 AND n.name = ?`,
      [name],
    );

    if (rows.length === 1 && Number(rows[0][1]) === 1) {
      ids.push(Number(rows[0][0]));
    }
  }

  return ids;
}

// Les ids des Dofus, familiers, montiliers et montures nommés qui n'ont pas de
// recette : ils s'achètent. Un nom qui en désigne plusieurs est ignoré.
export async function boughtNamed(names) {
  const ids = [];

  for (const name of names) {
    const { rows } = await query(
      `SELECT i._id FROM _names n JOIN items i ON i._id = n.record_id
        WHERE n.record_table = 'items' AND n.language = 'fr' AND n.ordinal = 0 AND n.name = ?
          AND i.type_id IN (18, 23, 121, 331, 332, 333)
          AND NOT EXISTS (SELECT 1 FROM recipes r WHERE r.result_id = i._id)`,
      [name],
    );

    if (rows.length === 1) {
      ids.push(Number(rows[0][0]));
    }
  }

  return ids;
}

// Ce qu'il manque pour avoir une fois chaque objet de targets : quantité par
// ressource de base. Ce que le personnage possède n'est compté qu'une fois.
export async function missingFor(targets) {
  return (await countFor(targets)).missing;
}

// Les ingrédients de la dernière pièce de targets, une fois les autres
// servies : ce que le personnage en a et ce qu'il en faut.
export async function partsOf(targets) {
  return [...(await countFor(targets)).parts].map(([item, part]) => ({ item, ...part }));
}

async function countFor(targets) {
  const stock = new Map();
  const missing = new Map();
  const parts = new Map();
  let last = false;

  const note = (item, have, quantity) => {
    if (last && quantity > 0) {
      const part = parts.get(item) ?? { have: 0, need: 0 };

      parts.set(item, { have: part.have + have, need: part.need + quantity });
    }
  };

  const take = (item, quantity) => {
    const left = stock.get(item) ?? owned(item);
    const used = Math.min(left, quantity);

    stock.set(item, left - used);

    return quantity - used;
  };

  const need = async (item, quantity, depth) => {
    const left = take(item, quantity);

    note(item, quantity - left, quantity - left);

    if (left === 0) {
      return;
    }

    const recipe = depth < DEPTH ? await recipeOf(item) : [];

    if (recipe.length === 0) {
      missing.set(item, (missing.get(item) ?? 0) + left);
      note(item, 0, left);
      return;
    }

    for (const [ingredient, count] of recipe) {
      await need(ingredient, count * left, depth + 1);
    }
  };

  for (const [index, target] of targets.entries()) {
    last = index === targets.length - 1;
    await need(target, 1, 0);
  }

  return { missing, parts };
}

export async function recipeOf(item) {
  if (!recipes.has(item)) {
    // Ce qui se récolte n'est jamais fabriqué.
    const { rows } = await query(
      `SELECT i.value, q.value FROM recipes r
         JOIN recipes__ingredient_ids i ON i._parent_id = r._id
         JOIN recipes__quantities q ON q._parent_id = r._id AND q._idx = i._idx
        WHERE r._id = (SELECT MIN(_id) FROM recipes WHERE result_id = ?)
          AND NOT EXISTS (SELECT 1 FROM skills k WHERE k.gathered_ressource_item = ?)`,
      [item, item],
    );

    recipes.set(item, rows.map(([id, count]) => [Number(id), Number(count)]));
  }

  return recipes.get(item);
}

// D'où vient une ressource, maintenant : les monstres par zone, les zones où
// elle se récolte, et les donjons dont un boss la donne. Un drop dont la
// condition n'est pas remplie (la viande, sans le niveau de Chasseur ou sans
// arme de chasse) ne compte pas.
export async function originOf(item) {
  const { drops, harvest, bosses } = await rowsOf(item);
  const monsters = new Map();

  for (const [zone, monster, criterion] of drops) {
    if (possible(criterion)) {
      monsters.set(Number(zone), [...(monsters.get(Number(zone)) ?? []), Number(monster)]);
    }
  }

  return {
    monsters,
    harvest: new Set(harvest.map(([zone]) => Number(zone))),
    dungeons: new Set(bosses.filter(([, criterion]) => possible(criterion)).map(([id]) => Number(id))),
  };
}

// Cette ressource de base pourra-t-elle venir, maintenant ou plus tard, d'une
// zone (inZone) ou du boss d'un donjon (inDungeon) que le script fait ? Sinon,
// il faut l'acheter.
export async function canCome(item, { inZone, inDungeon }) {
  if ((await recipeOf(item)).length > 0) {
    return true;
  }

  const { drops, harvest, bosses } = await rowsOf(item);

  return harvest.some(([zone]) => inZone(Number(zone)))
    || drops.some(([zone, , criterion]) => possibleLater(criterion) && inZone(Number(zone)))
    || bosses.some(([id, criterion]) => possibleLater(criterion) && inDungeon(Number(id)));
}

async function rowsOf(item) {
  if (!origins.has(item)) {
    const drops = await query(
      `SELECT DISTINCT sm._parent_id, d.monster_id, d.criterions FROM monsters__drops d
         JOIN monsters m ON m._id = d.monster_id AND (m.flags & 8) = 0
         JOIN sub_areas__monsters sm ON sm.value = d.monster_id
        WHERE d.object_id = ?`,
      [item], { limit: 5000 },
    );
    const harvest = await query("SELECT DISTINCT _parent_id FROM sub_areas__harvestables WHERE value = ?", [item], { limit: 1000 });
    const bosses = await query(
      `SELECT DISTINCT d.id, m.criterions FROM dungeons d, json_each(d.bosses) b
         JOIN monsters__drops m ON m.monster_id = CAST(b.value AS INTEGER)
        WHERE m.object_id = ?`,
      [item], { limit: 1000 },
    );

    origins.set(item, { drops: drops.rows, harvest: harvest.rows, bosses: bosses.rows });
  }

  return origins.get(item);
}
