// La classe du personnage, que le jeu donne à la connexion, et dans un combat
// pour un script relancé sans reconnexion.

import { botWarn, currentMap } from "asterobot:bot";
import { state } from "asterobot:fight";
import { on } from "asterobot:protocol";

import { load, store } from "./store.js";

// Les classes par id, comme les nomme huzounet.fr, et leur élément par défaut.
const BREEDS = {
  1: ["feca", "Féca", "eau"],
  2: ["osamodas", "Osamodas", "feu"],
  3: ["enutrof", "Enutrof", "eau"],
  4: ["sram", "Sram", "terre"],
  5: ["xelor", "Xélor", "feu"],
  6: ["ecaflip", "Ecaflip", "air"],
  7: ["eniripsa", "Eniripsa", "eau"],
  8: ["iop", "Iop", "terre"],
  9: ["cra", "Crâ", "eau"],
  10: ["sadida", "Sadida", "eau"],
  11: ["sacrieur", "Sacrieur", "eau"],
  12: ["pandawa", "Pandawa", "eau"],
  13: ["roublard", "Roublard", "feu"],
  14: ["zobal", "Zobal", "terre"],
  15: ["steamer", "Steamer", "feu"],
  16: ["eliotrope", "Eliotrope", "feu"],
  17: ["huppermage", "Huppermage", "terre"],
  18: ["ouginak", "Ouginak", "eau"],
  20: ["forgelance", "Forgelance", "feu"],
};

let known;

export function followBreed() {
  on("CharacterSelectionEvent", (traffic) => {
    try {
      known = Number(traffic.payload?.success?.character?.characterBasicInformation?.characterLook?.breedId ?? 0) || known;
    } catch (error) {
      botWarn(`progression : classe non lue : ${error?.message ?? error}`);
    }
  });
}

// Le numéro de la classe, undefined tant qu'il n'est pas connu.
export function breedId() {
  const me = currentMap()?.characterId;

  if (known === undefined && me !== undefined) {
    known = state()?.fighters.find((fighter) => String(fighter.id) === String(me))?.breed;
  }

  return known ?? (me === undefined ? undefined : load("breed"));
}

// { slug, name, element }, undefined tant que la classe n'est pas connue, ou
// pour une classe que le script ne connaît pas.
export function breed() {
  const found = BREEDS[breedId()];

  return found === undefined ? undefined : { slug: found[0], name: found[1], element: found[2] };
}

export function keepBreed() {
  breed();

  if (known !== undefined) {
    store("breed", known);
  }
}
