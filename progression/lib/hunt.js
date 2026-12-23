// La chasse : l'arme qu'elle demande, et les conditions des drops.

import { character, jobLevel } from "asterobot:character";
import { record } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { on } from "asterobot:protocol";

import { items } from "./bags.js";
import { load, store } from "./store.js";

// L'effet « Arme de chasse », et l'emplacement de l'arme.
const HUNTING = 795;
const WEAPON = 1;

// Les objets du personnage qui ont l'effet, donné par le jeu avec chacun : une
// Rune de chasse l'ajoute, et les données du jeu ne le disent pas. undefined
// tant que le jeu ne l'a pas dit à ce script : la mémoire du bot sert alors.
let runed;

export function followRunes() {
  on("InventoryContentEvent", safely((payload) => {
    runed = new Set();
    (payload.objects ?? []).forEach(note);
  }));
  on("ObjectAddedEvent", safely((payload) => note(payload.object)));
  on("ObjectsAddedEvent", safely((payload) => (payload.objects ?? []).forEach(note)));
}

function note(entry) {
  const item = entry?.item;

  if ((item?.effects ?? []).some((effect) => Number(effect.action) === HUNTING)) {
    runed ??= new Set(load("runed") ?? []);
    runed.add(item.gid);
  }
}

// Garde ces objets pour un script relancé sans reconnexion.
export function keepRunes() {
  if (runed !== undefined) {
    store("runed", [...runed]);
  }
}

// Un exemplaire de cet objet est-il une arme de chasse ?
export function isRuned(item) {
  return runed !== undefined ? runed.has(item) : (load("runed") ?? []).includes(item);
}

function safely(handle) {
  return (traffic) => {
    try {
      handle(traffic.payload ?? {});
    } catch {
      // Les armes connues restent.
    }
  };
}

// Le personnage porte-t-il une arme de chasse ? Le réglage « chasse » reste
// possible si le jeu ne le dit pas.
export function hunting() {
  const weapon = items()?.find((stack) => stack.position === WEAPON);

  return values.chasse === true || weapon !== undefined && (isHunting(weapon.itemId) || isRuned(weapon.itemId));
}

export function isHunting(item) {
  const effects = record("items", item)?.possible_effects;

  return list(effects).some((effect) => Number(effect.action_id ?? effect.actionId) === HUNTING);
}

// Les pièces de stuff de bas niveau tombent partout, sauf sans doute sur les
// serveurs Temporis (type 5).
const NOT_TEMPORIS = "(SC!5|ST!5)";

// Un drop est-il possible maintenant ? Les conditions connues : celles de la
// viande, Pj>métier,niveau (le niveau du métier doit dépasser celui-là) et
// CU>0, qui demande une arme de chasse ; et celles des pièces de stuff, PL<n et
// PL>n, sans doute le niveau du personnage. Toute autre condition compte comme
// non remplie.
export function possible(criterion) {
  const text = String(criterion ?? "").replace(/\s/g, "").replaceAll(NOT_TEMPORIS, "")
    .replace(/[()]/g, "").replace(/^&+|&+$/g, "").replace(/&{2,}/g, "&");

  if (text === "") {
    return true;
  }

  return !text.includes("|") && text.split("&").every((part) => {
    const job = /^Pj>(\d+),(\d+)$/.exec(part);

    if (job !== null) {
      return (jobLevel(Number(job[1])) ?? 0) > Number(job[2]);
    }

    const own = /^PL([<>])(\d+)$/.exec(part);

    if (own !== null) {
      const level = character().level ?? 0;

      return own[1] === "<" ? level < Number(own[2]) : level > Number(own[2]);
    }

    return part === "CU>0" && hunting();
  });
}

// Ce drop sera-t-il possible un jour, avec un meilleur niveau, un meilleur
// métier ou une arme de chasse ?
export function possibleLater(criterion) {
  const text = String(criterion ?? "").replace(/\s/g, "").replaceAll(NOT_TEMPORIS, "")
    .replace(/[()]/g, "").replace(/^&+|&+$/g, "").replace(/&{2,}/g, "&");

  return text === "" || !text.includes("|")
    && text.split("&").every((part) => /^(Pj>\d+,\d+|PL[<>]\d+|CU>0)$/.test(part));
}

function list(value) {
  return typeof value === "string" ? JSON.parse(value) : value ?? [];
}
