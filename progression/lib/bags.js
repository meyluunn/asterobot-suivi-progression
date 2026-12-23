// Les objets du personnage. Asterobot ne suit pas le message qui ajoute
// plusieurs piles à la fois (ObjectsAddedEvent, vu le 30/11/2026) : le script
// garde celles-là à part, jusqu'à ce que le jeu renvoie tout le contenu. Une
// pile qu'Asterobot connaît n'est jamais comptée deux fois.

import { botWarn } from "asterobot:bot";
import * as character from "asterobot:character";
import { on } from "asterobot:protocol";

// L'effet « Lié au personnage » : la banque refuse ces objets. Le jeu le donne
// avec chaque objet, et les uid changent à chaque connexion.
const BOUND = 981;
const bound = new Set();
const accountBound = new Set();

const added = new Map();

export function followBags() {
  on("InventoryContentEvent", safely((payload) => {
    added.clear();
    (payload.objects ?? []).forEach(noteBound);
  }));
  on("ObjectAddedEvent", safely((payload) => noteBound(payload.object)));
  on("ObjectsAddedEvent", safely((payload) => {
    (payload.objects ?? []).forEach(noteBound);

    for (const { item, position } of payload.objects ?? []) {
      if (item?.uid !== undefined) {
        added.set(item.uid, { uid: item.uid, itemId: item.gid, quantity: Number(item.quantity ?? 0), position: position ?? 0 });
      }
    }
  }));
  on("ObjectQuantityEvent", safely((payload) => quantity(payload.object)));
  on("ObjectsQuantityEvent", safely((payload) => (payload.object ?? []).forEach(quantity)));
  on("ObjectDeletedEvent", safely((payload) => added.delete(payload.objectUid)));
  on("ObjectMovementEvent", safely((payload) => {
    const stack = added.get(payload.objectUid);

    if (stack !== undefined) {
      stack.position = payload.position ?? 0;
    }
  }));
}

function noteBound(entry) {
  for (const effect of entry?.item?.effects ?? []) {
    if (Number(effect.action) === BOUND) bound.add(entry.item.uid);
    if (Number(effect.action) === 982) accountBound.add(entry.item.uid);
  }
}

// Cette pile est-elle liée au personnage ?
export function isBound(uid) {
  return bound.has(uid);
}

export function isExchangeBound(uid) {
  return bound.has(uid) || accountBound.has(uid);
}

// Comme items() d'Asterobot, avec les piles qu'il n'a pas vues.
export function items() {
  const known = character.items();

  if (known === undefined) {
    return undefined;
  }

  const uids = new Set(known.map((stack) => stack.uid));

  return [...known, ...[...added.values()].filter((stack) => !uids.has(stack.uid)).map((stack) => ({ ...stack }))];
}

// Comme itemCount() d'Asterobot, avec les piles qu'il n'a pas vues.
export function itemCount(item) {
  const known = character.itemCount(item);

  if (known === undefined || added.size === 0) {
    return known;
  }

  const uids = new Set((character.items() ?? []).map((stack) => stack.uid));

  return [...added.values()].reduce(
    (sum, stack) => sum + (stack.itemId === item && !uids.has(stack.uid) ? stack.quantity : 0),
    known,
  );
}

function quantity(object) {
  const stack = added.get(object?.objectUid);

  if (stack !== undefined) {
    stack.quantity = Number(object.quantity ?? 0);
  }
}

// Un gestionnaire qui lance une erreur arrêterait le script.
function safely(handle) {
  return (traffic) => {
    try {
      handle(traffic.payload ?? {});
    } catch (error) {
      botWarn(`progression : objets non suivis : ${error?.message ?? error}`);
    }
  };
}
