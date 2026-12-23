// Attaquer un groupe et récolter, en réessayant quand le serveur refuse un
// déplacement (le personnage finit une récolte, ou le groupe a bougé) et quand
// un combat commence au même moment.

import { botInfo, botWarn } from "asterobot:bot";
import { sleep } from "asterobot:timers";
import { fightMonsters, gather } from "@asterobot:base";

import { isDeath } from "./death.js";
import { positionUnknown, ready } from "./ready.js";

const TRIES = 3;
const PAUSE = 5000;

// Appelé avant chaque combat et chaque récolte (une récolte peut lancer un
// combat contre un protecteur) : après une mort, la vie doit être pleine.
let beforeActing = async () => {};

export function setBeforeActing(run) {
  beforeActing = run;
}

// Comme fightMonsters() de base, pour un seul combat : celui qui commence tout
// seul au même moment compte. Rend { nothingToDo: true } quand les déplacements
// restent refusés. Une mort et toute autre erreur sont relancées.
export async function attack(args, context) {
  await beforeActing();

  for (let i = 0; i < TRIES && !context.stopping; i += 1) {
    try {
      return await fightMonsters(args, context);
    } catch (error) {
      if (isDeath(error)) {
        throw error;
      }

      const message = String(error?.message ?? error);

      if (positionUnknown(error)) {
        if (i + 1 === TRIES) {
          throw error;
        }

        botInfo("progression : position inconnue pour l'instant, j'attends");

        if (await ready(context)) {
          return undefined;
        }

        continue;
      }

      if (!message.startsWith("move:")) {
        throw error;
      }

      botWarn(`progression : ${message}, essai ${i + 1}/${TRIES}`);
      await sleep(PAUSE);
    }
  }

  return { nothingToDo: true };
}

// Comme gather() de base, en reprenant la récolte après un combat qui l'a
// interrompue.
export async function harvest(args, context) {
  await beforeActing();

  for (let i = 0; i < TRIES && !context.stopping; i += 1) {
    try {
      return await gather(args, context);
    } catch (error) {
      if (isDeath(error) || !positionUnknown(error) || i + 1 === TRIES) {
        throw error;
      }

      botInfo("progression : récolte interrompue, j'attends de pouvoir la reprendre");
      await ready(context);
    }
  }

  return undefined;
}
