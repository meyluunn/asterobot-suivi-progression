// L'XP des métiers, pour dire ce qu'une fabrication a rapporté. Le jeu ne
// l'envoie quand elle change. Le dernier relevé sert aussi après rechargement.

import { botWarn, currentMap } from "asterobot:bot";
import { jobLevel } from "asterobot:character";
import { record, text } from "asterobot:gamedata";
import { on } from "asterobot:protocol";

import { load, store } from "./store.js";
import { addHistory } from "./view.js";

const jobs = new Map();

export function followJobs() {
  on("JobExperiencesUpdateEvent", (traffic) => {
    try {
      const saved = currentMap()?.characterId === undefined ? undefined : { ...load("jobExperience") };
      let updated = false;

      for (const job of traffic.payload?.experiences ?? []) {
        const id = Number(job.jobId);
        const before = (jobs.get(id) ?? saved?.[id])?.level;
        const state = {
          level: Number(job.jobLevel ?? 0), xp: Number(job.jobXp ?? 0), next: Number(job.jobXpNextLevelFloor ?? 0),
        };

        if (before !== undefined && state.level > before) {
          addHistory("metier", `${nameOfJob(id)} niveau ${state.level}`);
        }

        jobs.set(id, state);
        if (saved !== undefined && (saved[id]?.xp !== state.xp || saved[id]?.level !== state.level || saved[id]?.next !== state.next)) {
          saved[id] = state;
          updated = true;
        }
      }
      if (updated) store("jobExperience", saved);
    } catch (error) {
      botWarn(`progression : XP des métiers non lue : ${error?.message ?? error}`);
    }
  });
}

export function nameOfJob(job) {
  return text(record("jobs", job)?.name_id ?? 0) ?? `métier ${job}`;
}

// L'état d'un métier, à comparer plus tard.
export function jobState(job) {
  const level = jobLevel(job) ?? 0;
  const live = jobs.get(job);
  if (live !== undefined && (live.level === level || level === 0)) return live;
  const saved = currentMap()?.characterId === undefined ? undefined : load("jobExperience")?.[job];
  return saved?.level === level ? saved : { level };
}

// Ce qui a changé depuis cet état.
export function jobGain(job, before) {
  const now = jobState(job);
  const gained = now.xp !== undefined && before.xp !== undefined ? now.xp - before.xp : undefined;
  const level = now.level > before.level
    ? `niveau ${before.level} -> ${now.level}`
    : `niveau ${now.level}`;
  const total = now.xp !== undefined && now.next > now.xp ? ` (${now.xp}/${now.next} XP)` : "";

  return `${gained === undefined ? "" : `+${gained} XP `}${nameOfJob(job)}, ${level}${total}`;
}
