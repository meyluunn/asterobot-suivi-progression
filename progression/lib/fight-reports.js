// Un bilan par combat, à partir de la composition observée et des récompenses du personnage.
import { botWarn, currentMap, memory } from "asterobot:bot";
import { record, text } from "asterobot:gamedata";
import { on } from "asterobot:protocol";
import { sleep } from "asterobot:timers";
import { zoneHere } from "./kills.js";

const KEY = "progression-combats";
const MAX_REPORTS = 72;
const HOUR = 60 * 60 * 1000;
let sequence = 0;
const session = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
let lastWarning = -Infinity;

const MATCH_MS = 2500;

export function followFightReports() {
  let summary;
  let received;

  // Le résultat réseau et la fin suivie par l’IA peuvent arriver dans les deux ordres.
  const combine = () => {
    if (summary === undefined || received === undefined) return;
    if (Math.abs(summary.date - received.date) > MATCH_MS
      || amount(summary.durationMs) !== amount(received.payload.duration)
      || (summary.characterId !== undefined && received.characterId !== undefined
        && String(summary.characterId) !== String(received.characterId))) return;

    const report = received;
    const battle = summary;
    summary = undefined;
    received = undefined;
    saveResult(report, battle);
  };

  on("FightEndEvent", ({ payload }) => {
    if (payload === undefined || !Array.isArray(payload.results)) return;
    const report = { payload, date: Date.now(), characterId: currentMap()?.characterId };
    received = report;
    combine();

    if (received === report) {
      // Si l’IA ne donne aucun résumé, les gains du résultat restent utilisables.
      void sleep(MATCH_MS).then(() => {
        if (received !== report) return;
        received = undefined;
        saveResult(report);
      }).catch(() => {});
    }
  });

  return (fight) => {
    if (fight.durationMs === undefined) return; // Connexion coupée avant la fin.
    summary = { ...fight, date: Date.now() };
    combine();
  };
}

function saveResult({ payload, date, characterId }, fight) {
  try {
    characterId = fight?.characterId ?? characterId;
    if (characterId === undefined) return;

    const mine = payload.results
      .find((entry) => String(entry.fighterListEntry?.fighterId) === String(characterId));
    if (mine === undefined) return;

    const zone = fight?.zone ?? zoneHere();
    const xp = mine.fighterListEntry?.playerListEntry?.additional
      ?.find((entry) => entry.experienceData !== undefined)?.experienceData;
    // Seules des données JSON sur le bilan franchissent la limite de la mémoire.
    // Les champs inconnus (durée, tours, gains ou icônes) restent absents.
    const report = JSON.parse(JSON.stringify({
      id: `${session}-${sequence++}`,
      date,
      hour: Math.floor(date / HOUR) * HOUR,
      zone: zone === undefined ? undefined : nameOf("sub_areas", zone),
      outcome: outcome(mine.outcome),
      durationMs: amount(payload.duration),
      rounds: amount(fight?.rounds),
      monsters: groupMonsters(fight?.monsters ?? []),
      items: mine.rewards == null ? undefined : groupLoot(mine.rewards.loots ?? []),
      kamas: mine.rewards == null ? undefined : amount(mine.rewards.kamas ?? 0),
      xp: xp == null ? undefined : amount(xp.experienceFightDelta ?? 0),
    }));

    const key = `${KEY}/${characterId}`;
    const old = memory.get(key)?.ops;
    const ops = [report, ...(Array.isArray(old) ? old : [])].slice(0, MAX_REPORTS);
    // Au plus 3 octets UTF-8 par unité UTF-16. La mémoire limite chaque valeur à 64 Kio.
    while (ops.length > 1 && JSON.stringify(ops).length > 18000) ops.pop();
    memory.set(key, { ops });
  } catch (error) {
    if (Date.now() - lastWarning < 60000) return;
    lastWarning = Date.now();
    botWarn(`progression : bilan de combat non enregistré : ${error?.message ?? error}`);
  }
}

function amount(value) {
  if (value === undefined || value === null) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function nameOf(table, id) {
  return text(record(table, Number(id))?.name_id ?? 0);
}

function groupMonsters(ids) {
  const counts = new Map();
  for (const id of ids) {
    if (!(id > 0)) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].map(([id, count]) => ({ id, count, name: nameOf("monsters", id) ?? `Monstre ${id}` }));
}

function groupLoot(loots) {
  const counts = new Map();
  for (const loot of loots) {
    for (const item of loot.objects ?? []) {
      const id = amount(item.id);
      const quantity = amount(item.quantity);
      if (!id || !quantity) continue;
      counts.set(id, (counts.get(id) ?? 0) + quantity);
    }
  }
  return [...counts].map(([id, count]) => ({
    id, count, name: nameOf("items", id) ?? `Objet ${id}`, icon: amount(record("items", id)?.icon_id),
  }));
}

function outcome(value) {
  switch (value) {
    case "RESULT_VICTORY": case 2: return "win";
    case "RESULT_LOST": case 0: return "loss";
    case "RESULT_DRAW": case 1: return "draw";
    default: return "other";
  }
}
