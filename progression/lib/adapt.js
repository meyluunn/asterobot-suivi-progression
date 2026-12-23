// Les limites des groupes, zone par zone : elles montent quand les combats se
// passent bien et descendent après des morts, une fois les autres éléments
// essayés. Gardées dans la mémoire du bot, donc dans les sauvegardes.

import { botInfo, botWarn } from "asterobot:bot";
import { character } from "asterobot:character";
import { onFight, state } from "asterobot:fight";
import { record, text } from "asterobot:gamedata";
import { values } from "asterobot:parameters";

import { items } from "./bags.js";
import { load, store } from "./store.js";

const MOST_MONSTERS = 8;
const MOST_PERCENT = 500;
const LEAST_PERCENT = 100;
const STEP = 25;

// Points pour monter d'un cran : 1 par combat proche des limites, moins pour un
// combat facile. Au retour d'un personnage plus fort, un seul suffit. Pour
// reprendre des limites qui l'ont battu, il en faut plus.
const ENOUGH = 3;
const EASY = 0.25;
const AGAIN = 10;

// Vie à garder, en part du maximum, pour qu'un combat se soit bien passé.
const GOOD_LIFE = 0.5;

// Un combat est proche des limites à partir de cette part du niveau permis.
const NEAR = 0.75;

// Niveaux gagnés, ou niveaux d'équipement en plus (toutes pièces), pour être
// devenu plus fort. Et niveaux avant de reprendre des limites perdues, ou une
// zone trop dangereuse même au plus bas.
const STRONGER = 3;
const GEAR = 50;
const LATER = 2;
const LEAVE = 3;

// La zone farmée, et ce qui est vu de son combat.
let farmed;
let fight;

export function adaptive() {
  return values.limitesAuto === true;
}

// Suit les combats. zoneHere() dit dans quelle zone est le personnage.
export function followLimits(zoneHere) {
  onFight((event) => {
    try {
      if (event.type === "started") {
        const here = farmed !== undefined && zoneHere() === farmed.zone;

        fight = here ? { ...farmed, enemies: new Map(), life: 1 } : undefined;
      }

      if (fight === undefined) {
        return;
      }

      if (event.type !== "ended") {
        look();

        return;
      }

      const done = fight;

      fight = undefined;

      // La session s'est finie avant le combat : on ne sait pas qui a gagné.
      if (done.enemies.size > 0 && (event.summary.duration !== undefined || !event.summary.alive)) {
        judge(done, event.summary.alive);
      }
    } catch (error) {
      fight = undefined;
      botWarn(`progression : limites de la zone non adaptées : ${error?.message ?? error}`);
    }
  });
}

function look() {
  const now = state();

  for (const fighter of now?.fighters ?? []) {
    if (fighter.id === now.characterId) {
      fight.life = fighter.maxLife > 0 ? fighter.life / fighter.maxLife : fight.life;
    } else if (!fighter.ally && fighter.kind === "creature" && fighter.summonerId === undefined) {
      fight.enemies.set(String(fighter.id), fighter.level);
    }
  }
}

function judge({ zone, monsters, percent, level, element, enemies, life }, alive) {
  const all = load("limits") ?? {};
  const entry = all[zone];
  const total = [...enemies.values()].reduce((sum, one) => sum + one, 0);
  const most = level * percent / 100;

  // Un groupe au-dessus des limites a attaqué le personnage : il ne dit rien
  // sur elles. Ou elles ont changé depuis.
  if (entry === undefined || entry.monsters !== monsters || entry.percent !== percent || enemies.size > monsters || total > most) {
    return;
  }

  const next = { ...entry, deaths: { ...entry.deaths } };

  if (!alive) {
    next.points = 0;
    next.quick = false;
    next.deaths[element] = (next.deaths[element] ?? 0) + 1;
    next.fix = true;
  } else if (life < GOOD_LIFE) {
    // Gagné de peu : ni mieux, ni pire.
    next.points = 0;
    next.quick = false;
  } else {
    next.points = (entry.points ?? 0) + (enemies.size >= monsters || total >= most * NEAR ? 1 : EASY);
    raise(zone, next);
  }

  store("limits", { ...all, [zone]: next });
}

// Un cran de plus : les monstres d'abord, puis le niveau du groupe.
function raise(zone, entry) {
  const up = entry.monsters < MOST_MONSTERS
    ? { monsters: entry.monsters + 1, percent: entry.percent }
    : { monsters: entry.monsters, percent: Math.min(MOST_PERCENT, entry.percent + STEP) };
  const { ceiling } = entry;
  // L'une des deux suffit : 5 monstres à 275 % après un échec à 5 et 300 %,
  // c'est presque la même chose.
  const blocked = ceiling !== undefined && (up.monsters >= ceiling.monsters || up.percent >= ceiling.percent)
    && (character().level ?? 0) < ceiling.level + LATER;
  const needed = blocked ? AGAIN : entry.quick === true ? 1 : ENOUGH;

  if (up.percent === entry.percent && up.monsters === entry.monsters || entry.points < needed) {
    return;
  }

  Object.assign(entry, up, { points: 0, deaths: {} });

  if (blocked) {
    delete entry.ceiling;
  }

  botInfo(`progression : ça se passe bien à ${nameOf(zone)}, j'augmente les limites : ${say(entry)}`);
}

// Un cran de moins : le niveau du groupe et les monstres. Faux au plus bas.
function lower(zone, entry) {
  if (entry.monsters <= 1 && entry.percent <= LEAST_PERCENT) {
    return false;
  }

  entry.ceiling = { monsters: entry.monsters, percent: entry.percent, level: character().level ?? 0 };
  entry.monsters = Math.max(1, entry.monsters - 1);
  entry.percent = Math.max(LEAST_PERCENT, entry.percent - STEP);
  entry.points = 0;
  entry.deaths = {};
  botWarn(`progression : trop de morts à ${nameOf(zone)}, je baisse les limites : ${say(entry)}`);

  return true;
}

// À faire avant de combattre dans une zone, hors combat. elements sont ceux à
// jouer, le principal d'abord, ready(élément) dit si son stuff est là,
// change(élément) y passe, et active() donne celui en place. Rend pourquoi la
// zone est trop dangereuse pour l'instant, undefined si elle peut être faite.
export async function enterZone(zone, { elements, ready, change, active, canSwitch }) {
  farmed = undefined;

  const level = character().level ?? 0;
  const before = { element: active(), gear: gearLevels() };
  const saved = (load("limits") ?? {})[zone];
  const entry = saved === undefined
    ? { monsters: clamp(values.maxMonstres, 1, MOST_MONSTERS), percent: clamp(values.niveauGroupe, LEAST_PERCENT, MOST_PERCENT), points: 0, deaths: {} }
    : { ...saved, deaths: { ...saved.deaths } };
  const keep = () => store("limits", { ...(load("limits") ?? {}), [zone]: entry });

  if (saved !== undefined) {
    comeBack(zone, entry, level, before);
  }

  if (entry.leave !== undefined && level < entry.leave) {
    return `trop dangereuse même avec ${say(entry)}, j'y reviendrai au niveau ${entry.leave}`;
  }

  delete entry.leave;

  // L'élément principal a changé dans les réglages : la zone le suit.
  if (!elements.includes(entry.element) || entry.main !== elements[0]) {
    entry.element = elements[0];
    entry.deaths = {};
  }

  entry.main = elements[0];

  if (entry.fix === true) {
    entry.fix = false;

    // Les autres éléments d'abord, une fois chacun avec les mêmes limites.
    let other;

    for (const element of canSwitch ? elements : []) {
      if (!(entry.deaths[element] > 0) && await ready(element) && (element === active() || await change(element))) {
        other = element;
        break;
      }
    }

    if (other !== undefined) {
      entry.element = other;
      botInfo(`progression : mort à ${nameOf(zone)}, j'essaie en ${other} avec les mêmes limites : ${say(entry)}`);
    } else if (lower(zone, entry)) {
      entry.element = elements[0];
    } else {
      entry.leave = level + LEAVE;
      entry.deaths = {};
      keep();

      return `trop dangereuse même avec ${say(entry)}, j'y reviendrai au niveau ${entry.leave}`;
    }
  }

  // Stuff absent, ou points qui n'ont pas pu changer : celui en place joue,
  // mais la zone garde le sien.
  if (canSwitch && entry.element !== undefined && entry.element !== active()) {
    await change(entry.element);
  }

  // Le niveau et le stuff de ce passage, pour le prochain.
  entry.level = level;
  entry.gear = { element: active(), levels: gearLevels() };
  keep();

  farmed = { zone, monsters: entry.monsters, percent: entry.percent, level, element: active() };

  return undefined;
}

// Au retour d'un personnage plus fort : ses limites et ses échecs d'avant ne
// valent plus. Il repart un peu plus haut, et monte plus vite jusqu'au premier
// combat difficile.
function comeBack(zone, entry, level, { element, gear }) {
  const levels = level - (entry.level ?? level);

  // Le stuff d'un autre élément ne se compare pas.
  const better = entry.gear?.element === element ? gear - entry.gear.levels : 0;

  if (levels < STRONGER && better < GEAR) {
    return;
  }

  const steps = Math.min(3, Math.floor(levels / 5));

  for (let i = 0; i < steps; i += 1) {
    if (entry.monsters < MOST_MONSTERS) {
      entry.monsters += 1;
    } else {
      entry.percent = Math.min(MOST_PERCENT, entry.percent + STEP);
    }
  }

  Object.assign(entry, { points: 0, deaths: {}, fix: false, quick: true });
  delete entry.ceiling;
  delete entry.leave;
  botInfo(`progression : je suis plus fort qu'à mon dernier passage à ${nameOf(zone)}, je cherche de nouveau les bonnes limites : ${say(entry)} pour commencer`);
}

// Les limites de cette zone maintenant : elles changent après un combat.
export function limitsOf(zone) {
  const entry = adaptive() ? (load("limits") ?? {})[zone] : undefined;
  const limits = { monsters: entry?.monsters ?? values.maxMonstres, percent: entry?.percent ?? values.niveauGroupe };

  if (farmed?.zone === zone) {
    farmed = { ...farmed, ...limits, level: character().level ?? farmed.level };
  }

  return limits;
}

export function leaveZone() {
  farmed = undefined;
}

// Pour la fenêtre du Mac.
export function limitsText() {
  return farmed === undefined ? undefined : say(farmed);
}

function say({ monsters, percent }) {
  return `${monsters} monstre${monsters > 1 ? "s" : ""} au plus, ${percent} %`;
}

function gearLevels() {
  return (items() ?? []).filter((stack) => stack.position >= 0 && stack.position <= 15)
    .reduce((sum, stack) => sum + Number(record("items", stack.itemId)?.level ?? 0), 0);
}

function clamp(value, least, most) {
  return Math.min(most, Math.max(least, Number(value)));
}

function nameOf(zone) {
  return text(record("sub_areas", zone)?.name_id ?? 0) ?? `zone ${zone}`;
}
