// Rejoindre la surface avant toute autre destination. Le jeu marque les
// grottes, mines et autres cartes intérieures par world_map = -1 ; les cartes
// de surface ont un world_map positif. Les passages viennent du graphe du jeu.
import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { query, record } from "asterobot:gamedata";
import { changeMap, move, route, useElement } from "asterobot:movement";
import { sleep } from "asterobot:timers";

import { exitByButton, exitByNpc } from "./dungeons.js";
import { ready } from "./ready.js";

const MAX_STEPS = 20;
const MAP_WAIT = 6000;
let lastFailure;

export function blockedExitReason() {
  return lastFailure;
}

function mapId() {
  return Number(currentMap()?.mapId ?? 0);
}

export function isInteriorMap(map = mapId()) {
  return Number(record("maps_information", map)?.world_map ?? 0) < 0;
}

// La récursion s'arrête à la première carte extérieure de chaque branche.
// Elle ne parcourt donc pas les milliers de cartes de surface.
async function surfaceMaps(from) {
  const { rows } = await query(
    `WITH RECURSIVE paths(uid, depth, seen) AS (
       SELECT uid, 0, printf(',%d,', uid) FROM world_vertices WHERE map_id = ?
       UNION ALL
       SELECT t.to_uid, p.depth + 1, p.seen || t.to_uid || ','
       FROM paths p JOIN world_vertices v ON v.uid = p.uid
       JOIN maps_information mi ON mi.id = v.map_id
       JOIN world_transitions t ON t.from_uid = p.uid
       WHERE p.depth < 16 AND mi.world_map < 0 AND t.criterion = ''
         AND instr(p.seen, printf(',%d,', t.to_uid)) = 0
     )
     SELECT v.map_id, MIN(p.depth) AS steps FROM paths p
     JOIN world_vertices v ON v.uid = p.uid
     JOIN maps_information mi ON mi.id = v.map_id
     WHERE mi.world_map > 0
     GROUP BY v.map_id ORDER BY steps, v.map_id LIMIT 12`, [from], { limit: 12 },
  );

  return rows.map(([map]) => Number(map));
}

async function waitForChange(from) {
  for (let waited = 0; waited < MAP_WAIT; waited += 250) {
    if (mapId() !== from && mapId() !== 0) return true;
    await sleep(250);
  }

  return mapId() !== from && mapId() !== 0;
}

// Les éléments de même cellule peuvent se remplacer selon l'état du jeu.
// Une vraie action de porte passe avant « Indiquer une sortie » (skill 339) :
// cette dernière a été proposée dans la grotte d'Albuera sans faire sortir.
function passageCell(leg, from) {
  const reported = Number(leg.cellId ?? leg.cell ?? -1);
  if (reported >= 0) return reported;
  const element = Number(leg.elementId ?? leg.element ?? -1);
  const local = (record("maps", from)?.interactive_elements ?? [])
    .find((one) => Number(one.interactionId) === element);
  return Number(local?.cellId ?? -1);
}

function actionsFor(leg, from) {
  const cell = passageCell(leg, from);
  const expected = Number(leg.elementId ?? leg.element ?? -1);
  const ids = new Set([expected, ...(record("maps", from)?.interactive_elements ?? [])
    .filter((one) => Number(one.cellId) === cell)
    .map((one) => Number(one.interactionId))]);
  const wanted = Number(leg.skillId ?? leg.skill ?? 184);
  const actions = (currentMap()?.elements ?? [])
    .filter((element) => ids.has(Number(element.id)))
    .flatMap((element) => (element.skills ?? [])
      .filter((skill) => Number(skill.id) === wanted || Number(skill.id) === 184 || Number(skill.id) === 339)
      .map((skill) => ({ element: Number(element.id), skill: Number(skill.id) })));

  return actions.sort((a, b) => Number(b.skill !== 339) - Number(a.skill !== 339)
    || Number(b.skill === wanted) - Number(a.skill === wanted)
    || Number(a.element !== expected) - Number(b.element !== expected));
}

async function takeLeg(leg, from, context) {
  const to = Number(leg.toMapId ?? 0);

  if (leg.kind === "element") {
    for (const { element, skill } of actionsFor(leg, from)) {
      if (context.stopping) return false;
      botInfo(`progression : sortie intérieure ${from} -> ${to}, élément ${element}, action ${skill}`);

      try {
        await useElement(element, { skill });
      } catch (error) {
        botWarn(`progression : passage ${element}/${skill} refusé : ${error?.message ?? error}`);
      }

      if (await waitForChange(from)) {
        if (mapId() === to || !isInteriorMap()) return true;
        // Un retour vers une autre salle invalide les actions de cette carte.
        return false;
      }
    }

    const cell = passageCell(leg, from);

    if (cell >= 0 && !context.stopping) {
      botInfo(`progression : j'essaie la cellule de sortie ${cell} sur ${from}`);

      try {
        await move(cell);
      } catch (error) {
        botWarn(`progression : cellule ${cell} refusée : ${error?.message ?? error}`);
      }

      return await waitForChange(from);
    }
  } else if (leg.kind === "cell" || leg.kind === "side") {
    try {
      if (leg.kind === "cell") {
        await move(Number(leg.cellId ?? leg.cell));
      } else {
        await changeMap(leg.side);
      }
    } catch (error) {
      botWarn(`progression : passage de ${from} vers ${to} refusé : ${error?.message ?? error}`);
    }

    return await waitForChange(from);
  }

  return false;
}

// Tant qu'une carte intérieure subsiste, la progression ne choisit pas
// d'hôtel de vente, de zone ou de donjon : elle cherche d'abord la surface.
export async function leaveBlockedMap(context) {
  lastFailure = undefined;
  const visited = new Set();
  let triedDungeonExit = false;

  for (let step = 0; step < MAX_STEPS && !context.stopping; step += 1) {
    await ready(context);
    const from = mapId();

    if (!isInteriorMap(from)) return true;
    if (currentMap()?.cellId === undefined) {
      lastFailure = `la position sur la carte intérieure ${from} n'est pas connue`;
      break;
    }

    if (!triedDungeonExit) {
      const { rows } = await query(
        `SELECT 1 FROM dungeons d WHERE EXISTS
         (SELECT 1 FROM json_each(d.map_ids) j WHERE j.value = ?) LIMIT 1`,
        [from], { limit: 1 },
      );
      triedDungeonExit = true;
      if (rows.length > 0 && await exitByButton()) continue;
    }

    const targets = await surfaceMaps(from);
    const firstLegs = [];
    const seen = new Set();

    for (const target of targets) {
      let legs;

      try {
        legs = await route(target, { risky: false });
      } catch {
        continue;
      }

      const leg = legs?.[0];
      const key = leg === undefined ? "" : `${leg.kind}:${leg.elementId ?? leg.element ?? ""}:${leg.cellId ?? leg.cell ?? ""}:${leg.toMapId}`;

      if (leg !== undefined && !seen.has(key) && !visited.has(key)) {
        seen.add(key);
        firstLegs.push({ leg, key });
      }
    }

    let moved = false;

    for (const { leg, key } of firstLegs) {
      visited.add(key);
      if (await takeLeg(leg, from, context) || mapId() !== from) {
        moved = true;
        break;
      }
    }

    if (!moved && !context.stopping) {
      // Une mine sans sortie dans le graphe peut avoir un PNJ de sortie.
      const npc = await exitByNpc();
      moved = npc.out && mapId() !== from;
    }

    if (!moved) {
      const offered = (currentMap()?.elements ?? [])
        .map((one) => `${one.id}:${one.skills?.map((skill) => skill.id).join("/")}`).join(", ").slice(0, 350);
      lastFailure = `aucun passage de la carte intérieure ${from} vers la surface n'a fonctionné (éléments : ${offered || "aucun"})`;
      break;
    }
  }

  if (lastFailure === undefined && isInteriorMap()) {
    lastFailure = `après ${MAX_STEPS} passages, le personnage est encore sur la carte intérieure ${mapId()}`;
  }

  if (lastFailure !== undefined) botWarn(`progression : ${lastFailure}`);

  return lastFailure === undefined && !isInteriorMap();
}
