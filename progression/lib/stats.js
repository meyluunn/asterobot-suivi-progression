// Les points de caractéristiques à placer. La demande donne, pour chaque
// caractéristique, le total des points qui y sont placés, et non ce qu'on
// ajoute : le 30/11/2026, passer de 112 à 113 d'agilité a envoyé 126, soit
// 100 + 13 x 2. Les totaux des autres caractéristiques sont donc renvoyés
// tels quels.

import { botInfo, botWarn } from "asterobot:bot";
import { character } from "asterobot:character";
import { on, send } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { FinalError } from "./errors.js";

// La caractéristique des points restants.
const FREE = 3;

const POINTS_PER_LEVEL = 5;
const LAST_LEVEL = 200;

// Ce que coûte un point de plus à partir de chaque valeur : pareil pour toutes
// les classes dans les données du jeu.
const ELEMENT = [[0, 1], [100, 2], [200, 3], [300, 4]];

const STATS = {
  force: { id: 10, field: "strength", name: "force", costs: ELEMENT },
  vitalite: { id: 11, field: "vitality", name: "vitalité", costs: [[0, 1]] },
  sagesse: { id: 12, field: "wisdom", name: "sagesse", costs: [[0, 3]] },
  chance: { id: 13, field: "chance", name: "chance", costs: ELEMENT },
  agilite: { id: 14, field: "agility", name: "agilité", costs: ELEMENT },
  intelligence: { id: 15, field: "intelligence", name: "intelligence", costs: ELEMENT },
};

// Le temps laissé au jeu pour répondre, en millisecondes.
const ANSWER = 5000;
const STEP = 250;

// Entre la réinitialisation et le placement, en millisecondes.
const AFTER_RESET = 1500;

let last;

// Après un refus ou un compte qui ne tombe pas juste, plus rien n'est envoyé
// jusqu'au prochain lancement.
let blocked = false;
let warned = false;

export function followStats() {
  on("CharacterCharacteristicsEvent", (traffic) => {
    try {
      const { characteristics = [], alignmentInformation } = traffic.payload?.stats ?? {};
      const base = new Map(characteristics.map((stat) => [stat.characteristicId, Number(stat.detailed?.base ?? 0)]));

      if (base.has(FREE)) {
        last = { base, level: Number(alignmentInformation?.characterLevel ?? 0) };
      }
    } catch (error) {
      botWarn(`progression : caractéristiques non lues : ${error?.message ?? error}`);
    }
  });
}

// Les points placés dans une caractéristique, 0 si le jeu ne les a pas dits.
export function pointsIn(stat) {
  return last === undefined ? 0 : total(STATS[stat].costs, last.base.get(STATS[stat].id) ?? 0);
}

// Déplace tous les points vers une caractéristique : le bouton du jeu les
// libère (gratuit, même dans une salle de donjon, captures du 01/12/2026), puis
// ils sont replacés. N'y touche pas si l'une des autres que « movable » en a.
// Si seul le placement échoue, c'est une erreur définitive : sans points, le
// personnage ne doit pas se battre.
export async function movePoints(stat, movable, context) {
  if (last === undefined || blocked || context.stopping || character().inFight !== false) {
    return false;
  }

  const elsewhere = Object.keys(STATS).filter((name) => !movable.includes(name) && pointsIn(name) > 0);
  const all = Object.keys(STATS).reduce((sum, name) => sum + pointsIn(name), last.base.get(FREE));
  const expected = POINTS_PER_LEVEL * (Math.min(last.level, LAST_LEVEL) - 1);

  if (elsewhere.length > 0 || all !== expected) {
    if (!warned) {
      warned = true;
      botWarn(`progression : je ne change pas d'élément : ${elsewhere.length > 0
        ? `des points sont placés en ${elsewhere.map((name) => STATS[name].name).join(", ")}`
        : `je compte ${all} points au lieu de ${expected}`}`);
    }

    return false;
  }

  try {
    await send("ResetCharacterCharacteristicsRequest", {});
  } catch (error) {
    blocked = true;
    botWarn(`progression : les points n'ont pas pu être réinitialisés : ${error?.message ?? error}`);

    return false;
  }

  if (!await settled(() => last.base.get(FREE) === expected)) {
    blocked = true;
    botWarn("progression : le jeu n'a pas confirmé la réinitialisation des points, je ne change plus d'élément avant le prochain lancement");

    return false;
  }

  await sleep(AFTER_RESET);
  await placePoints(context, stat, true);

  if (pointsIn(stat) === 0) {
    throw new FinalError(`les points ont été réinitialisés mais pas replacés en ${STATS[stat].name} : place-les à la main, puis relance le script`);
  }

  return true;
}

// Place les points restants, hors combat. force : même si un arrêt est
// demandé, pour ne pas laisser le personnage sans points.
export async function placePoints(context, stat, force = false) {
  const chosen = STATS[stat];

  if (chosen === undefined || last === undefined || blocked || context.stopping && !force || character().inFight !== false) {
    return;
  }

  const { base, level } = last;
  const free = base.get(FREE);
  const from = base.get(chosen.id) ?? 0;
  const to = reachable(chosen.costs, from, free);

  if (to === from) {
    return;
  }

  const invested = Object.values(STATS).map((stat) => [stat.field, total(stat.costs, base.get(stat.id) ?? 0)]);
  const sum = invested.reduce((all, [, points]) => all + points, free);
  const expected = POINTS_PER_LEVEL * (Math.min(level, LAST_LEVEL) - 1);

  if (sum !== expected) {
    blocked = true;
    botWarn(`progression : ${free} points de caractéristiques à placer, mais j'en compte ${sum} au total au lieu de ${expected} : je n'y touche pas`);

    return;
  }

  const spent = total(chosen.costs, to) - total(chosen.costs, from);

  try {
    await send("CharacterCharacteristicUpgradeRequest", {
      ...Object.fromEntries(invested),
      [chosen.field]: total(chosen.costs, to),
    });

    for (let waited = 0; waited < ANSWER; waited += STEP) {
      if (last.base.get(chosen.id) === to && last.base.get(FREE) === free - spent) {
        botInfo(`progression : ${spent} points placés, ${chosen.name} de base ${from} -> ${to}, il en reste ${free - spent}`);

        return;
      }

      await sleep(STEP);
    }
  } catch (error) {
    blocked = true;
    botWarn(`progression : les points de caractéristiques n'ont pas pu être placés : ${error?.message ?? error}`);

    return;
  }

  blocked = true;
  botWarn(`progression : le jeu n'a pas confirmé les ${spent} points en ${chosen.name}, je ne réessaie pas avant le prochain lancement`);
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

// La plus haute valeur que ces points permettent.
function reachable(costs, from, points) {
  let value = from;
  let left = points;

  for (let cost = costAt(costs, value); cost <= left; cost = costAt(costs, value)) {
    left -= cost;
    value += 1;
  }

  return value;
}

// Les points placés pour arriver à cette valeur.
function total(costs, value) {
  return costs.reduce((sum, [start, cost], index) => {
    const end = costs[index + 1]?.[0] ?? Infinity;

    return sum + Math.max(0, Math.min(value, end) - start) * cost;
  }, 0);
}

function costAt(costs, value) {
  return costs.filter(([start]) => start <= value).at(-1)[1];
}
