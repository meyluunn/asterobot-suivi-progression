// Ce que chaque récolte a donné. Le jeu envoie la fin de l'action (et donc le
// métier), les objets, puis l'XP, presque en même temps (01/12/2026).

import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { record, text } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { on } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { jobGain, jobState, nameOfJob } from "./jobs.js";
import { load, store } from "./store.js";
import { addHistory } from "./view.js";
import { noteHarvest } from "./progress.js";

// Le temps laissé au jeu pour donner l'XP, en millisecondes.
const XP = 1000;

// Bûcheron, Mineur, Alchimiste, Paysan et Pêcheur.
const DONE = { 2: "Coupé", 24: "Miné", 26: "Cueilli", 28: "Fauché", 36: "Pêché" };

let pending;

// À appeler avant followJobs() : l'XP d'avant la récolte doit encore être là.
export function followHarvests() {
  on("InteractiveUsedEvent", safely((payload) => {
    const characterId = currentMap()?.characterId;
    if (characterId === undefined || String(payload.entityId) !== String(characterId)) return;
    const skillId = Number(payload.skillId);
    if (!Number.isSafeInteger(skillId) || skillId <= 0) return;
    const skill = record("skills", skillId);
    const job = Number(skill?.parent_job_id ?? 0);

    if (job > 0 && Number(skill?.gathered_ressource_item ?? 0) > 0) {
      tell();
      pending = { job, before: jobState(job), items: new Map() };
    }
  }));

  on("ObjectHarvestedEvent", safely((payload) => {
    const item = Number(payload.objectGid);
    const quantity = Number(payload.quantity ?? 0);

    if (pending === undefined || !Number.isSafeInteger(item) || item <= 0 || !(quantity > 0)) {
      return;
    }

    if (pending.items.size === 0) {
      void later(pending);
    }

    pending.items.set(item, (pending.items.get(item) ?? 0) + quantity);
  }));
}

// À appeler après followJobs() : l'XP est alors celle d'après la récolte.
export function followHarvestXp() {
  on("JobExperiencesUpdateEvent", safely((payload) => {
    if ((payload.experiences ?? []).some((one) => Number(one.jobId) === pending?.job)) {
      tell(true);
    }
  }));
}

async function later(harvest) {
  await sleep(XP);

  if (pending === harvest) {
    tell();
  }
}

// withXp : le jeu vient de donner l'XP. Sinon, il ne l'a pas dite.
function tell(withXp = false) {
  const harvest = pending;

  pending = undefined;

  if (harvest === undefined || harvest.items.size === 0) {
    return;
  }

  // L'XP d'une récolte de cette ressource, au niveau du métier : pour le mode
  // « Up métier ».
  const after = jobState(harvest.job);

  if (withXp && harvest.items.size === 1 && after.xp > 0 && harvest.before.xp > 0 && after.xp > harvest.before.xp) {
    try {
      const [item] = [...harvest.items.keys()];

      store("harvestXp", { ...(load("harvestXp") ?? {}), [item]: { xp: after.xp - harvest.before.xp, level: after.level } });
    } catch {
      // Le personnage n'est pas encore connu.
    }
  }

  for (const [item, count] of harvest.items) {
    addHistory(`recolte${harvest.job}`, (total) => `${DONE[harvest.job] ?? "Récolté"} ${total} ${nameOf(item)}`, { key: String(item), count });
    noteHarvest(harvest.job, item, count);
  }

  if (values.direRecoltes === false) {
    return;
  }

  const items = [...harvest.items].map(([item, quantity]) => `${quantity} ${nameOf(item)}`).join(", ");

  botInfo(`progression : récolté : ${items}. ${withXp
    ? jobGain(harvest.job, harvest.before)
    : `${nameOfJob(harvest.job)}, niveau ${jobState(harvest.job).level}, XP non donnée par le jeu`}`);
}

function nameOf(item) {
  return text(record("items", item)?.name_id ?? 0) ?? `objet ${item}`;
}

function safely(handle) {
  return (traffic) => {
    try {
      handle(traffic.payload ?? {});
    } catch (error) {
      botWarn(`progression : récolte non suivie : ${error?.message ?? error}`);
    }
  };
}

// L'XP mesurée d'une récolte de cette ressource, undefined si jamais vue.
export function harvestXp(item) {
  try {
    return (load("harvestXp") ?? {})[item]?.xp;
  } catch {
    return undefined;
  }
}
