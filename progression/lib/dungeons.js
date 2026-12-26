// Les donjons : lesquels, dans quel ordre, et comment en faire un.
//
// L'entrée, les salles et la sortie suivent la capture de la Crypte de Kardorim
// du 29/11/2026 ; les autres donjons n'ont pas été vus. Le script lit le texte
// de chaque réponse de PNJ dans les données du jeu et ne choisit que celles
// qu'il reconnaît. Dans tous les autres cas, il s'arrête plutôt que de deviner.

import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { character } from "asterobot:character";
import { query, record, text } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { distance } from "asterobot:pathfinding";
import { send, wait } from "asterobot:protocol";
import { sleep } from "asterobot:timers";
import { mapInfo, travel } from "@asterobot:base";

import { itemCount, items } from "./bags.js";
import { attack } from "./fight.js";
import { lastFight } from "./kills.js";
import { ready } from "./ready.js";
import { load, store } from "./store.js";
import { addHistory, showRoom } from "./view.js";

// Parler à un PNJ, comme la banque de base.
const TALK = 3;
const ANSWER = 5000;
const QUESTIONS = 20;

// Attentes en secondes : l'entrée, et après un combat le changement de salle
// ou l'apparition d'un groupe.
const ENTER = 20;
const ROOM = 12;

// Saisonnier : Donjon de Nowel. Infaisable seul : Donjon des Larves, il faut au
// moins deux joueurs. Ce qui ne tombe que là est acheté.
const EXCLUDED = [33, 36];

const KEY = /^(Donner|Utiliser|Montrer|Présenter) la clef( et (entrer|rentrer|franchir)[^.]*)?\.?$/;
// Reprendre sans clef un donjon quitté, là où il a été laissé, puis le
// confirmer (Château Ensablé, capture du 01/12/2026).
const RESUME = /^Reprendre .+ où vous l'avez quittée?\.?$/;
const BACK = /^Retourner dans cette salle\.?$/;

const KEYRING = /^Utiliser le trousseau de clefs\.?$/;

// « Se laisser faire » : le Capitaine Igloute, au Château Ensablé. Seulement
// une fois la clef donnée.
// Après le trousseau, le jeu demande une confirmation (Donjon des Squelettes, 03/12/2026).
const YES = /^(Oui|Se laisser faire|Confirmer l'utilisation du trousseau de clefs)\.?$/;
const GO_ON = /^(Continuer la discussion|Poursuivre la discussion|Écouter la suite|Continuer à écouter|Préciser que vous voulez entrer dans [^.]*)\.?$/;
const ENTER_REPLY = /^(Entrer|Rentrer|Pénétrer|Franchir|Accepter|Confirmer|Utiliser le trousseau de clefs)(?!\p{L})/iu;
const REFUSE_ENTRY = /^(Non|Ne pas utiliser|Refuser|Renoncer|S'en aller|Partir|Quitter|Sortir)(?!\p{L})/iu;

// Une réponse seule et sans action ne fait que continuer la conversation (celle
// du Capitaine Igloute en a une dizaine), sauf si son texte dit autre chose.
const NOT_ALONE = /kamas|clef|trousseau|^(Donner|Remettre|Acheter|Payer|Échanger|Proposer|Accepter|Prendre|Utiliser|Montrer|Présenter|Affronter|Combattre|Attaquer|Quitter|Sortir|Partir|Retourner|Reprendre|Téléporter|Refuser|Renoncer|Entrer|Se sauver|Se téléporter|Suivre)(?!\p{L})|s'en aller/iu;
// Choisir son boss en parlant aux boss eux-mêmes (Gelaxième Dimension : « Attaquer
// la Gelée Royale Citron. »). « Attaquer les Gelées Royales. », tous à la fois,
// n'est jamais choisi.
const ATTACK = /^Attaquer (?:la |le |l')(.+?)\.?$/;
// Tous les boss d'un coup (« Attaquer les Gelées Royales. ») : pris quand c'est
// le seul combat proposé, à la demande de l'utilisateur.
const ATTACK_ALL = /^Attaquer les .+?\.?$/;

// L'effet « Téléporte » : une clef qui se mange au lieu de se donner
// (Multygely, Gelaxième Dimension).
const TELEPORT = 826;

const EXIT = /^(Sortir|Quitter)(?!.*\barme\b)[^?]*$/;
const LEAVE = /^(Non|S'en aller|Refuser et s'en aller|Le remercier et s'en aller)\.?$/;

// Les donjons qui demandent au moins un objet et dont l'entrée est connue du
// graphe de déplacement, par niveau.
export async function loadDungeons() {
  const { rows, truncated } = await query(
    `SELECT d.id, n.name, d.optimal_player_level, d.min_level, d.entrance_map_id, d.exit_map_id,
            d.map_ids, d.bosses, d.required_objects, s.area_id
       FROM dungeons d
       LEFT JOIN _names n ON n.record_table = 'dungeons' AND n.record_id = d._id
                         AND n.language = 'fr' AND n.ordinal = 0
       JOIN maps_information mi ON mi._id = d.entrance_map_id
       JOIN sub_areas s ON s.id = mi.sub_area_id
      WHERE json_array_length(d.required_objects) > 0
        AND EXISTS (SELECT 1 FROM world_vertices v WHERE v.map_id = d.entrance_map_id)
      ORDER BY d.optimal_player_level, d.id`, [], { limit: 1000 },
  );

  if (truncated) {
    throw new Error("la liste des donjons est incomplète");
  }

  return rows
    .map(([id, name, level, min, entrance, exit, maps, bosses, keys, area]) => ({
      id: Number(id),
      name: name ?? `donjon ${id}`,
      level: Math.max(Number(level), Number(min)),
      entrance: Number(entrance),
      exit: Number(exit),
      rooms: list(maps).map(Number),
      bosses: list(bosses).map(Number),
      keys: list(keys).map((key) => ({ id: Number(key.id), quantity: Number(key.quantity ?? 1) })),
      area: Number(area),
    }))
    .filter((dungeon) => !EXCLUDED.includes(dungeon.id))
    // Une clef qui se mange (Multygely) fait entrer de n'importe où : pas de
    // carte d'entrée à rejoindre.
    .map((dungeon) => ({ ...dungeon, anywhere: dungeon.keys.some((key) => teleports(key.id)) }));
}

// Combien de fois un donjon a été terminé, d'après la mémoire du bot et le
// réglage « Donjons déjà faits ».
export function doneCount(id) {
  return Math.max(Number(load("dungeons")?.[id] ?? 0), Number(values.donjonsFaits?.[id] ?? 0));
}

export function allDone() {
  const all = { ...(values.donjonsFaits ?? {}) };

  for (const id of Object.keys(load("dungeons") ?? {})) {
    all[id] = doneCount(id);
  }

  return all;
}

// A-t-il dans les sacs de quoi entrer ?
export function hasKeys(dungeon) {
  return dungeon.keys.every((key) => (itemCount(key.id) ?? 0) >= key.quantity);
}

// Fait un donjon, depuis sa carte d'entrée ou la salle où est le personnage :
// une mort ou une déconnexion l'y laisse (Château Ensablé, le 01/12/2026). Rend pourquoi il n'a pas pu y
// entrer, undefined une fois terminé. Toute autre difficulté lance une erreur,
// qui arrête le script.
// options.want : les objets cherchés, pour choisir le boss qui les donne quand le
// donjon en fait choisir un. options.leave() : une raison de quitter le donjon
// avant la salle suivante, undefined pour continuer.
// Rendu par playDungeon quand il s'arrête devant le boss (options.skipBoss) :
// la ressource cherchée tombe sur les autres monstres.
export const BOSS_SKIPPED = "boss évité";

// Les noms d'un groupe, « Gelée Bleue x2, Gelée Menthe ».
function groupNames(monsters) {
  const counts = new Map();

  for (const monster of monsters) {
    const name = text(record("monsters", monster)?.name_id ?? 0) ?? `monstre ${monster}`;

    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  return [...counts].map(([name, count]) => (count > 1 ? `${name} x${count}` : name));
}

export async function playDungeon(dungeon, recover, context, prepare = async () => {}, options = {}) {
  const resumed = dungeon.rooms.includes(here());
  const refused = resumed ? undefined : await enter(dungeon);

  if (refused !== undefined) {
    return refused;
  }

  // Les raccourcis et la relance lisent cette valeur pour ne pas couper le bot
  // en plein donjon : la console, elle, perd ses anciennes lignes.
  store("inside", dungeon.id);
  botInfo(resumed
    ? `progression : je reprends ${dungeon.name}, salle ${dungeon.rooms.indexOf(here()) + 1} de la liste`
    : `progression : entré dans ${dungeon.name}`);

  let room;

  // Le numéro de la salle, pour la fenêtre : les salles passées pendant ce
  // donjon. Une reprise part de sa place dans la liste du jeu.
  let shownRoom;
  let roomCount = resumed ? Math.max(0, dungeon.rooms.indexOf(here())) : 0;
  const bossRoom = dungeon.rooms[dungeon.rooms.length - 1];
  const markRoom = (monsters = [], boss = false, skipped = false) => {
    const map = here();

    if (!dungeon.rooms.includes(map)) {
      return;
    }

    if (map !== shownRoom) {
      shownRoom = map;
      roomCount += 1;
    }

    showRoom({
      dungeon: dungeon.name,
      number: Math.min(roomCount, dungeon.rooms.length),
      total: dungeon.rooms.length,
      boss: boss || map === bossRoom || monsters.some((one) => dungeon.bosses.includes(one)),
      skipped,
      monsters: groupNames(monsters),
    });
  };

  try {
    return await playRooms();
  } finally {
    showRoom(undefined);
  }

  async function playRooms() {
  // Chaque salle demande un combat ; la marge couvre une salle à deux groupes.
  for (let fights = 0; ; fights += 1) {
    if (fights > dungeon.rooms.length * 2) {
      throw new Error(`trop de combats dans ${dungeon.name}`);
    }

    // Un arrêt demandé en plein donjon laisse le personnage dans sa salle.
    if (context.stopping) {
      return "arrêt demandé en plein donjon";
    }

    // Une autre activité demandée (mode kamas) : le script le fera sortir.
    const leave = options.leave?.();

    if (leave !== undefined) {
      return leave;
    }

    await recover();

    if (context.stopping) {
      return "arrêt demandé en plein donjon";
    }

    // Le mode a pu changer pendant le repos.
    const leaveNow = options.leave?.();

    if (leaveNow !== undefined) {
      return leaveNow;
    }

    room = here();
    markRoom();

    if (!await until(ROOM, () => groupsHere() || !dungeon.rooms.includes(here()))) {
      // Pas de groupe : des boss à qui parler pour choisir lequel affronter.
      // Le boss n'est pas l'objectif : la boucle le fait sortir.
      if (options.skipBoss?.() === true) {
        markRoom([], true, true);
        botInfo(`progression : ${dungeon.name}, salle du boss atteinte : je ne l'affronte pas, ce que je cherche tombe sur les autres monstres`);

        return BOSS_SKIPPED;
      }

      markRoom([], true);

      const boss = await chooseBoss(dungeon, room, options.want ?? [], prepare);

      if (boss === undefined) {
        throw new Error(`aucun groupe dans la salle ${room} de ${dungeon.name}`);
      }

      if (!await until(ENTER, () => character().inFight === true || here() !== room || groupsHere())) {
        throw new Error(`${dungeon.name} : ${bossName(boss)} choisi, mais aucun combat n'a commencé`);
      }

      if (character().inFight === true) {
        await ready(context);

        const fight = lastFight();

        if (fight?.alive && dungeon.bosses.some((one) => fight.monsters.includes(one))) {
          countBoss(dungeon, fight.monsters);
          break;
        }

        await until(ROOM, () => here() !== room);
      }

      continue;
    }

    if (!dungeon.rooms.includes(here())) {
      throw new Error(`sorti de ${dungeon.name} avant d'avoir battu le boss`);
    }

    const group = groupHere();
    const bossHere = group.some((one) => dungeon.bosses.includes(one));

    if (bossHere && options.skipBoss?.() === true) {
      markRoom(group, true, true);
      botInfo(`progression : ${dungeon.name}, salle du boss atteinte : je ne l'affronte pas, ce que je cherche tombe sur les autres monstres`);

      return BOSS_SKIPPED;
    }

    markRoom(group, bossHere);
    await prepare(room, group);

    if (context.stopping) {
      return "arrêt demandé en plein donjon";
    }

    const result = await attack({ archmonsters: "allow", maxFights: 1 }, context);

    if (result?.nothingToDo) {
      throw new Error(`le groupe de la salle ${room} de ${dungeon.name} n'a pas pu être attaqué`);
    }

    const fight = lastFight();

    if (fight.alive && dungeon.bosses.some((boss) => fight.monsters.includes(boss))) {
      countBoss(dungeon, fight.monsters);
      break;
    }

    await until(ROOM, () => here() !== room);
  }

  store("dungeons", { ...allDone(), [dungeon.id]: doneCount(dungeon.id) + 1 });
  addHistory("donjon", `Terminé ${dungeon.name}`);
  botInfo(`progression : ${dungeon.name} terminé (${doneCount(dungeon.id)} fois)`);

  if (!context.stopping) {
    await leave(dungeon, room);
  }

  return undefined;
  }
}

// Sort du donjon une fois le boss battu. Le jeu peut faire sortir tout seul,
// ou mener à une dernière carte, absente des salles du donjon et du graphe, où
// un PNJ fait sortir. Sans ce PNJ, travel() cherche la sortie.
async function leave(dungeon, bossRoom) {
  await until(ROOM, () => here() !== bossRoom);
  await sleep(2000);

  if (await outside(dungeon)) {
    return;
  }

  if (await exitByButton() && await outside(dungeon)) {
    return;
  }

  const exit = await exitByNpc();

  if (exit.talked) {
    if (exit.out && await outside(dungeon)) {
      return;
    }

    throw new Error(exit.out
      ? `${dungeon.name} est terminé, mais le PNJ ne m'a pas fait sortir`
      : `${dungeon.name} est terminé, mais aucun PNJ ne propose de sortir : ${exit.heard.join(", ") || "aucune réponse"}`);
  }

  try {
    await travel(dungeon.exit, { risky: false });
  } catch (error) {
    throw new Error(`${dungeon.name} est terminé, mais je n'arrive pas à en sortir : ${error?.message ?? error}`);
  }
}

// Le bouton « sortir du donjon » du client renvoie à la carte d'entrée. Le
// protocole du jeu admet ce message depuis Asterobot 0.8.2. Si une demande
// sans paramètre ne change pas la carte, retenter avec le booléen de confirmation.

// Sortie particulière de la bibliothèque du Maître Corbac.
export async function exitCorbac() {
  const inLibrary = () =>
    Number(record("maps_information", here())?.sub_area_id) === 1038;

  if (!inLibrary()) return undefined;
  if (character().inFight === true) return false;

  const first = 159121408;

  try {
    botInfo("progression : sortie spéciale de la bibliothèque du Maître Corbac");

    if (here() !== first) {
      await travel(first, { risky: false });
      if (here() !== first) {
        botWarn("progression : impossible de rejoindre la première salle");
        return false;
      }
    }

    const map = currentMap();

    for (const npc of map?.actors ?? []) {
      if (npc.npc !== true) continue;

      const question = await ask(() => send("NpcGenericActionRequest", {
        npcActionId: TALK,
        npcId: Number(npc.id),
        npcMapId: map.mapId,
      }));

      if (question === undefined) continue;

      const replies = await repliesOf(question);
      const reply = replies.find(one =>
        /^Sortir de la bibliothèque\.?$/iu.test(one.text.trim())
      );

      if (!reply) {
        await closeDialog();
        continue;
      }

      botInfo("progression : Sortir de la bibliothèque");
      await sleep(900);
      await ask(() => send("NpcDialogReplyRequest", {
        replyId: reply.id,
      }));

      if (await until(ENTER, () => here() !== 0 && !inLibrary())) {
        botInfo(`progression : bibliothèque quittée, carte ${here()}`);
        return true;
      }

      await closeDialog();
      return false;
    }

    botWarn("progression : réponse de sortie de Virgil introuvable");
    return false;
  } catch (error) {
    botWarn(`progression : sortie Corbac impossible : ${error?.message ?? error}`);
    return false;
  }
}

export async function exitByButton() {
  const from = here();

  if (!from || character().inFight === true) return false;

  const corbac = await exitCorbac();
  if (corbac !== undefined) return corbac;


  for (const payload of [{}]) {
    const response = wait("DungeonExitResponse", { timeout: ANSWER });
    response.catch(() => {});

    try {
      botInfo(`progression : je demande la sortie du donjon depuis la carte ${from}`);
      await send("DungeonExitRequest", payload);
      await response.catch(() => undefined);
    } catch (error) {
      botWarn(`progression : sortie de donjon refusée : ${error?.message ?? error}`);
    }

    if (await until(8, () => here() !== from && here() !== 0)) {
      botInfo(`progression : sortie du donjon confirmée, carte ${here()}`);
      return true;
    }
  }

  return false;
}

// Explore chaque branche du dialogue de chaque PNJ. Une réponse comme
// « Bonjour » peut ouvrir une autre question, et une branche sans sortie ne
// doit pas cacher les autres réponses de la question précédente.
export async function exitByNpc() {
  const map = currentMap();
  const npcs = (map?.actors ?? [])
    .filter((actor) => actor.npc === true)
    .sort((a, b) => distance(map.cellId ?? 0, a.cellId ?? 0) - distance(map.cellId ?? 0, b.cellId ?? 0));
  const heard = [];

  for (const npc of npcs) {
    const pending = [[]];
    const seen = new Set();
    let choices = 0;

    while (pending.length > 0) {
      const path = pending.shift();
      const before = here();
      let question = await ask(() => send("NpcGenericActionRequest", {
        npcActionId: TALK, npcId: Number(npc.id), npcMapId: map.mapId,
      }));

      // Rejoue le chemin jusqu'à une question encore inexplorée.
      for (const id of path) {
        if (question === undefined || here() !== before) {
          break;
        }

        const replies = await repliesOf(question);
        const reply = replies.find((one) => one.id === id);

        if (reply === undefined) {
          await closeDialog();
          question = undefined;
          break;
        }

        botInfo(`progression : réponse au PNJ ${npc.id} : ${reply.text}`);
        await sleep(900);
        question = await ask(() => send("NpcDialogReplyRequest", { replyId: id }));
      }

      if (here() !== before || path.length > 0 && question === undefined && await until(ENTER, () => here() !== before)) {
        await sleep(2000);
        return { talked: true, out: true, heard };
      }

      if (question !== undefined) {
        const replies = await repliesOf(question);
        const state = `${npc.id}|${question.payload?.messageId ?? question.payload?.questionId ?? ""}|${replies.map((reply) => reply.id).join(",")}`;

        if (!seen.has(state)) {
          seen.add(state);
          heard.push(`PNJ ${npc.id} : ${replies.map((reply) => `« ${reply.text} »`).join(", ") || "aucune réponse"}`);
          const ordered = [...replies].sort((a, b) => Number(EXIT.test(b.text)) - Number(EXIT.test(a.text))
            || Number(GO_ON.test(b.text)) - Number(GO_ON.test(a.text))
            || Number(LEAVE.test(a.text)) - Number(LEAVE.test(b.text)));

          for (const reply of ordered) {
            pending.push([...path, reply.id]);
            choices += 1;
          }
        }

        await closeDialog();
      }

      if (choices > 1000) {
        throw new Error(`plus de 1000 réponses possibles avec le PNJ ${npc.id} : exploration interrompue`);
      }
    }
  }

  return { talked: npcs.length > 0, out: false, heard };
}

async function outside(dungeon) {
  if (here() === dungeon.exit || here() === dungeon.entrance) {
    return true;
  }

  return !dungeon.rooms.includes(here()) && (await mapInfo(here()))?.inWorldGraph === true;
}

// Parle aux PNJ de la carte, du plus proche au plus loin, jusqu'à entrer.
async function enter(dungeon) {
  const eaten = dungeon.keys.find((key) => teleports(key.id));

  if (eaten !== undefined) {
    return await eat(dungeon, eaten.id);
  }

  const map = currentMap();
  const npcs = (map?.actors ?? [])
    .filter((actor) => actor.npc === true)
    .sort((a, b) => distance(map.cellId, a.cellId) - distance(map.cellId, b.cellId));

  if (npcs.length === 0) {
    return "aucun PNJ sur la carte d'entrée";
  }

  const inside = () => dungeon.rooms.includes(here()) && currentMap()?.cellId !== undefined;
  let givenWithoutEntry = false;

  // Une réponse au hasard qui n'était pas la bonne : on reparle au PNJ et on
  // essaie une autre réponse.
  for (let attempt = 0; attempt < GUESSES; attempt += 1) {
    guessed = [];

    for (const npc of npcs) {
      const given = await talk(npc, map.mapId);

      if (given || guessed.length > 0 && await until(3, inside)) {
        if (!await until(ENTER, inside)) {
          givenWithoutEntry ||= given;
          botWarn(`progression : PNJ ${npc.id}, clef donnée mais pas d'entrée : je rouvre le dialogue`);
          await closeDialog();
          continue;
        }

        rememberGood(guessed);

        // Le temps que la salle montre ses groupes.
        await sleep(2000);

        return undefined;
      }

      if (here() !== map.mapId) {
        return "une réponse au PNJ m'a emmené ailleurs";
      }
    }

    if (guessed.length === 0 && !givenWithoutEntry) {
      break;
    }
  }

  if (givenWithoutEntry) {
    throw new Error(`la clef de ${dungeon.name} a été donnée, mais je ne suis pas entré après ${GUESSES} essais`);
  }

  return "aucun PNJ ne propose d'utiliser la clef";
}

// Une conversation. Vrai quand la clef ou le trousseau a été donné, faux
// quand le PNJ ne le propose pas et que la conversation a été quittée.
async function talk(npc, mapId) {
  let question = await ask(() => send("NpcGenericActionRequest", {
    npcActionId: TALK, npcId: Number(npc.id), npcMapId: mapId,
  }));
  let given = false;
  let resuming = false;

  if (question === undefined) {
    return false;
  }

  for (let i = 0; i < QUESTIONS; i += 1) {
    const replies = await repliesOf(question);
    const pick = (pattern) => replies.find((reply) => pattern.test(reply.text));
    const key = given ? undefined : (values.trousseau ? pick(KEYRING) : undefined) ?? pick(KEY);
    const resume = given ? undefined : pick(resuming ? BACK : RESUME);
    let next = given ? pick(YES) ?? pick(GO_ON) ?? pick(ENTER_REPLY) : resume ?? (resuming ? undefined : key ?? pick(GO_ON) ?? alone(replies));

    // Après avoir donné la clef, ne jamais choisir « Ne pas utiliser de
    // clef » : cette réponse annulait précisément l'entrée du donjon.
    if (next === undefined) {
      botWarn(`progression : entrée par PNJ ${npc.id}, réponses proposées : ${replies.map((reply) => `« ${reply.text} »`).join(", ") || "aucune"}`);
      next = guess(replies.filter((reply) => !REFUSE_ENTRY.test(reply.text)), given);
    }

    if (next === undefined) {
      const leave = given ? undefined : pick(LEAVE);

      if (leave === undefined && !given && await close()) {
        botWarn(`progression : conversation inconnue avec le PNJ ${npc.id}, fermée : ${replies.map((reply) => `« ${reply.text} »`).join(", ") || "aucune réponse"}`);

        return false;
      }

      if (leave === undefined) {
        throw new Error(`conversation inconnue avec le PNJ ${npc.id}, laissée ouverte : ${replies.map((reply) => `« ${reply.text} »`).join(", ") || "aucune réponse"}`);
      }

      await sleep(800);
      await send("NpcDialogReplyRequest", { replyId: leave.id });
      await sleep(800);

      return false;
    }

    botInfo(`progression : réponse au PNJ : ${next.text}`);
    await sleep(900);

    if (next === resume) {
      given = resuming;
      resuming = true;
    } else if (key !== undefined) {
      given = true;
    }

    question = await ask(() => send("NpcDialogReplyRequest", { replyId: next.id }));

    // Plus de question : la clef a été prise, ou la conversation est finie.
    if (question === undefined) {
      return given;
    }
  }

  throw new Error(`la conversation avec le PNJ ${npc.id} ne finit pas`);
}

function teleports(item) {
  return list(record("items", item)?.possible_effects).some((effect) => Number(effect.actionId) === TELEPORT);
}

// Entre en mangeant la clef, là où est le personnage.
async function eat(dungeon, item) {
  const name = text(record("items", item)?.name_id ?? 0) ?? `objet ${item}`;
  const stack = (items() ?? []).find((one) => Number(one.itemId) === item);

  if (stack === undefined) {
    return `${name} n'est pas dans les sacs`;
  }

  const before = itemCount(item) ?? 0;

  botInfo(`progression : je mange ${name} pour entrer dans ${dungeon.name}`);
  await send("ObjectUseRequest", { objectUid: stack.uid });

  if (!await until(ENTER, () => dungeon.rooms.includes(here()) && currentMap()?.cellId !== undefined)) {
    const used = (itemCount(item) ?? 0) < before;

    botWarn(`progression : ${name} ${used ? "mangée" : "pas mangée"}, mais je ne suis pas entré dans ${dungeon.name}`);

    return used ? `${name} mangée sans entrer` : `${name} refusée par le jeu`;
  }

  // Le temps que la salle montre ses groupes.
  await sleep(2000);

  return undefined;
}

function bossName(id) {
  return text(record("monsters", id)?.name_id ?? 0) ?? `boss ${id}`;
}

// Le boss à affronter : celui qui donne un objet cherché, sinon celui qui a été
// le moins battu. Prépare le combat (élément), puis le choisit auprès d'un des
// PNJ de la salle. Rend son id, undefined si aucun PNJ ne le propose.
async function chooseBoss(dungeon, room, want, prepare) {
  const map = currentMap();
  const npcs = (map?.actors ?? [])
    .filter((actor) => actor.npc === true)
    .sort((a, b) => distance(map.cellId, a.cellId) - distance(map.cellId, b.cellId));

  if (npcs.length === 0) {
    return undefined;
  }

  const beaten = load("bosses")?.[dungeon.id] ?? {};
  const drops = (boss) => want.filter((item) => list(record("items", item)?.drop_monster_ids).map(Number).includes(boss)).length;
  const order = [...dungeon.bosses].sort((a, b) => drops(b) - drops(a)
    || Number(beaten[a] ?? 0) - Number(beaten[b] ?? 0)
    || dungeon.bosses.indexOf(a) - dungeon.bosses.indexOf(b));

  await prepare(room, [order[0]]);

  for (const npc of npcs) {
    const question = await ask(() => send("NpcGenericActionRequest", {
      npcActionId: TALK, npcId: Number(npc.id), npcMapId: map.mapId,
    }));

    if (question === undefined) {
      continue;
    }

    const replies = await repliesOf(question);
    const offered = new Map(replies
      .map((reply) => [reply, ATTACK.exec(reply.text)?.[1]])
      .filter(([, name]) => name !== undefined)
      .map(([reply, name]) => [name, reply]));
    // Le PNJ dit « Gelée Royale Bleue », le monstre s'appelle « Gelée Royale Bleuet ».
    const replyFor = (one) => [...offered].find(([name]) => sameName(name, bossName(one)))?.[1];
    const boss = order.find((one) => replyFor(one) !== undefined);
    const all = replies.find((reply) => ATTACK_ALL.test(reply.text));

    if (boss === undefined && all !== undefined) {
      botInfo(`progression : réponse au PNJ : ${all.text} (seul combat proposé)`);
      await sleep(900);
      await send("NpcDialogReplyRequest", { replyId: all.id });

      return order[0];
    }

    const guessedReply = boss === undefined ? guess(replies) : undefined;

    if (guessedReply !== undefined) {
      await sleep(900);
      await send("NpcDialogReplyRequest", { replyId: guessedReply.id });

      return order[0];
    }

    if (boss === undefined) {
      if (!await close()) {
        throw new Error(`conversation inconnue avec le PNJ ${npc.id} dans ${dungeon.name}, laissée ouverte : ${replies.map((reply) => `« ${reply.text} »`).join(", ") || "aucune réponse"}`);
      }

      continue;
    }

    const reply = replyFor(boss);

    botInfo(`progression : réponse au PNJ : ${reply.text}${drops(boss) > 0 ? " (il donne ce que je cherche)" : ""}`);
    await sleep(900);
    await send("NpcDialogReplyRequest", { replyId: reply.id });

    return boss;
  }

  return undefined;
}

function sameName(a, b) {
  const x = a.toLowerCase();
  const y = b.toLowerCase();

  return x === y || x.startsWith(y) || y.startsWith(x);
}

function countBoss(dungeon, monsters) {
  const all = load("bosses") ?? {};
  const mine = { ...(all[dungeon.id] ?? {}) };

  for (const boss of dungeon.bosses.filter((one) => monsters.includes(one))) {
    mine[boss] = Number(mine[boss] ?? 0) + 1;
  }

  store("bosses", { ...all, [dungeon.id]: mine });
}

// Les réponses essayées au hasard, et celles qui ont marché (gardées en
// mémoire) : un id de réponse n'a qu'un texte dans tout le jeu.
const GUESSES = 4;
const tried = new Set();
let guessed = [];

function guess(replies, preferAction = false) {
  const good = new Set(load("goodReplies") ?? []);
  const fair = replies.filter((reply) => !LEAVE.test(reply.text));
  const known = fair.find((reply) => good.has(reply.id));
  const fresh = fair.filter((reply) => !tried.has(reply.id));
  const pool = (fresh.length > 0 ? fresh : fair).sort((a, b) => preferAction ? b.actions - a.actions : 0);
  const reply = known ?? pool[Math.floor(Math.random() * pool.length)];

  if (reply !== undefined) {
    tried.add(reply.id);
    guessed.push(reply.id);
    botInfo(`progression : réponse ${known === undefined ? "au hasard" : "qui a déjà marché"} au PNJ : ${reply.text}`);
  }

  return reply;
}

function rememberGood(ids) {
  if (ids.length > 0) {
    store("goodReplies", [...new Set([...(load("goodReplies") ?? []), ...ids])].slice(-200));
  }
}

function alone(replies) {
  const [only] = replies;

  return replies.length === 1 && only.actions === 0 && !NOT_ALONE.test(only.text) && !LEAVE.test(only.text)
    ? only
    : undefined;
}

// Ferme une conversation restée ouverte, sans erreur s'il n'y en a pas.
export async function closeDialog() {
  try {
    await close();
  } catch {
    // Rien à fermer.
  }
}

// Ferme la conversation, et dit si le jeu l'a confirmé.
async function close() {
  const closed = wait("DialogLeaveEvent", { timeout: ANSWER });

  closed.catch(() => {});
  await sleep(800);
  await send("DialogLeaveRequest", {});

  if (!await closed.then(() => true, () => false)) {
    return false;
  }

  await sleep(800);

  return true;
}

async function ask(act) {
  const question = wait("NpcDialogQuestionEvent", { timeout: ANSWER });

  question.catch(() => {});
  await act();

  return question.catch(() => undefined);
}

// Les réponses proposées, avec leur texte. Un id de réponse n'a qu'un texte
// dans tout le jeu.
async function repliesOf(question) {
  const replies = [];

  for (const { replyId, actions } of question.payload?.visibleReplies ?? []) {
    const { rows } = await query(
      `SELECT t.text FROM npcs n, json_each(n.dialog_replies) j
         JOIN text_fr t ON t.id = json_extract(j.value, '$.values[1]')
        WHERE json_extract(j.value, '$.values[0]') = ? LIMIT 1`,
      [replyId],
    );

    replies.push({ id: replyId, actions: actions?.length ?? 0, text: String(rows[0]?.[0] ?? `réponse ${replyId}`).trim() });
  }

  return replies;
}

// Les monstres du premier groupe de la salle.
function groupHere() {
  const group = (currentMap()?.actors ?? []).find((actor) => actor.monsters !== undefined);

  return (group?.monsters ?? []).map((monster) => Number(monster.id));
}

function groupsHere() {
  return (currentMap()?.actors ?? []).some((actor) => actor.monsters !== undefined);
}

function here() {
  return Number(currentMap()?.mapId ?? 0);
}

async function until(seconds, test) {
  for (let i = 0; i < seconds * 2; i += 1) {
    if (test()) {
      return true;
    }

    await sleep(500);
  }

  return test();
}

// Une colonne JSON arrive déjà lue, ou en texte selon la requête.
function list(value) {
  return typeof value === "string" ? JSON.parse(value) : value ?? [];
}
