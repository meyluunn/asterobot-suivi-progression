// La fabrication, comme dans les captures du 29/11/2026 : ouvrir l'atelier,
// donner l'id de l'objet voulu (le jeu place les ingrédients), valider,
// fermer.
//
// À la validation, « step » est le nombre d'ingrédients : 2 avec deux, et 1
// avec un seul (capture du 30/11/2026). Avec trois ou plus, ce n'est pas vu.

import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { items, jobLevel } from "asterobot:character";
import { query, record, text } from "asterobot:gamedata";
import { useElement } from "asterobot:movement";
import { off, on, send, wait } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { itemCount } from "./bags.js";
import { owned, setInBank } from "./bank.js";
import { jobGain, jobState } from "./jobs.js";
import { addHistory } from "./view.js";
import { noteCraft } from "./progress.js";

const ANSWER = 5000;

// Le nom des ateliers de chaque métier sur la carte du monde.
export const WORKSHOPS = {
  2: "Atelier des bûcherons",
  11: "Atelier des forgerons",
  13: "Atelier des sculpteurs",
  15: "Atelier des cordonniers",
  16: "Atelier des bijoutiers",
  24: "Atelier des mineurs",
  26: "Atelier des alchimistes",
  27: "Atelier des tailleurs",
  28: "Atelier des paysans",
  36: "Atelier des pêcheurs",
  41: "Atelier des chasseurs",
  60: "Atelier des façonneurs",
  65: "Atelier des bricoleurs",
};

// Profondeur des recettes d'ingrédients suivies.
const DEPTH = 6;

const recipes = new Map();
const workshops = new Map();

async function recipeOf(item) {
  if (!recipes.has(item)) {
    const { rows } = await query(
      `SELECT r.job_id, r.skill_id, r.result_level, i.value, q.value,
              EXISTS(SELECT 1 FROM skills k WHERE k.gathered_ressource_item = r.result_id) FROM recipes r
         JOIN recipes__ingredient_ids i ON i._parent_id = r._id
         JOIN recipes__quantities q ON q._parent_id = r._id AND q._idx = i._idx
        WHERE r._id = (SELECT MIN(_id) FROM recipes WHERE result_id = ?)`,
      [item],
    );

    recipes.set(item, rows.length === 0 ? undefined : {
      item,
      job: Number(rows[0][0]),
      skill: Number(rows[0][1]),
      level: Number(rows[0][2]),
      harvested: Number(rows[0][5] ?? 0) === 1,
      ingredients: rows.map((row) => ({ id: Number(row[3]), quantity: Number(row[4]) })),
    });
  }

  return recipes.get(item);
}

// Ce que le personnage peut fabriquer. Les objets voulus gardent leurs
// ingrédients pour eux dans l'ordre, même s'ils ne peuvent pas encore être
// fabriqués : une clef ne prend pas ceux du stuff, et un métier à monter ne
// prend ni les uns ni les autres. ready : la première fabrication de chaque
// objet faisable, qui peut être celle d'un ingrédient.
export async function planCrafts(targets, aside) {
  const left = new Map();
  const ready = [];

  for (const item of targets) {
    const steps = [];

    if (await take(left, item, 1, 0, steps) && steps.length > 0 && !steps.some((step) => aside.has(step.item))) {
      ready.push({ ...steps[0], targetItem: item });
    }
  }

  return {
    ready,
    // La première fabrication pour faire count fois l'objet avec ce qui reste,
    // même s'il en a déjà, undefined s'il manque quelque chose.
    make: async (item, count) => {
      const steps = [];

      return await build(new Map(left), item, count, 0, steps) ? { ...steps[0], targetItem: item } : undefined;
    },
    // Les ressources de base qui manquent pour cela.
    missing: async (item, count) => {
      const missing = new Map();

      await build(new Map(left), item, count, 0, [], missing);

      return missing;
    },
    // Pour comparer des recettes : un ingrédient à chercher et un
    // intermédiaire qu'aucun atelier ne peut fabriquer sont deux cas distincts.
    requirements: async (item, count) => {
      const missing = new Map();
      const check = { aside, blocked: false };

      await build(new Map(left), item, count, 0, [], missing, check);

      return check.blocked ? undefined : missing;
    },
  };
}

// La recette d'un objet, undefined s'il n'en a pas.
export function craftRecipe(item) {
  return recipeOf(item);
}

// Prend une quantité d'un objet dans ce qui reste, en fabriquant le reste.
async function take(left, item, quantity, depth, steps, missing, check) {
  const have = left.get(item) ?? owned(item);
  const used = Math.min(have, quantity);

  left.set(item, have - used);

  return used === quantity || build(left, item, quantity - used, depth, steps, missing, check);
}

// Ajoute à steps les fabrications qui font l'objet, ingrédients d'abord. Rend
// faux s'il manque quelque chose, sans s'arrêter là, pour que tous les
// ingrédients soient réservés.
async function build(left, item, quantity, depth, steps, missing, check) {
  const recipe = depth < DEPTH ? await recipeOf(item) : undefined;

  if (recipe === undefined || depth > 0 && recipe.harvested) {
    missing?.set(item, (missing.get(item) ?? 0) + quantity);

    return false;
  }

  const allowed = canCraft(recipe) && !check?.aside.has(item);
  if (!allowed && check !== undefined) {
    check.blocked = true;
    return false;
  }

  let complete = true;

  for (const ingredient of recipe.ingredients) {
    if (!await take(left, ingredient.id, ingredient.quantity * quantity, depth + 1, steps, missing, check)) {
      complete = false;
    }
  }

  if (!complete || !allowed) {
    return false;
  }

  steps.push({ ...recipe, times: quantity });

  return true;
}

function canCraft(recipe) {
  return WORKSHOPS[recipe.job] !== undefined && (jobLevel(recipe.job) ?? 0) >= recipe.level;
}

// Les métiers trop bas pour fabriquer l'objet et ses ingrédients manquants, et
// le niveau qu'il leur faut : Infinity quand le script ne connaît pas leur
// atelier.
export async function lowJobs(item, quantity = 1, depth = 0, jobs = new Map()) {
  const recipe = depth < DEPTH ? await recipeOf(item) : undefined;

  if (depth > 0 && owned(item) >= quantity || recipe === undefined || depth > 0 && recipe.harvested) {
    return jobs;
  }

  if (WORKSHOPS[recipe.job] === undefined) {
    jobs.set(recipe.job, Infinity);
  } else if (!canCraft(recipe)) {
    jobs.set(recipe.job, Math.max(jobs.get(recipe.job) ?? 0, recipe.level));
  }

  for (const ingredient of recipe.ingredients) {
    await lowJobs(ingredient.id, ingredient.quantity * quantity, depth + 1, jobs);
  }

  return jobs;
}

// Les ingrédients d'une recette qui ne sont pas tous dans les sacs.
export function notInBags(recipe) {
  return recipe.ingredients.filter(({ id, quantity }) => (itemCount(id) ?? 0) < quantity);
}

// Les cartes où chercher l'atelier d'un métier : celles que la carte du monde
// montre, et les intérieurs où mènent leurs portes. Seul le jeu dit ce que
// chaque élément propose, une fois sur place.
export async function workshopMaps(job) {
  if (!workshops.has(job)) {
    const { rows } = await query(
      `WITH h AS (SELECT DISTINCT h.map_id FROM hints h
                    JOIN _names n ON n.record_table = 'hints' AND n.record_id = h._id
                                 AND n.language = 'fr' AND n.ordinal = 0
                   WHERE n.name = ?)
       SELECT b.map_id, 1 FROM h
         JOIN world_vertices a ON a.map_id = h.map_id
         JOIN world_transitions t ON t.from_uid = a.uid AND t.type = 32 AND t.criterion = ''
         JOIN world_vertices b ON b.uid = t.to_uid
         JOIN maps_information mi ON mi._id = b.map_id AND mi.world_map = -1
       UNION
       SELECT h.map_id, 0 FROM h JOIN world_vertices v ON v.map_id = h.map_id`,
      [WORKSHOPS[job]], { limit: 500 },
    );

    // Les intérieurs d'abord.
    workshops.set(job, [1, 0].map((inside) => [...new Set(
      rows.filter((row) => Number(row[1]) === inside).map((row) => Number(row[0])),
    )]));
  }

  return workshops.get(job);
}

// L'atelier de la carte qui propose cette compétence, undefined sans atelier.
export function workshopHere(skill) {
  return currentMap()?.elements.find((element) => element.skills.some((offer) => offer.id === skill));
}

// L'atelier n'a pas pu se servir à la banque : il faut y aller.
export class NoBankOption extends Error {}

// Fabrique une fois la recette à l'atelier de la carte. Les ingrédients sont
// dans les sacs ou, avec fromBank, dans les sacs et en banque : l'option de
// l'atelier prend d'abord ceux des sacs (capture du 30/11/2026). Tant qu'elle
// est active, Asterobot compte la banque dans les sacs, jusqu'à la fermeture.
export class RecipePlacementError extends Error {}

export async function craft(recipe, fromBank = false, manual = false) {
  const workshop = workshopHere(recipe.skill);

  if (workshop === undefined) {
    throw new Error("pas d'atelier ici");
  }

  const stacks = new Map();
  const placed = () => {
    const totals = new Map();
    for (const { gid, quantity } of stacks.values()) {
      totals.set(gid, (totals.get(gid) ?? 0) + Number(quantity));
    }
    return totals;
  };
  const update = ({ payload }) => {
    if (payload?.remote === true) return;
    for (const { item } of payload?.objects ?? []) {
      if (!item || !(item.uid > 0) || !(item.gid > 0)) continue;
      if (item.quantity > 0) stacks.set(item.uid, item);
      else stacks.delete(item.uid);
    }
  };
  const subscriptions = [
    on("ExchangeObjectsAddedEvent", update),
    on("ExchangeObjectsModifiedEvent", update),
    on("ExchangeObjectsRemovedEvent", ({ payload }) => {
      if (payload?.remote !== true) for (const uid of payload?.objectsUid ?? []) stacks.delete(uid);
    }),
  ];
  let opened = false;

  // L'option « ressources de la banque » : le jeu la retient d'une fois sur
  // l'autre, et mélange alors les sacs et la banque.
  let merged = false;
  let stock = new Map();
  let before;
  let shortageStock;
  let crafted = false;
  const contents = on("InventoryContentEvent", (traffic) => {
    merged = false;
    stock = new Map();

    for (const { item } of traffic.payload?.objects ?? []) {
      merged ||= (item?.storageQuantities ?? []).some((part) => part.storage === "STORAGE_BANK");
      stock.set(item?.gid, (stock.get(item?.gid) ?? 0) + Number(item?.quantity ?? 0));
    }
  });

  try {
    const inventory = wait("InventoryContentEvent", { timeout: ANSWER });

    inventory.catch(() => {});
    await useElement(workshop.id, { skill: recipe.skill });
    opened = true;
    await inventory;
    await sleep(1200);

    if (merged !== fromBank) {
      const updated = wait("InventoryContentEvent", { timeout: ANSWER });

      updated.catch(() => {});
      await send("InventoryUpdateMergedInventoryTypeRequest", {
        mergedInventoryType: "MERGED_INVENTORY_TYPE_CRAFT", includedStorages: fromBank ? ["STORAGE_BANK"] : [],
      });

      if (fromBank) {
        await updated.catch(() => {});
      } else {
        await updated;
      }

      botInfo(`progression : option banque de l'atelier ${fromBank ? "activée" : "désactivée"}`);
      await sleep(800);
    }

    if (merged !== fromBank) {
      throw new NoBankOption("le jeu n'a pas confirmé le stock attendu à l'atelier");
    }

    // L'inventaire renvoyé par l'atelier fait foi, même si le plan était prêt.
    const missing = recipe.ingredients.filter(({ id, quantity }) => (stock.get(id) ?? 0) < quantity);
    if (missing.length > 0) {
      if (fromBank) shortageStock = new Map(missing.map(({ id }) => [id, stock.get(id) ?? 0]));
      const names = missing.map(({ id, quantity }) =>
        `${quantity - (stock.get(id) ?? 0)} × ${text(record("items", id)?.name_id ?? 0) ?? id}`);
      throw new NoBankOption(`stock vérifié à l'atelier, il manque ${names.join(", ")}`);
    }

    if (fromBank) before = new Map(recipe.ingredients.map(({ id }) => [id, stock.get(id)]));

    if (manual) {
      for (const { id, quantity } of recipe.ingredients) {
        const available = (items() ?? []).filter((stack) => stack.itemId === id && stack.position === 63);
        for (const stack of available) {
          const previous = placed().get(id) ?? 0;
          const add = Math.min(quantity - previous, stack.quantity);
          if (add <= 0) break;
          await send("ExchangeObjectMoveRequest", { objectUid: stack.uid, quantity: add });
          for (let i = 0; i < 20 && (placed().get(id) ?? 0) < previous + add; i += 1) await sleep(250);
          if (placed().get(id) !== previous + add) {
            throw new RecipePlacementError(`l'atelier n'a pas confirmé ${add} × ${text(record("items", id)?.name_id ?? 0) ?? id}`);
          }
        }
      }
    } else {
      await send("ExchangeSetCraftRecipeRequest", { objectUid: recipe.item });
      for (let i = 0; i < 20 && !ready(recipe, placed()); i += 1) await sleep(250);
    }

    if (!ready(recipe, placed())) {
      const observed = [...placed()].map(([id, count]) => `${id} × ${count}`).join(", ");
      throw new RecipePlacementError(`ingrédients placés incorrects : ${observed || "aucun"}`);
    }

    await sleep(1200);

    const job = jobState(recipe.job);
    const answer = wait("ExchangeCraftResultEvent", { timeout: ANSWER });

    answer.catch(() => {});
    await send("ExchangeReadyRequest", { ready: true, step: recipe.ingredients.length });

    const result = (await answer).payload?.result;

    if (result !== "SUCCESS") {
      throw new Error(`le jeu a répondu ${result}`);
    }

    crafted = true;

    // L'XP arrive à part, juste avant ou juste après le résultat.
    await sleep(1000);
    addHistory("fabrication", (total) => `Fabriqué ${total} ${text(record("items", recipe.item)?.name_id ?? 0) ?? `objet ${recipe.item}`}`, { key: String(recipe.item) });
    noteCraft(recipe.job, recipe.item);
    botInfo(`progression : fabriqué : ${text(record("items", recipe.item)?.name_id ?? 0) ?? `objet ${recipe.item}`}. ${jobGain(recipe.job, job)}`);
  } finally {
    for (const subscription of subscriptions) off(subscription);

    if (opened) {
      await sleep(1500);

      const closed = wait("ExchangeLeaveEvent", { timeout: ANSWER });

      const bags = merged ? wait("InventoryContentEvent", { timeout: ANSWER }) : undefined;

      closed.catch(() => {});
      bags?.catch(() => {});
      await send("DialogLeaveRequest", {});
      await closed.catch(() => {});

      if (bags !== undefined && await bags.then(() => false, () => true)) {
        botWarn("progression : le contenu des sacs n'est pas revenu après l'atelier, le compte peut être faux");
        before = undefined;
        shortageStock = undefined;
      }

      // Le contenu des sacs arrive juste après.
      await sleep(500);

      // Réconcilie le relevé de banque avec le stock fusionné et les sacs rétablis.
      for (const [id, total] of shortageStock ?? []) {
        setInBank(id, Math.max(0, total - (itemCount(id) ?? 0)));
      }

      // Ce qui n'est plus dans les sacs vient de la banque.
      if (crafted && before !== undefined) {
        for (const { id, quantity } of recipe.ingredients) {
          setInBank(id, Math.max(0, before.get(id) - quantity - (itemCount(id) ?? 0)));
        }
      }
    }

    off(contents);
  }
}

function ready(recipe, placed) {
  return placed.size === recipe.ingredients.length
    && recipe.ingredients.every(({ id, quantity }) => placed.get(id) === quantity);
}
