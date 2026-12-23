// Traversées initiales : une zone n'est débloquée que lorsque ce personnage
// arrive réellement sur l'île. Les réponses aux PNJ sont choisies par leur
// texte visible, jamais selon un numéro supposé stable.

import { botInfo, currentMap } from "asterobot:bot";
import { query } from "asterobot:gamedata";
import { send, wait } from "asterobot:protocol";
import { sleep } from "asterobot:timers";
import { travel } from "@asterobot:base";
import { itemCount } from "./bags.js";
import { areaOfMap, verified, verifyHere } from "./islands.js";
import { store } from "./store.js";

const TALK = 3;
const WINGS = [1455, 1456, 1457, 1458];
const WABBIT_POTION = 960;

const PORTS = {
  1: { from: 68420613, to: 99614728, npc: 134,
    replies: [/Aller sur l'île des Wabbits/i, /Payer 500 kamas/i, /Se rendre quand même sur l'île/i] },
  2: { from: 88085773, to: 156893704, npc: 153,
    replies: [/Acheter un ticket/i, /S'approcher du canon/i, /S'équiper du casque et des ailes/i] },
  30: { from: 167381514, to: 153360, npc: 770,
    replies: [/aller simple pour l'île du Minotoror/i, /Donner 300 kamas et monter sur le bateau/i] },
  46: { from: 95420420, to: 153621, npc: 925,
    replies: [/Partir vers l'île d'Otomaï/i] },
  48: { from: 167380484, to: 54175012, npc: 1236,
    replies: [/Se rendre sur l'île de Frigost/i, /Continuer le voyage/i, /Écouter la suite/i,
      /Voguer jusqu'à votre destination/i, /Le remercier pour la traversée/i] },
  61: { from: 68422145, to: 173277701, npc: 3464,
    replies: [/Payer 500 kamas et embarquer/i] },
  78: { from: 193201153, to: 189399809, npc: 0, replies: [] },
  93: { from: 68421124, to: 223347712, npc: 6801,
    replies: [/Payer 100 kamas et embarquer/i] },
};

export function canOpen(area) {
  return PORTS[area] !== undefined;
}

export async function openArea(area, { go, tryIslandZaap, withdrawWings, prepareMoon, preparePandala,
  collectOtomai, fightOtomai, stopped }) {
  if (verified(area)) return true;
  if (areaOfMap(currentMap()?.mapId ?? 0) === area) {
    if (verifyHere()) return true;
  }

  const port = PORTS[area];
  if (port === undefined) return false;
  if (area === 46) return openOtomai(go, collectOtomai, fightOtomai, stopped);
  if (area === 48) return openFrigost(go, stopped);

  if (area === 1 && await tryIslandZaap(area) && await arrived(port.to)) return true;
  // La quête Wabbit est peut-être déjà terminée sur ce personnage. Essayer
  // d'abord la traversée évite de lui redemander les ingrédients.
  if ((area === 1 || area === 78) && await cross(port, go, stopped)) return true;

  if (area === 1 && (itemCount(WABBIT_POTION) ?? 0) < 1) {
    if (!await withdrawWings(WINGS)) return false;
    if (!await doWabbitQuest(go, stopped)) return false;
  }

  if (area === 2 && !await prepareMoon()) return false;
  if (area === 78 && !await preparePandala()) return false;

  return cross(port, go, stopped);
}

export function accessInProgress(map = Number(currentMap()?.mapId ?? 0)) {
  if ([26214400, 26215424, 26216448, 26217472, 153090, 153089, 152577].includes(map)) return 46;
  if ([56623104, 56624128, 56625152, 54175012].includes(map)) return 48;
  return undefined;
}

async function openFrigost(go, stopped) {
  const steps = [
    [167380484, [/Admirer le navire/i, /Se rendre sur l'île de Frigost/i]],
    [56623104, [/Ouvrir grand vos oreilles/i, /Écouter la suite/i, /Continuer le voyage/i]],
    [56624128, [/Écouter la suite/i, /Continuer le voyage/i]],
    [56625152, [/Écouter la suite/i, /Frissonner à la vue/i, /Voguer jusqu'à votre destination/i]],
  ];
  let where = Number(currentMap()?.mapId ?? 0);
  if (!steps.some(([map]) => map === where) && where !== 54175012) {
    if (!await go(steps[0][0])) return false;
  }
  for (const [map, replies] of steps) {
    where = Number(currentMap()?.mapId ?? 0);
    if (where === 54175012) break;
    const index = steps.findIndex(([id]) => id === where);
    if (index > steps.findIndex(([id]) => id === map)) continue;
    if (where !== map || stopped() || !await talk(1236, replies, stopped)) return false;
    if (!await untilMapChanges(map, stopped)) return false;
  }
  if (Number(currentMap()?.mapId ?? 0) !== 54175012) return false;
  if (!await talk(1236, [/Le remercier pour la traversée/i], stopped)) return false;
  store("frigostPortTalked", true);
  return arrived(54175012);
}

async function openOtomai(go, collect, fight, stopped) {
  const boat = [26214400, 26215424, 26216448];
  let here = Number(currentMap()?.mapId ?? 0);
  if (![...boat, 26217472, 153090, 153089, 152577].includes(here)) {
    if (!await go(95420420)) return false;
    await talk(925, [/^Accepter$/i, /Aller sur l'île/i, /Accepter de rapporter les fournitures/i], stopped);
    await talk(925, [/Partir vers l'île$/i], stopped);
    here = Number(currentMap()?.mapId ?? 0);
    if (here === 95420420) {
      if (!await collect("fournitures")) return false;
      if (!await go(95420420) || !await talk(925, [/Donner les fournitures/i], stopped)) return false;
      if (!await talk(925, [/Partir vers l'île$/i], stopped)) return false;
      if (!await untilMapChanges(95420420, stopped)) return false;
    }
  }

  for (const map of boat) {
    if (stopped()) return false;
    here = Number(currentMap()?.mapId ?? 0);
    if (!boat.includes(here)) break;
    if (here !== map) continue;
    if (!await fight()) return false;
    if (!await untilMapChanges(map, stopped)) return false;
  }

  here = Number(currentMap()?.mapId ?? 0);
  if (here === 26217472) {
    if (!await talk(925, [/Continuer le voyage/i], stopped)
      || !await untilMapChanges(26217472, stopped)) return false;
  }
  here = Number(currentMap()?.mapId ?? 0);
  if ([153090, 153089, 152577].includes(here)) {
    if (!await go(153090)) return false;
    await talk(925, [/Continuer la discussion/i, /Accepter la quête/i], stopped);
    await talk(925, [/Partir de l'île des naufragés/i], stopped);
    if (Number(currentMap()?.mapId ?? 0) !== 153621) {
      if (!await collect("naufrages")) return false;
      if (!await go(153090) || !await talk(925,
        [/Continuer la discussion/i, /Donner les objets/i], stopped)) return false;
      if (!await talk(925, [/Partir de l'île des naufragés/i], stopped)) return false;
      if (!await untilMapChanges(153090, stopped)) return false;
    }
  }
  return Number(currentMap()?.mapId ?? 0) === 153621 && arrived(153621);
}

async function untilMapChanges(from, stopped) {
  for (let i = 0; i < 15 && !stopped(); i += 1) {
    if (Number(currentMap()?.mapId ?? 0) !== from) return true;
    await sleep(1000);
  }
  return Number(currentMap()?.mapId ?? 0) !== from;
}

async function doWabbitQuest(go, stopped) {
  if (WINGS.some((item) => (itemCount(item) ?? 0) < 1)) return false;
  if (!await go(185862149) || stopped()) return false;
  botInfo("progression : quête Intrusion chez les wabbits auprès de l'assistante d'Otomaï");
  const replies = [
    /Demander un remède contre la myxomawose/i,
    /Donner les ingrédients/i,
  ];
  // Demander le remède peut fermer le premier dialogue avant la remise des ailes.
  for (let attempt = 0; attempt < 2 && !stopped(); attempt += 1) {
    if (!await talk(119, replies, stopped)) break;
    for (let waited = 0; waited < 1500 && !stopped(); waited += 250) {
      if ((itemCount(WABBIT_POTION) ?? 0) > 0) return true;
      await sleep(250);
    }
  }
  return (itemCount(WABBIT_POTION) ?? 0) > 0;
}

async function cross(port, go, stopped) {
  if (!await go(port.from) || stopped()) return false;
  if (areaOfMap(currentMap()?.mapId ?? 0) === areaOfMap(port.to)) return arrived(port.to);
  botInfo(`progression : traversée depuis la carte ${port.from}`);
  if (port.npc > 0) await talk(port.npc, port.replies, stopped);
  if (areaOfMap(currentMap()?.mapId ?? 0) !== areaOfMap(port.to)) {
    try { await travel(port.to, { risky: false }); } catch { /* Le refus sera signalé par l'absence d'arrivée. */ }
  }
  return arrived(port.to);
}

async function arrived(destination) {
  for (let i = 0; i < 12; i += 1) {
    if (areaOfMap(currentMap()?.mapId ?? 0) === areaOfMap(destination) && verifyHere()) return true;
    await sleep(1000);
  }
  return false;
}

export async function talk(npcId, allowed, stopped, onReply) {
  const map = currentMap();
  for (const actor of (map?.actors ?? []).filter((one) => one.npc === true)) {
    let question = await ask(() => send("NpcGenericActionRequest", {
      npcActionId: TALK, npcId: Number(actor.id), npcMapId: map.mapId,
    }));
    const seen = new Set();
    for (let i = 0; i < 16 && !stopped() && question !== undefined; i += 1) {
      const choices = await replies(question);
      const choice = choices.find((one) => allowed.some((pattern) => pattern.test(one.text)) && !seen.has(one.id));
      if (choice === undefined) break;
      seen.add(choice.id);
      botInfo(`progression : réponse au PNJ ${npcId} : ${choice.text}`);
      await sleep(800);
      question = await ask(() => send("NpcDialogReplyRequest", { replyId: choice.id }));
      onReply?.(choice.text);
      if (Number(currentMap()?.mapId ?? 0) !== Number(map.mapId)) return true;
    }
    await send("DialogLeaveRequest", {}).catch(() => {});
    if (seen.size > 0) return true;
  }
  return false;
}

export async function talkNear(x, y, npcId, allowed, go, stopped) {
  const { rows } = await query(
    `SELECT id FROM maps_information WHERE pos_x = ? AND pos_y = ? ORDER BY world_map DESC, id`,
    [x, y], { limit: 30 },
  );
  const here = Number(currentMap()?.mapId ?? 0);
  if (!stopped() && rows.some(([map]) => Number(map) === here) && await talk(npcId, allowed, stopped)) return true;
  for (const [map] of rows) {
    if (stopped()) return false;
    if (Number(map) !== here && await go(Number(map)) && await talk(npcId, allowed, stopped)) return true;
  }
  return false;
}

async function ask(action) {
  const answer = wait("NpcDialogQuestionEvent", { timeout: 5000 });
  answer.catch(() => {});
  await action();
  return answer.catch(() => undefined);
}

async function replies(question) {
  const result = [];
  for (const { replyId } of question.payload?.visibleReplies ?? []) {
    const { rows } = await query(
      `SELECT t.text FROM npcs n, json_each(n.dialog_replies) j
         JOIN text_fr t ON t.id = json_extract(j.value, '$.values[1]')
        WHERE json_extract(j.value, '$.values[0]') = ? LIMIT 1`, [replyId],
    );
    result.push({ id: replyId, text: String(rows[0]?.[0] ?? "").trim() });
  }
  return result;
}
