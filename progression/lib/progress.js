// Le journal de la progression, pour la fenêtre du Mac : l'XP et les niveaux
// du personnage et de ses métiers, ce qui a été récolté et fabriqué, par heure.
// Même forme que le journal des kamas : la mémoire du bot n'en garde que le
// plus récent, la tâche du Mac le range dans des fichiers. La clé n'est pas
// sous « progression/ », pour ne pas être dans chaque copie de sauvegarde.

import { currentMap, memory } from "asterobot:bot";
import { character } from "asterobot:character";
import { record, text } from "asterobot:gamedata";
import { on } from "asterobot:protocol";

const KEY = "progression-progres";
const HOUR = 3600 * 1000;

// Ce qui reste en mémoire : un jour, et pas plus de tant de lignes.
const KEPT = 24 * HOUR;
const MOST = 400;

let opened;
let book;
let xpSeen;
let levelSeen;
const jobsSeen = new Map();

export function followProgress() {
  on("CharacterCharacteristicsEvent", (traffic) => quietly(() => {
    const now = Number(traffic.payload?.stats?.experience);
    const level = Number(character().level ?? 0);

    if (Number.isFinite(now)) {
      if (xpSeen !== undefined && now > xpSeen && ready()) {
        add("xp", "XP du personnage", now - xpSeen);
      }

      xpSeen = now;
    }

    seeLevel(level);
  }));

  on("JobExperiencesUpdateEvent", (traffic) => quietly(() => {
    for (const one of traffic.payload?.experiences ?? []) {
      const job = Number(one.jobId);
      const now = { level: Number(one.jobLevel ?? 0), xp: Number(one.jobXp ?? 0) };
      const before = jobsSeen.get(job);

      jobsSeen.set(job, now);

      if (before === undefined || !ready()) {
        continue;
      }

      if (now.xp > before.xp) {
        add("metier-xp", `XP ${nameOfJob(job)}`, now.xp - before.xp, { job });
      }

      if (now.level > before.level) {
        add("metier-niveau", `${nameOfJob(job)} niveau ${now.level}`, now.level - before.level, { job });
      }
    }
  }));
}

// Le niveau du personnage, vu aussi en dehors des messages d'XP.
export function seeLevel(level) {
  quietly(() => {
    if (!(level > 0)) {
      return;
    }

    if (levelSeen !== undefined && level > levelSeen && ready()) {
      add("niveau", `Niveau ${level}`, level - levelSeen);
    }

    levelSeen = level;
  });
}

export function noteHarvest(job, item, count) {
  quietly(() => {
    if (ready()) {
      add("recolte", itemName(item), count, { job, item, count });
    }
  });
}

export function noteCraft(job, item, count = 1) {
  quietly(() => {
    if (ready()) {
      add("fabrication", itemName(item), count, { job, item, count });
    }
  });
}

// Le journal du personnage en jeu. Faux tant qu'il n'est pas connu.
function ready() {
  const id = currentMap()?.characterId;

  if (id === undefined) {
    return false;
  }

  if (opened !== String(id)) {
    const old = memory.get(`${KEY}/${id}`);

    opened = String(id);
    book = old?.format === 1
      ? { ...old, ops: [...old.ops] }
      : { format: 1, tag: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, next: 0, ops: [] };
  }

  return true;
}

// Les lignes pareilles d'une même heure n'en font qu'une.
function add(kind, label, amount, { job, item, count = 1 } = {}) {
  const date = Date.now();
  const hour = Math.floor(date / HOUR) * HOUR;
  const same = book.ops.findIndex((one) => one.hour === hour && one.kind === kind && one.label === label && one.job === job);

  if (same >= 0) {
    const old = book.ops[same];

    book.ops[same] = { ...old, date, amount: old.amount + amount, count: old.count + count };
  } else {
    const icon = Number(item > 0 ? record("items", item)?.icon_id ?? 0 : 0);

    book.ops.push({
      id: `${book.tag}-${book.next}`, hour, date, kind, label, amount, count,
      ...(job === undefined ? {} : { job }), ...(item === undefined ? {} : { item }), ...(icon > 0 ? { icon } : {}),
    });
    book.next += 1;
  }

  book.ops = book.ops.filter((one) => Date.now() - one.date < KEPT).slice(-MOST);
  memory.set(`${KEY}/${opened}`, { ...book, updated: Date.now() });
}

function nameOfJob(job) {
  return text(record("jobs", job)?.name_id ?? 0) ?? `métier ${job}`;
}

function itemName(item) {
  return (item > 0 ? text(record("items", item)?.name_id ?? 0) : undefined) ?? `objet ${item}`;
}

// Une erreur ici ne doit jamais arrêter le script.
function quietly(act) {
  try {
    return act();
  } catch {
    return undefined;
  }
}
