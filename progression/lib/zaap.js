// Les zaaps, pris depuis n'importe où comme en les choisissant sur la carte du
// monde (captures du 30/11/2026, dehors et dans un bâtiment) : une seule
// demande, sans ouvrir de dialogue, pour un zaap connu du personnage.

import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { character } from "asterobot:character";
import { query, record, text } from "asterobot:gamedata";
import { useElement } from "asterobot:movement";
import { off, on, send } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { openMaps } from "./islands.js";
import { because } from "./ledger.js";
import { dismissInterface, ready } from "./ready.js";
import { load, store } from "./store.js";
import { INCARNAM } from "./zones.js";
import { addNotice } from "./view.js";
import { leaveBlockedMap } from "./escape.js";

// Distance au plus entre le zaap et le but, en cartes.
const LEGS = 30;

// Le jeu refuse quand le personnage est occupé : essais, et attentes en
// millisecondes.
const TRIES = 3;
const STILL = 2500;
const ARRIVAL = 8000;
const STEP = 500;

// Changements de carte avant d'abandonner un zaap refusé, et l'erreur « occupé ».
const MOVES = 2;
const BUSY = 474;

// Le prix quand la position du personnage n'est pas connue.
const UNKNOWN_COST = 1000;

let known;

// Le manque de kamas n'est dit qu'une fois.
let poorTold = false;

// Le jeu donne la liste des zaaps connus à la connexion.
export function followZaaps() {
  on("ZaapKnownListEvent", (traffic) => {
    known = (traffic.payload?.destinations ?? []).map(Number);
  });
}

// Garde la liste, que le jeu ne renvoie pas à un script relancé sans
// reconnexion.
export function keepZaaps() {
  if (known !== undefined) {
    store("zaaps", known);
  }
}

function zaaps() {
  keepZaaps();

  // Aller à Incarnam par zaap n'a pas été vu.
  return openMaps((known ?? load("zaaps") ?? []).map(Number).filter((map) => areaOf(map) !== INCARNAM));
}

// Le zaap connu d'où le moins de cartes mènent à l'un des buts, sans condition
// en route. undefined sans zaap utile.
export async function zaapNear(wanted, except) {
  return (await zaapTo(wanted, except))?.zaap;
}

// Le même, avec le nombre de cartes qui restent ensuite à pied.
export async function zaapTo(wanted, except) {
  const maps = openMaps(wanted);
  const usable = zaaps().filter((map) => !except.has(map) && map !== Number(currentMap()?.mapId ?? 0));

  if (maps.length === 0 || usable.length === 0) {
    return undefined;
  }

  const { rows } = await query(
    `WITH RECURSIVE back(uid, d) AS (
       SELECT uid, 0 FROM world_vertices WHERE map_id IN (SELECT value FROM json_each(?))
       UNION
       SELECT t.from_uid, back.d + 1 FROM back JOIN world_transitions t ON t.to_uid = back.uid
        WHERE t.criterion = '' AND back.d < ?)
     SELECT v.map_id, MIN(back.d) AS legs FROM back JOIN world_vertices v ON v.uid = back.uid
      WHERE v.map_id IN (SELECT value FROM json_each(?))
      GROUP BY v.map_id ORDER BY legs LIMIT 1`,
    [JSON.stringify(maps), LEGS, JSON.stringify(usable)],
  );

  return rows.length === 0 ? undefined : { zaap: Number(rows[0][0]), legs: Number(rows[0][1]) };
}

// De quoi payer ce zaap, et à peu près autant pour en revenir.
export function canPayTrip(zaap, quiet = false) {
  const kamas = character().kamas ?? 0;
  const price = 2 * cost(Number(currentMap()?.mapId ?? 0), zaap);

  if (quiet) {
    return kamas >= price;
  }

  if (kamas < price && !poorTold) {
    poorTold = true;
    botWarn(`progression : pas assez de kamas pour un zaap et son retour (${kamas}, il en faut environ ${price}) : je continue sans zaap en attendant`);
  } else if (kamas >= price) {
    poorTold = false;
  }

  return kamas >= price;
}

// Prend un zaap et dit si le personnage y est. Jamais depuis Incarnam, ni depuis
// un donjon sauf avec fromDungeon, ce qui n'a pas été vu en jeu. Certaines
// cartes empêchent d'en prendre un : moveAway(essai) change alors de carte
// (une voisine, puis la carte d'un zaap) avant de réessayer.
export async function takeZaap(zaap, context, { fromDungeon = false, moveAway } = {}) {
  await ready(context);

  if (!await leaveBlockedMap(context)) {
    addNotice("zaap", `Zaap vers ${zoneOf(zaap)}`, "impossible de quitter la carte souterraine avant la téléportation");
    return false;
  }

  const kamas = character().kamas;
  const price = cost(Number(currentMap()?.mapId ?? 0), zaap);

  if (context.stopping || inIncarnamOrDungeon(fromDungeon)) {
    return false;
  }

  if (kamas === undefined || kamas < price) {
    botWarn(`progression : pas assez de kamas pour un zaap (${kamas ?? "?"}, il en faut environ ${price})`);
    addNotice("zaap", `Zaap vers ${zoneOf(zaap)}`, `pas assez de kamas (${kamas ?? "?"}, il en faut environ ${price})`);

    return false;
  }

  const refusals = [];

  for (let move = 0; move <= MOVES && !context.stopping; move += 1) {
    if (move > 0) {
      if (moveAway === undefined || !await moveAway(move) || inIncarnamOrDungeon(fromDungeon)) {
        break;
      }

      await ready(context);
    }

    const from = Number(currentMap()?.mapId ?? 0);
    let why;

    for (let i = 0; i < TRIES && !context.stopping; i += 1) {
      // Debout et immobile.
      await sleep(STILL);

      if (character().inFight === true) {
        await ready(context);
        continue;
      }

      botInfo(`progression : je prends le zaap ${zaap} depuis ${from}, pour environ ${cost(from, zaap)} kamas`);

      const answer = {};

      if (await because("zaap", `Zaap vers ${zoneOf(zaap)}`, () => teleport(zaap, answer))) {
        if (move > 0) {
          botInfo(`progression : zaap ${zaap} pris depuis ${from} après un refus depuis ${refusals.map((one) => one.from).join(", ")}`);
        }

        return true;
      }

      if (answer.error !== undefined) {
        why = `${await infoText(answer.error.id, answer.error.parameters)} (erreur ${answer.error.id})`;
      }

      // Le jeu peut conserver un échange ou dialogue après une erreur.
      if (answer.busy === true) {
        await dismissInterface();
        await ready(context);
      }

      // Occupé : un autre essai sur la même carte suffit souvent.
      if (answer.busy !== true && answer.error !== undefined) {
        break;
      }
    }

    refusals.push({ from, why: why ?? "aucune réponse du jeu" });
    botWarn(`progression : le zaap ${zaap} n'a pas pu être pris depuis ${from} (${zoneOf(from)}) : ${why ?? "aucune réponse du jeu"}`);
  }

  if (refusals.length > 0) {
    addNotice("zaap", `Zaap vers ${zoneOf(zaap)}`, `n'a pas pu être pris (${refusals.map((one) => `depuis ${zoneOf(one.from)} ${one.from} : ${one.why}`).join(" ; ")})`);
  }

  return false;
}

// Un zaap peut-il être demandé d'ici : ni Incarnam, ni un donjon.
export function zaapAllowedHere() {
  return !inIncarnamOrDungeon(false);
}

function inIncarnamOrDungeon(fromDungeon) {
  const zone = record("sub_areas", record("maps_information", Number(currentMap()?.mapId ?? 0))?.sub_area_id ?? -1);

  return Number(zone?.area_id ?? -1) === INCARNAM || !fromDungeon && Number(zone?.dungeon_id ?? -1) !== -1;
}

// Les cartes voisines, à pied et sans condition.
export async function neighbours() {
  const { rows } = await query(
    `SELECT DISTINCT b.map_id FROM world_vertices a
       JOIN world_transitions t ON t.from_uid = a.uid AND t.criterion = ''
       JOIN world_vertices b ON b.uid = t.to_uid
      WHERE a.map_id = ? AND b.map_id <> a.map_id`,
    [Number(currentMap()?.mapId ?? 0)],
  );

  return rows.map((row) => Number(row[0]));
}

// Les zaaps connus du même côté de la mer, sans celui-ci.
export function zaapMaps(except) {
  return zaaps().filter((map) => map !== except);
}

// Après l'échec de la sortie normale, essayer les téléportations autorisées par le jeu.
const escapeRetries = new Map();

export async function escapeByZaap(preferred, context) {
  const map = currentMap();
  const from = Number(map?.mapId ?? 0);
  if (!from || map?.characterId === undefined || context.stopping || character().inFight === true) return false;
  if ((escapeRetries.get(from) ?? 0) > Date.now()) return false;
  const destinations = zaaps().filter((id) => id !== from && cost(from, id) <= (character().kamas ?? 0));
  const destination = destinations.includes(preferred) ? preferred
    : destinations.sort((a, b) => cost(from, a) - cost(from, b))[0];
  if (destination === undefined) return false;

  escapeRetries.set(from, Date.now() + 120000);
  const tryZaap = (source) => because("zaap", `Sortie vers ${zoneOf(destination)}`, () => teleport(destination, {}, source));
  try {
    botInfo(`progression : sortie bloquée sur ${from}, je tente un zaap`);
    if (await tryZaap("TELEPORTER_WORLD_MAP")) return true;
    if (context.stopping || character().inFight === true || Number(currentMap()?.mapId ?? 0) !== from) return false;

    botInfo("progression : zaap direct refusé, je tente le havre-sac");
    await send("HavenBagEnterRequest", { owner: String(map.characterId) });
    for (let waited = 0; waited < ARRIVAL && !context.stopping; waited += STEP) {
      const current = currentMap();
      if (current?.cellId !== undefined && Number(current.mapId) !== from) {
        escapeRetries.set(Number(current.mapId), Date.now() + 120000);
        const zaap = (current.elements ?? []).find((element) => element.skills?.some((skill) => Number(skill.id) === 114));
        if (zaap !== undefined) {
          await useElement(zaap.id, { skill: 114 });
          if (await tryZaap("TELEPORTER_ZAAP")) return true;
        }
        return await tryZaap("TELEPORTER_WORLD_MAP");
      }
      await sleep(STEP);
    }
    botWarn("progression : entrée dans le havre-sac non confirmée");
  } catch (error) {
    botWarn(`progression : sortie par zaap ou havre-sac : ${error?.message ?? error}`);
  }
  return false;
}

async function teleport(zaap, answer, sourceType = "TELEPORTER_WORLD_MAP") {
  const listening = on("TextInformationEvent", (traffic) => {
    const { messageType, messageId, parameters = [] } = traffic.payload ?? {};

    if (messageType !== "TEXT_INFORMATION_ERROR") {
      return;
    }

    answer.busy = Number(messageId) === BUSY;
    answer.error = { id: Number(messageId), parameters };
  });

  try {
    await send("TeleportRequest", {
      mapId: zaap, sourceType, destinationType: "TELEPORTER_ZAAP",
    });

    for (let waited = 0; waited < ARRIVAL; waited += STEP) {
      if (Number(currentMap()?.mapId ?? 0) === zaap && currentMap()?.cellId !== undefined) {
        await sleep(2000);

        return true;
      }

      if (answer.error !== undefined && waited >= 1500) {
        return false;
      }

      await sleep(STEP);
    }

    return false;
  } finally {
    off(listening);
  }
}

// Le texte d'un message d'erreur du jeu, paramètres remplacés.
async function infoText(id, parameters) {
  try {
    const { rows } = await query("SELECT text_id FROM info_messages WHERE type_id = 1 AND message_id = ?", [id]);
    let said = rows.length === 0 ? undefined : text(Number(rows[0][0]));

    if (said === undefined || said === null) {
      return id === BUSY ? "personnage occupé" : "refusé par le jeu";
    }

    parameters.forEach((value, index) => {
      said = said.replaceAll(`%${index + 1}`, String(value));
    });

    return said;
  } catch {
    return "refusé par le jeu";
  }
}

function zoneOf(map) {
  return text(record("sub_areas", record("maps_information", map)?.sub_area_id ?? -1)?.name_id ?? 0) ?? `la carte ${map}`;
}

// 10 kamas par carte à vol d'oiseau, comme payé deux fois le 30/11/2026.
function cost(from, to) {
  const a = record("maps_information", from);
  const b = record("maps_information", to);

  const maps = Math.floor(Math.hypot(Number(a?.pos_x) - Number(b?.pos_x), Number(a?.pos_y) - Number(b?.pos_y)));

  return Number.isFinite(maps) ? 10 * maps : UNKNOWN_COST;
}

function areaOf(map) {
  return Number(record("sub_areas", record("maps_information", map)?.sub_area_id ?? -1)?.area_id ?? -1);
}
