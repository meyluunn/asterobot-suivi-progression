// Les Dofus, familiers, montiliers et montures achetés par le script. Une pièce
// achetée compte, même si les sacs ne la montrent pas : elle ne doit jamais être
// payée deux fois.

import { load, store } from "./store.js";

export function purchased(item) {
  return (load("purchases") ?? {})[item] !== undefined;
}

export function notePurchase(item, price) {
  store("purchases", { ...(load("purchases") ?? {}), [item]: { price, date: Date.now() } });
}
