// Attendre que le personnage soit sur une carte, hors combat. Entre le monde et
// un combat, sa position disparaît un instant avant que le combat soit connu :
// les étapes de base s'arrêtent alors sur une erreur.

import { currentMap } from "asterobot:bot";
import { character } from "asterobot:character";
import { state as fightState } from "asterobot:fight";
import { send, wait } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { died } from "./death.js";

const POSITION_UNKNOWN = "the character's map and cell aren't known yet";

// Attente de la position hors combat, et le temps que la carte montre ses
// groupes, en millisecondes.
const TIMEOUT = 30000;
const STEP = 500;
const SETTLE = 2000;

export function positionUnknown(error) {
  return String(error?.message ?? error).includes(POSITION_UNKNOWN);
}

// Une relance peut retrouver l'interface d'échange ou le dialogue du script précédent.
export async function dismissInterface() {
  if (character().inFight === true || fightState() !== undefined) return;
  const closed = wait((traffic) => ["DialogLeaveEvent", "ExchangeLeaveEvent"].includes(traffic.type), { timeout: 1200 })
    .catch(() => undefined);
  await send("DialogLeaveRequest", {});
  await closed;
}

// Attend la fin du combat en cours, puis la position. Rend vrai si un combat a
// eu lieu pendant l'attente. Une mort est une erreur. Sans position au bout du
// délai, rend la main : l'étape suivante dira ce qui ne va pas.
export async function ready(context) {
  let fought = false;
  let waited = 0;

  while (!context.stopping && waited < TIMEOUT) {
    if (character().inFight === true || fightState() !== undefined) {
      fought = true;
      waited = 0;
    } else if (currentMap()?.cellId !== undefined) {
      break;
    } else {
      waited += STEP;
    }

    await sleep(STEP);
  }

  if (fought || waited > 0) {
    await sleep(SETTLE);
  }

  if (died()) {
    throw new Error("the character died in the fight");
  }

  return fought;
}
