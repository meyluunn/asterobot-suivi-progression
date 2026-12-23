// L'avancement, écrit dans la console.

import { botInfo } from "asterobot:bot";
import { character } from "asterobot:character";
import { values } from "asterobot:parameters";

import { allDone } from "./dungeons.js";
import { allKills } from "./kills.js";
import { loadZones } from "./zones.js";

// En millisecondes. La première copie attend une heure.
const EVERY = 3600000;

let saved = "";
let savedAt = Date.now();

export async function summary() {
  const zones = await loadZones();
  const kills = allKills();
  const target = values.monstresParZone;
  const level = character().level ?? 0;
  const of = (zone) => Number(kills[zone.id] ?? 0);

  const done = zones.filter((zone) => of(zone) >= target);
  const started = zones.filter((zone) => of(zone) > 0 && of(zone) < target);
  const next = zones.filter((zone) => of(zone) === 0 && zone.tier <= level);

  botInfo(`progression : ${done.length}/${zones.length} zones faites`);
  botInfo(`progression : en cours : ${started.map((zone) => `${zone.name} ${of(zone)}/${target}`).join(", ") || "aucune"}`);
  botInfo(`progression : à faire au niveau ${level} : ${next.map((zone) => `${zone.name} (${zone.tier})`).join(", ") || "aucune"}`);
  save(true);
}

// Asterobot oublie l'avancement quand il redémarre : de quoi le remettre dans
// les réglages, une fois par heure au plus et seulement s'il a changé, sauf
// avec now.
export function save(now = false) {
  const kills = JSON.stringify(allKills());
  const done = JSON.stringify(allDone());

  // La tâche de sauvegarde du Mac s'en occupe.
  if (!now && values.sauvegardeAuto === true) {
    return;
  }

  if (!now && (kills + done === saved || Date.now() - savedAt < EVERY)) {
    return;
  }

  saved = kills + done;
  savedAt = Date.now();
  botInfo("progression : copie de secours de l'avancement (numéro de zone ou de donjon, puis nombre). Elle ne sert que si Asterobot redémarre, car il oublie alors l'avancement. Il suffit de la remettre dans les réglages :");
  botInfo(`progression : réglage « Monstres déjà battus » : ${kills}`);

  if (done !== "{}") {
    botInfo(`progression : réglage « Donjons déjà faits » : ${done}`);
  }
}
