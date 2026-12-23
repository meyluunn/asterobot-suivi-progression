// Ce que contient la banque, relevé chaque fois qu'elle s'ouvre : rien d'autre
// ne le dit. Le relevé est gardé dans la mémoire du bot, car un dépôt ou un
// retrait fait à la main ensuite ne se voit qu'à la prochaine ouverture.

import { botWarn } from "asterobot:bot";
import { on } from "asterobot:protocol";

import { itemCount } from "./bags.js";
import { load, store } from "./store.js";

// Au-delà, un autre personnage du compte a pu y toucher, en millisecondes.
const OLD = 6 * 3600 * 1000;

let stacks = new Map();

export function followBank() {
  on("StorageInventoryContentEvent", safely((payload) => {
    stacks = new Map();

    for (const entry of payload.objects ?? []) {
      put(entry);
    }

    store("bankSeen", Date.now());
  }));
  on("StorageObjectUpdateEvent", safely((payload) => put(payload.object)));
  on("StorageObjectRemovedEvent", safely((payload) => stacks.delete(payload.objectUid)));
}

// La banque a-t-elle déjà été ouverte depuis le démarrage d'Asterobot ?
export function bankKnown() {
  return load("bank") !== undefined;
}

// Le relevé est-il trop vieux pour s'y fier ?
export function bankOld() {
  return Date.now() - Number(load("bankSeen") ?? 0) > OLD;
}

// Un exemplaire de cet objet, en banque, est-il une arme de chasse ?
export function runedInBank(item) {
  return (load("bankRuned") ?? []).includes(item);
}

export function inBank(item) {
  return Number(load("bank")?.[item] ?? 0);
}

// Tout ce que le personnage possède d'un objet, sacs, équipement et banque.
export function owned(item) {
  return (itemCount(item) ?? 0) + inBank(item);
}

// Une fabrication a pris des ingrédients à la banque sans l'ouvrir : ce qu'il
// en reste.
export function setInBank(item, quantity) {
  const totals = { ...(load("bank") ?? {}) };

  if (quantity > 0) {
    totals[item] = quantity;
  } else {
    delete totals[item];
  }

  store("bank", totals);
}

function put(entry) {
  const item = entry?.item;

  if (item?.uid !== undefined) {
    stacks.set(item.uid, { id: item.gid, quantity: Number(item.quantity ?? 0), runed: hasHunting(item) });
  }
}

// L'effet « Arme de chasse ».
function hasHunting(item) {
  return (item.effects ?? []).some((effect) => Number(effect.action) === 795);
}

// Un gestionnaire qui lance une erreur arrêterait le script.
function safely(handle) {
  return (traffic) => {
    try {
      handle(traffic.payload ?? {});

      const totals = {};

      for (const { id, quantity } of stacks.values()) {
        totals[id] = (totals[id] ?? 0) + quantity;
      }

      store("bank", totals);

      const runed = [...new Set([...stacks.values()].filter((stack) => stack.runed).map((stack) => stack.id))];

      if (runed.length > 0 || load("bankRuned") !== undefined) {
        store("bankRuned", runed);
      }
    } catch (error) {
      botWarn(`progression : contenu de la banque non relevé : ${error?.message ?? error}`);
    }
  };
}
