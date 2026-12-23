// Les éléments du personnage : ceux des réglages, celui en place, lequel
// choisir contre un groupe, et passer de l'un à l'autre.

import { botInfo, botWarn } from "asterobot:bot";
import { character } from "asterobot:character";
import { query } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { fightSettings } from "@asterobot:base";

import { breed } from "./breed.js";
import { TIERS, firstTier } from "./builds.js";
import { wear, wearable } from "./gear.js";
import { movePoints, pointsIn } from "./stats.js";

export const ELEMENTS = {
  terre: { name: "terre", stat: "force", setting: "aussiTerre", profile: "@asterobot:base/earth-strength" },
  feu: { name: "feu", stat: "intelligence", setting: "aussiFeu", profile: "@asterobot:base/fire-intelligence" },
  eau: { name: "eau", stat: "chance", setting: "aussiEau", profile: "@asterobot:base/water-chance" },
  air: { name: "air", stat: "agilite", setting: "aussiAir", profile: "@asterobot:base/air-agility" },
};

// Le réglage des points qui suit l'élément en place.
const FOLLOW = "element";

// Ce qu'un autre élément doit gagner, en pourcentage des dégâts, pour en
// changer.
const BETTER = 15;

// Pièces qu'il faut au moins sur soi pour jouer un élément.
const ENOUGH = 6;

// À partir de là, un monstre ne prend plus de dégâts dans cet élément.
const IMMUNE = 100;

const resists = new Map();
let profiled;
let warned;

// L'élément principal des réglages, sinon celui de la classe. undefined tant
// que la classe n'est pas connue.
export function wantedElement() {
  const own = breed()?.element;

  return own === undefined || ELEMENTS[values.elementPrincipal] === undefined ? own : values.elementPrincipal;
}

// La classe a-t-elle déjà, à ce niveau, un stuff dans cet élément ?
function available(element) {
  return (firstTier(element) ?? Infinity) <= Math.max(TIERS[0], character().level ?? 0);
}

// L'élément principal du moment : celui de la classe tant que celui des
// réglages n'a pas de stuff à ce niveau.
export function mainElement() {
  const wanted = wantedElement();

  return wanted === undefined || available(wanted) ? wanted : breed().element;
}

// Les éléments à jouer, le principal d'abord. Un autre élément choisi attend
// son premier stuff.
export function chosenElements() {
  const main = mainElement();

  return main === undefined
    ? []
    : [main, ...checked().filter((one) => one !== main && available(one))];
}

// Les éléments dont les pièces ne vont pas en banque : ceux à jouer, et ceux
// des réglages qui attendent leur premier stuff.
export function keptElements() {
  const wanted = wantedElement();

  return wanted === undefined ? [] : [...new Set([...playable(), wanted, ...checked()])];
}

function checked() {
  return Object.keys(ELEMENTS).filter((one) => values[ELEMENTS[one].setting] === true);
}

// L'élément des réglages remplace-t-il, ou a-t-il remplacé, celui de la classe
// à un certain niveau ?
function replaced() {
  const wanted = wantedElement();

  return wanted !== undefined && wanted !== breed().element && (firstTier(wanted) ?? Infinity) > TIERS[0];
}

// Les éléments à jouer et, tant que ses points y sont, celui de la classe qui a
// servi en attendant.
function playable() {
  const chosen = chosenElements();
  const own = breed()?.element;

  return replaced() && !chosen.includes(own) && pointsIn(ELEMENTS[own].stat) > 0 ? [...chosen, own] : chosen;
}

// Le script peut-il changer d'élément selon les monstres ? Seulement avec
// plusieurs éléments, et sans caractéristique imposée.
export function canSwitch() {
  return values.caracteristique === FOLLOW && chosenElements().length > 1;
}

// Faut-il tenir l'élément principal en place ? Avec plusieurs éléments, et
// quand celui de la classe sert ou a servi en attendant.
export function followsMain() {
  return values.caracteristique === FOLLOW && (canSwitch() || replaced());
}

// L'élément en place : parmi ceux qui peuvent l'être, celui qui a le plus de
// points. Les points sont la seule chose que le jeu redonne à chaque connexion.
export function activeElement() {
  const [main, ...others] = playable();

  return values.caracteristique === FOLLOW
    ? others.reduce((best, one) => (pointsIn(ELEMENTS[one].stat) > pointsIn(ELEMENTS[best].stat) ? one : best), main)
    : main;
}

// La caractéristique où placer les points, undefined pour ne pas les placer :
// classe inconnue, ou points déjà placés dans un élément qui n'est pas choisi.
export function activeStat() {
  if (values.caracteristique !== FOLLOW) {
    return values.caracteristique;
  }

  const chosen = playable();
  const foreign = Object.keys(ELEMENTS).filter((one) => !chosen.includes(one) && pointsIn(ELEMENTS[one].stat) > 0);

  if (chosen.length === 0) {
    return undefined;
  }

  if (foreign.length > 0) {
    const names = foreign.map((one) => ELEMENTS[one].name).join(", ");

    if (warned !== names) {
      warned = names;
      botWarn(`progression : des points sont placés en ${names}, qui n'est pas dans les éléments choisis (${chosen.join(", ")}) : je ne place pas les nouveaux. Ajoute cet élément dans les réglages, ou réinitialise les points en jeu`);
    }

    return undefined;
  }

  return ELEMENTS[activeElement()].stat;
}

// Le stuff de cet élément est-il assez complet, dans les sacs ou porté ?
export async function elementReady(element) {
  return (await wearable(element)).length >= ENOUGH;
}

// Passe à cet élément : les points d'abord, puis le stuff et le profil de
// combat. Faux si les points n'ont pas pu changer : rien d'autre n'a bougé.
export async function switchTo(element, context) {
  if (element === undefined || context.stopping) {
    return false;
  }

  if (activeElement() !== element) {
    if (!followsMain() || !await elementReady(element)) {
      playProfile(activeElement());

      return false;
    }

    if (!await movePoints(ELEMENTS[element].stat, playable().map((one) => ELEMENTS[one].stat), context)) {
      return false;
    }

    botInfo(`progression : je passe en ${ELEMENTS[element].name}`);
    await wear(await wearable(element), context, element);
  }

  playProfile(element);

  return true;
}

// Le profil de combat de l'élément en place. Celui des réglages du bot reste
// avec un seul élément, ou tant que le principal n'a pas changé, sauf quand
// celui de la classe sert ou a servi en attendant.
function playProfile(element) {
  if (!followsMain() || profiled === element || profiled === undefined && element === mainElement() && !replaced()) {
    return;
  }

  try {
    fightSettings({ profile: ELEMENTS[element].profile });
    profiled = element;
  } catch (error) {
    botWarn(`progression : le profil de combat ${ELEMENTS[element].profile} n'a pas pu être choisi : ${error?.message ?? error}`);
  }
}

// L'élément à jouer contre ces monstres : le moins d'immunités, puis le moins
// de défaites contre eux (lost), puis le plus de dégâts d'après leurs
// résistances. À peu près à égalité, l'actuel reste.
export async function bestElement(monsters, lost = {}) {
  const now = activeElement();

  if (!canSwitch() || monsters.length === 0) {
    return now;
  }

  const known = await resistancesOf(monsters);

  if (known.length === 0) {
    return now;
  }

  const immune = (element) => known.filter((one) => one[element] >= IMMUNE).length;
  const damage = (element) => known.reduce((sum, one) => sum + Math.max(0, 100 - one[element]), 0) / known.length;
  let best = now;

  for (const element of chosenElements()) {
    if (element === now || !await elementReady(element)) {
      continue;
    }

    const gap = immune(best) - immune(element) || (lost[best] ?? 0) - (lost[element] ?? 0);

    if (gap > 0 || gap === 0 && damage(element) >= damage(best) + (best === now ? BETTER : 1)) {
      best = element;
    }
  }

  return best;
}

async function resistancesOf(monsters) {
  const unknown = [...new Set(monsters)].filter((id) => !resists.has(id));

  if (unknown.length > 0) {
    const { rows } = await query(
      `SELECT monster_id, MAX(reduction_earth), MAX(reduction_fire), MAX(reduction_water), MAX(reduction_air)
         FROM monsters__grades
        WHERE monster_id IN (SELECT value FROM json_each(?)) GROUP BY monster_id`,
      [JSON.stringify(unknown)], { limit: 100 },
    );

    for (const [id, earth, fire, water, air] of rows) {
      resists.set(Number(id), { terre: Number(earth), feu: Number(fire), eau: Number(water), air: Number(air) });
    }
  }

  return monsters.map((id) => resists.get(id)).filter((one) => one !== undefined);
}
