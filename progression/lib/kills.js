// Les monstres battus par zone. Le résumé d'un combat ne les donne pas : ils
// sont relevés pendant le combat, sans les invocations, et comptés quand il se
// termine avec le personnage en vie. Un abandon en vie compterait donc aussi,
// mais le script n'abandonne jamais.

import { botInfo, currentMap, memory } from "asterobot:bot";
import { onFight, state } from "asterobot:fight";
import { record, text } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { addHistory } from "./view.js";

let seen = new Map();
let fightZone;
let fightCharacter;
let last = { alive: false, monsters: [] };

function key() {
  const id = currentMap()?.characterId;

  if (id === undefined) {
    throw new Error("le personnage n'est pas encore connu");
  }

  return `progression/kills/${id}`;
}

// Ce que la mémoire du bot et le réglage « Monstres déjà battus » disent, le
// plus grand des deux pour chaque zone.
export function allKills() {
  const all = { ...(memory.get(key()) ?? {}) };

  for (const [zone, count] of Object.entries(values.dejaFait ?? {})) {
    all[zone] = Math.max(Number(all[zone] ?? 0), Number(count));
  }

  return all;
}

export function killsIn(zone) {
  return Number(allKills()[zone] ?? 0);
}

// La zone de la carte où se trouve le personnage, undefined si elle n'est pas
// connue.
export function zoneHere() {
  const map = currentMap();

  return map === undefined ? undefined : record("maps_information", Number(map.mapId))?.sub_area_id;
}

// Suit les combats. fallback() donne la zone en cours, pour un combat repris
// après une reconnexion, dont le début n'a pas été vu.
export function followKills(fallback, reportEnd) {
  onFight((event) => {
    if (event.type === "started") {
      seen = new Map();
      fightZone = zoneHere();
      fightCharacter = currentMap()?.characterId;
    }

    if (event.type !== "ended") {
      look();
      return;
    }

    const zone = fightZone ?? fallback();
    const count = seen.size;

    last = { alive: event.summary.alive, monsters: [...seen.values()], durationMs: Number(event.summary.duration ?? 0) };

    const finished = { characterId: fightCharacter, zone, monsters: last.monsters, rounds: event.summary.rounds,
      durationMs: event.summary.duration };
    seen = new Map();
    fightZone = undefined;
    fightCharacter = undefined;
    reportEnd?.(finished);

    if (event.summary.alive && zone !== undefined && count > 0) {
      add(zone, count);
    }
  });
  // Un combat peut déjà être entamé au moment où le bot reprend.
  look();
}

// Le dernier combat : si le personnage y a survécu, et contre quels monstres.
export function lastFight() {
  return last;
}

function look() {
  const fight = state();
  fightCharacter ??= fight?.characterId;
  for (const fighter of fight?.fighters ?? []) {
    if (!fighter.ally && fighter.kind === "creature" && fighter.summonerId === undefined) {
      seen.set(String(fighter.id), fighter.monsterId);
    }
  }
}

function add(zone, count) {
  const all = allKills();

  all[zone] = Number(all[zone] ?? 0) + count;
  memory.set(key(), all);
  addHistory("combat", (total) => `Combattu ${total} monstre${total > 1 ? "s" : ""} à ${text(record("sub_areas", zone)?.name_id ?? 0) ?? `zone ${zone}`}`, { key: String(zone), count });
  botInfo(`progression : +${count} monstre(s), ${text(record("sub_areas", zone)?.name_id ?? 0) ?? `zone ${zone}`} : ${all[zone]}/${values.monstresParZone}`);
}
