// Le stuff à porter maintenant : quelles pièces, et les équiper.

import { botInfo, botWarn } from "asterobot:bot";
import { character } from "asterobot:character";
import { record, text } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { send } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { itemCount, items } from "./bags.js";
import { inBank, owned, runedInBank } from "./bank.js";
import { breed } from "./breed.js";
import { TIERS, namesOf, tiersFor } from "./builds.js";
import { isHunting, isRuned } from "./hunt.js";
import { boughtNamed, itemsNamed } from "./needs.js";
import { purchased } from "./purchases.js";
import { load, store } from "./store.js";
import { addHistory } from "./view.js";

const BAGS = 63;
const WEAPON = 1;

// Le temps laissé au jeu pour équiper une pièce, en millisecondes.
const ANSWER = 5000;
const STEP = 200;

// La panoplie du Jeune Aventurier, à porter avant la première tranche : anneau,
// amulette, ceinture, bottes, cape et chapeau. Tout tombe à Incarnam.
const STARTER = [2475, 2478, 2477, 2476, 2473, 2474];

const ids = new Map();

// Les pièces qui s'achètent : Dofus, familiers, montiliers et montures.
const toBuy = new Set();

// Les pièces que le jeu n'a pas voulu équiper, jusqu'au prochain lancement.
const refused = new Set();

// Les pièces à avoir : celles de la première tranche pas encore terminée, quel
// que soit le niveau, que le personnage peut déjà porter. L'arme doit être de chasse tant que le script en veut une.
export async function desiredGear(element) {
  return [...new Set((await desiredTiers([element])).flat())];
}

// Les mêmes pièces, une liste par tranche regardée, dans l'ordre.
export async function desiredTiers(elements) {
  if (starting()) {
    const { next } = tiersFor(character().level ?? 0);

    return [(await Promise.all(elements.map((element) => choose(element, [next], () => true)))).flat()];
  }

  const left = await pendingTiers(elements);

  // Tout est fait : le dernier stuff de chacun.
  if (left.length === 0) {
    return [(await Promise.all(elements.filter((element) => tiersOf(element).length > 0)
      .map((element) => piecesOf(element, tiersOf(element).at(-1))))).flat().filter(wearableNow)];
  }

  const { tier, elements: some } = left[0];
  return [(await Promise.all(some.map((element) => piecesOf(element, tier)))).flat().filter(wearableNow)];
}

// Les tranches qui restent, dans l'ordre, avec les éléments où chacune est à
// faire. Une tranche n'est finie que si elle l'est dans tous les éléments : un
// élément en avance attend les autres.
async function pendingTiers(elements) {
  const done = new Map();

  for (const element of elements) {
    done.set(element, await doneTier(element, elements));
  }

  return TIERS
    .map((tier) => ({ tier, elements: elements.filter((element) => tier > done.get(element) && tiersOf(element).includes(tier)) }))
    .filter((one) => one.elements.length > 0);
}

function wearableNow(item) {
  return levelOf(item) <= (character().level ?? 0);
}

// Les pièces de la dernière tranche terminée : leurs métiers doivent suivre,
// même si elles ont été achetées.
export async function finishedGear(element) {
  const done = starting() ? 0 : await doneTier(element);

  return tiersOf(element).includes(done) ? (await piecesOf(element, done)).filter((item) => owned(item) > 0) : [];
}

export function isBought(item) {
  return toBuy.has(item);
}

function obtained(item) {
  return owned(item) > 0 || isBought(item) && purchased(item);
}

// Les pièces à acheter pour la tranche à faire, jamais pour les suivantes.
export async function piecesToBuy(elements) {
  const [first] = starting() ? [] : await pendingTiers(elements);

  return first === undefined ? [] : [...new Set((await Promise.all(first.elements.map((element) => piecesOf(element, first.tier)))).flat())]
    .filter((item) => isBought(item) && !obtained(item) && wearableNow(item));
}

// Le parcours des stuffs d'un élément, pour la fenêtre du Mac : les tranches,
// la dernière terminée, celle à faire et ses pièces.
export async function tierPath(element, elements = [element]) {
  const tiers = tiersOf(element);
  const done = await doneTier(element, elements);
  const target = tiers.find((tier) => tier > done);
  const pieces = target === undefined ? [] : await piecesOf(element, target);
  const details = await Promise.all(tiers.map(async (tier) => ({
    tier,
    pieces: (await piecesOf(element, tier)).map((item) => ({ item, name: nameOf(item), level: levelOf(item) })),
  })));

  // Les éléments en retard, que celui-ci attend.
  const [first] = await pendingTiers(elements);
  const waits = target !== undefined && first.tier < target ? { tier: first.tier, elements: first.elements } : undefined;

  return {
    element, tiers, done, target, pieces: pieces.map((item) => ({ item, name: nameOf(item), level: levelOf(item) })), details,
    ...(waits === undefined ? {} : { waits }),
  };
}

// Les tranches où la classe a un stuff connu dans cet élément.
function tiersOf(element) {
  return TIERS.filter((tier) => namesOf(element, tier).length > 0);
}

function doneTiers() {
  return (load("tiers") ?? {})[breed()?.slug] ?? {};
}

// La dernière tranche terminée, 0 sinon. Elle est retenue : un ancien stuff peut
// être vendu. Avoir un stuff complet compte aussi pour les tranches d'avant.
async function doneTier(element, elements = [element]) {
  const saved = Number(doneTiers()[element] ?? 0);
  let done = saved;

  for (const tier of tiersOf(element).filter((one) => one > saved)) {
    const pieces = await piecesOf(element, tier);

    if (pieces.length > 0 && pieces.every(obtained)) {
      done = tier;
    } else {
      break;
    }
  }

  if (done > saved) {
    const next = tiersOf(element).find((tier) => tier > done);

    store("tiers", { ...(load("tiers") ?? {}), [breed()?.slug]: { ...doneTiers(), [element]: done } });

    // Ceux à finir avant de passer à la tranche d'après.
    const behind = elements.filter((one) => one !== element)
      .map((one) => ({ element: one, tier: tiersOf(one).find((tier) => tier > (doneTiers()[one] ?? 0)) }))
      .filter(({ tier }) => tier !== undefined && (next === undefined || tier < next));

    botInfo(`progression : stuff ${element} ${done} complet. ${behind.length > 0
      ? `Je termine d'abord : ${behind.map((one) => `${one.element} ${one.tier}`).join(", ")}`
      : next === undefined ? "C'était le dernier" : `Prochain objectif : le stuff ${element} ${next}`}`);
  }

  return done;
}

// Les pièces propres à cette tranche, même de niveau trop haut pour l'instant.
// Chaque tranche doit être complétée avant de passer à la suivante.
async function piecesOf(element, tier) {
  return choose(element, [tier], () => true, () => false, Infinity);
}

// Les meilleures pièces que le personnage a sur lui pour cet élément : sans
// celles de sa tranche, il garde celles des précédentes.
export async function wearable(element) {
  const { next } = tiersFor(character().level ?? 0);
  const lower = TIERS.filter((tier) => next === undefined || tier < next);

  return choose(element, [next, ...lower.sort((a, b) => b - a)], (item) => (itemCount(item) ?? 0) > 0);
}

// Les pièces à prendre à la banque pour cet élément : la meilleure de chaque
// emplacement, même d'une tranche précédente, si elle n'est pas sur lui. Une
// arme modifiée en arme de chasse compte aussi.
export async function bankedGear(element) {
  const { next } = tiersFor(character().level ?? 0);
  const lower = TIERS.filter((tier) => next === undefined || tier < next);
  const best = await choose(element, [next, ...lower.sort((a, b) => b - a)],
    (item) => (itemCount(item) ?? 0) > 0 || inBank(item) > 0, runedInBank);

  return best.filter((item) => (itemCount(item) ?? 0) === 0);
}

// Avant la première tranche de stuff ?
export function starting() {
  return (character().level ?? 0) < TIERS[0];
}

export function starterSet() {
  return STARTER;
}

export function isStarter(item) {
  return STARTER.includes(item);
}

async function choose(element, tiers, has, hunts = () => false, level = character().level ?? 0) {
  const bySlots = new Map();
  const lists = starting() && element !== undefined ? [STARTER] : [];

  for (const tier of tiers) {
    lists.push(tier === undefined ? [] : await tierItems(element, tier));
  }

  for (const list of lists) {
    for (const item of list.filter(has)) {
      const slots = slotsOf(item);
      const key = slots.join();
      const chosen = bySlots.get(key) ?? [];

      if (slots.length === 0 || levelOf(item) > level || chosen.includes(item) || chosen.length >= slots.length
        || slots.includes(WEAPON) && (values.armeChasse > 0 || values.chasse === true) && !(isHunting(item) || isRuned(item) || hunts(item))) {
        continue;
      }

      bySlots.set(key, [...chosen, item]);
    }
  }

  return [...bySlots.values()].flat()
    .sort((a, b) => Number(isStarter(b)) - Number(isStarter(a)) || levelOf(a) - levelOf(b));
}

// Toutes les pièces des tranches de ces éléments : elles ne vont jamais en
// banque.
export async function allGear(elements) {
  const pieces = await Promise.all(elements.flatMap((element) => TIERS.map((tier) => tierItems(element, tier))));

  return [...new Set([...(starting() ? STARTER : []), ...pieces.flat()])];
}

// Les pièces à porter qui sont dans les sacs, sans celles déjà portées ni
// celles que le jeu a refusées.
export function toWear(desired) {
  const stacks = items() ?? [];

  return desired.filter((item) => !refused.has(item)
    && !stacks.some((s) => s.itemId === item && s.position !== BAGS)
    && stacks.some((s) => s.itemId === item && s.position === BAGS));
}

// Équipe les pièces des sacs, sans jamais retirer une pièce voulue.
export async function wear(desired, context, element) {
  const worn = [];

  try {
    await wearAll(desired, context, worn);
  } finally {
    tellWorn(worn, element);
  }
}

// Une seule ligne dans l'historique pour tout un changement de stuff.
function tellWorn(worn, element) {
  if (worn.length === 1) {
    addHistory("equipement", `Équipé ${nameOf(worn[0])}`, { item: worn[0] });
  } else if (worn.length > 1 && element !== undefined) {
    const tier = doneTiers()[element];

    addHistory("equipement", `Équipé le stuff ${element}${tier > 0 ? ` niveau ${tier}` : ""}`, { item: worn[0] });
  } else if (worn.length > 1) {
    addHistory("equipement", `Équipé ${worn.length} pièces`, { item: worn[0] });
  }
}

async function wearAll(desired, context, done) {
  for (const item of toWear(desired)) {
    if (context.stopping || character().inFight === true) {
      return;
    }

    const stacks = items() ?? [];
    const stack = stacks.find((s) => s.itemId === item && s.position === BAGS);
    const worn = (slot) => stacks.find((s) => s.position === slot);
    const slots = slotsOf(item);
    const slot = slots.find((s) => worn(s) === undefined) ?? slots.find((s) => !desired.includes(worn(s).itemId));

    if (stack === undefined || slot === undefined) {
      continue;
    }

    await sleep(800);
    await send("ObjectSetPositionRequest", { objectUid: stack.uid, position: slot, quantity: 1 });

    if (await settled(() => items()?.some((s) => s.itemId === item && s.position === slot))) {
      done.push(item);
      botInfo(`progression : ${nameOf(item)} équipé`);
    } else {
      refused.add(item);
      botWarn(`progression : ${nameOf(item)} n'a pas pu être équipé`);
    }
  }
}

async function tierItems(element, tier) {
  const key = `${breed()?.slug}/${element}/${tier}`;

  if (!ids.has(key)) {
    const names = namesOf(element, tier);
    const bought = await boughtNamed(names);

    bought.forEach((item) => toBuy.add(item));
    ids.set(key, [...await itemsNamed(names), ...bought]);
  }

  return ids.get(key);
}

export function isWeapon(item) {
  return slotsOf(item).includes(WEAPON);
}

// Les emplacements d'un objet, donnés par la catégorie de son type.
function slotsOf(item) {
  const type = record("item_types", record("items", item)?.type_id ?? -1);

  return record("item_super_types", type?.super_type_id ?? -1)?.possible_positions ?? [];
}

function levelOf(item) {
  return Number(record("items", item)?.level ?? Infinity);
}

function nameOf(item) {
  return text(record("items", item)?.name_id ?? 0) ?? `objet ${item}`;
}

async function settled(test) {
  for (let waited = 0; !test(); waited += STEP) {
    if (waited >= ANSWER) {
      return false;
    }

    await sleep(STEP);
  }

  return true;
}
