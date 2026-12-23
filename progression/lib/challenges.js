// Les challenges des combats : le bonus de drop, et les tours de l'IA qui
// respectent leurs règles. L'IA calcule toujours les tours : le script choisit
// parmi eux, et la laisse jouer quand c'est risqué ou qu'aucun ne convient.

import { botInfo, botWarn } from "asterobot:bot";
import { onDecision, onFight } from "asterobot:fight";
import { query } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { distance } from "asterobot:pathfinding";
import { on, send } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { load, store } from "./store.js";

const BONUSES = { drop: "CHALLENGE_DROP_BONUS", xp: "CHALLENGE_EXPERIENCE_BONUS" };

// Un tour vaut au moins cette part du meilleur, pour l'IA, pendant tant de
// tours de combat au plus : un challenge ne doit pas faire durer le combat.
const WORTH = 0.6;
const ROUNDS = 10;

// Le temps laissé au jeu pour confirmer le bonus, en millisecondes.
const CONFIRM = 2000;

const ZOMBIE = 1;
const STATUE = 2;
const VERSATILE = 6;
const NOMAD = 8;
const BOLD = 36;
const CAREFUL = 40;

// Une cible désignée par le jeu : Premier, Cruel, Ordonné, Élitiste,
// Imprévisible et Tueur à gages.
const TARGETED = [3, 10, 25, 32, 34, 35];

// Dernier : la cible désignée doit mourir en dernier.
const LAST = 4;

const names = new Map();
const running = new Map();
let turn;
let asked = false;
let confirmed = false;
const told = new Set();

// Relevé au début du combat : la zone n'est pas toujours connue ensuite. Sans
// le savoir, l'IA joue normalement.
let inDungeon = true;

// dungeon() dit si le personnage est dans un donjon, ou si rien ne le dit.
export async function followChallenges(dungeon) {
  const { rows } = await query(
    "SELECT record_id, name FROM _names WHERE record_table = 'challenges' AND language = 'fr' AND ordinal = 0",
    [], { limit: 5000 },
  );

  rows.forEach(([id, name]) => names.set(Number(id), name));

  on("ContextCreationEvent", safely((payload) => {
    if (payload.context === "FIGHT") {
      running.clear();
      turn = undefined;
      asked = false;
      confirmed = false;
    }
  }));

  // Asterobot choisit l'XP pendant la préparation (vu le 01/12/2026) : le
  // script demande ensuite l'autre bonus, une fois par combat.
  on("ChallengeBonusChoiceSelectedEvent", safely((payload) => {
    const wanted = BONUSES[values.bonusDefi];

    if (values.defis === true && wanted !== undefined && payload.challengeBonus !== wanted && !asked) {
      asked = true;
      void choose(wanted);
    } else if (asked && payload.challengeBonus === wanted) {
      confirmed = true;
      once("yes", () => botInfo(`progression : le jeu a accepté le bonus de ${values.bonusDefi === "xp" ? "XP" : "drop"} pour les challenges`));
    }
  }));

  on("ChallengeAddEvent", safely((payload) => follow(payload.challenge, true)));
  on("ChallengeTargetsEvent", safely((payload) => follow(payload.challenge, false)));
  on("ChallengeResultEvent", safely((payload) => finish(Number(payload.challengeId), payload.success === true)));

  onFight((event) => {
    if (event.type === "started") {
      inDungeon = dungeon();
    } else if (event.type === "actionPlayed" && event.action === "cast" && turn?.fighter === event.fighter) {
      turn.spells.push(String(event.spell));
    } else if (event.type === "turnEnded") {
      turn = undefined;
    }
  });

  onDecision((decision) => {
    // Une erreur ici laisserait l'IA jouer, mais à chaque décision.
    try {
      return decide(decision);
    } catch (error) {
      botWarn(`progression : challenge laissé à l'IA : ${error?.message ?? error}`);
      running.clear();

      return undefined;
    }
  });
}

// Une seule fois par lancement, pour ne pas remplir la console.
function once(what, say) {
  if (!told.has(what)) {
    told.add(what);
    say();
  }
}

async function choose(bonus) {
  try {
    await sleep(300 + Math.floor(Math.random() * 300));
    await send("ChallengeBonusChoiceRequest", { challengeBonus: bonus });
    await sleep(CONFIRM);

    if (asked && !confirmed) {
      once("no", () => botWarn("progression : le jeu n'a pas confirmé le bonus de challenge demandé"));
    }
  } catch (error) {
    botWarn(`progression : bonus de challenge non choisi : ${error?.message ?? error}`);
  }
}

function follow(challenge, added) {
  const id = Number(challenge?.challengeId);

  if (!(id > 0) || !added && !running.has(id)) {
    return;
  }

  running.set(id, (challenge.targets ?? []).map((target) => String(target.geaq)));

  if (added && values.defis === true) {
    const { won = 0, lost = 0 } = (load("challenges") ?? {})[id] ?? {};
    const past = won + lost > 0 ? `, ${won} réussi(s) sur ${won + lost}` : "";
    const plan = !handled(id) ? "joué normalement par l'IA" : inDungeon ? "pas suivi en donjon" : "j'essaie de le faire";

    botInfo(`progression : challenge ${nameOf(id)} (bonus XP ${challenge.xpBonus}, drop ${challenge.dropBonus}${past}) : ${plan}`);
  }
}

function finish(id, success) {
  if (!running.delete(id)) {
    return;
  }

  const all = load("challenges") ?? {};
  const { won = 0, lost = 0 } = all[id] ?? {};

  store("challenges", { ...all, [id]: success ? { won: won + 1, lost } : { won, lost: lost + 1 } });

  if (values.defis === true) {
    botInfo(`progression : challenge ${nameOf(id)} ${success ? "réussi" : "raté"}`);
  }
}

function decide({ stage, fight, options }) {
  if (values.defis !== true || stage !== "action" || running.size === 0 || fight.turn !== fight.characterId || inDungeon) {
    return undefined;
  }

  const me = fight.fighters.find((fighter) => fighter.id === fight.characterId);

  if (me === undefined) {
    return undefined;
  }

  if (turn === undefined || turn.fighter !== me.id || turn.round !== fight.round) {
    turn = { fighter: me.id, round: fight.round, cell: me.cell, mp: me.mp, spells: [], stepped: false };
  }

  return pickTurn({ running, fight, me, options, turn, life: values.defisVie, distance });
}

// Le tour de l'IA à jouer, undefined pour la laisser faire. Sans effet de bord,
// sauf turn.stepped.
export function pickTurn({ running: challenges, fight, me, options, turn: start, life, distance: away }) {
  const rules = [...challenges].filter(([id]) => handled(id));

  if (rules.length === 0 || options.length === 0 || fight.round > ROUNDS || me.life * 100 < me.maxLife * life) {
    return undefined;
  }

  const enemies = fight.fighters.filter((fighter) => !fighter.ally && fighter.alive);
  const best = options[0].score;
  const enough = (score) => score >= best - Math.abs(best) * (1 - WORTH);
  const fits = (option) => rules.every(([id, targets]) => respects(id, targets, { actions: option.actions, me, enemies, start, away }));
  const found = options.findIndex((option) => enough(option.score) && fits(option));

  if (found >= 0) {
    return found === 0 ? undefined : { option: found };
  }

  // Zombie : l'IA veut finir son tour sans avoir bougé, un pas suffit.
  const ending = options[0].actions.every((action) => action.endTurn === true);

  if (rules.length === 1 && rules[0][0] === ZOMBIE && ending && me.mp === start.mp && me.mp > 0 && !start.stepped) {
    const taken = new Set(fight.fighters.filter((fighter) => fighter.alive).map((fighter) => fighter.cell));
    const nearest = (cell) => Math.min(...enemies.map((enemy) => away(cell, enemy.cell)));
    const steps = Array.from({ length: 560 }, (_, cell) => cell)
      .filter((cell) => away(cell, me.cell) === 1 && !taken.has(cell))
      .sort((a, b) => nearest(b) - nearest(a));

    if (steps.length > 0) {
      // Un seul essai par tour : la case peut être un obstacle.
      start.stepped = true;

      return { actions: [{ move: steps[0] }, { endTurn: true }] };
    }
  }

  return undefined;
}

export function handled(id) {
  return [ZOMBIE, STATUE, VERSATILE, NOMAD, BOLD, CAREFUL, LAST, ...TARGETED].includes(id);
}

// La suite du tour respecte-t-elle cette règle ? Les effets des sorts (qui
// meurt, qui est déplacé) ne sont pas connus : tout est revu à chaque action.
function respects(id, targets, { actions, me, enemies, start, away }) {
  let cell = me.cell;
  let walked = 0;

  for (const { move } of actions) {
    if (move !== undefined) {
      walked += away(cell, move);
      cell = move;
    }
  }

  const casts = actions.filter((action) => action.cast !== undefined);
  const beside = enemies.some((enemy) => away(cell, enemy.cell) === 1);

  switch (id) {
    case ZOMBIE:
      return start.mp - me.mp + walked === 1;
    case STATUE:
      return cell === start.cell;
    case NOMAD:
      // Un détour coûte plus que la distance : au pire, l'essai échoue.
      return walked >= me.mp;
    case BOLD:
      return beside;
    case CAREFUL:
      return !beside;
    case VERSATILE: {
      const spells = [...start.spells, ...casts.map((action) => String(action.cast))];

      return new Set(spells).size === spells.length;
    }
    default:
      break;
  }

  const designated = enemies.filter((enemy) => targets.includes(String(enemy.id)));

  // Sans cible connue, ou seule en vie, il n'y a rien à respecter.
  if (designated.length === 0 || designated.length === enemies.length) {
    return true;
  }

  return casts.every((action) => {
    // Sur soi, comme un bonus.
    if (action.cell === me.cell || action.target !== undefined && String(action.target) === String(me.id)) {
      return true;
    }

    const hit = enemies.find((enemy) => action.target !== undefined
      ? String(enemy.id) === String(action.target)
      : enemy.cell === action.cell);

    // Une case vide est souvent celle d'un sort de zone.
    return hit !== undefined && designated.includes(hit) === (id !== LAST);
  });
}

function nameOf(id) {
  return names.get(id) ?? `n° ${id}`;
}

// Un gestionnaire qui lance une erreur arrêterait le script.
function safely(handle) {
  return (traffic) => {
    try {
      handle(traffic.payload ?? {});
    } catch (error) {
      botWarn(`progression : challenge non suivi : ${error?.message ?? error}`);
    }
  };
}
