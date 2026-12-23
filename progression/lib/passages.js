// Les cartes dont le graphe de déplacement ne connaît pas l'entrée, avec ce
// qu'il faut faire pour y entrer (captures des gestes du joueur).

import { botInfo, currentMap } from "asterobot:bot";
import { move } from "asterobot:movement";
import { findPath } from "asterobot:pathfinding";
import { on, off, send } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { ready } from "./ready.js";

// Donjon des Squelettes (02/12/2026, deux passages) : marcher sur la case press
// ouvre l'escalier, qui se referme ensuite, et marcher sur la case step mène à
// l'entrée. away sert à quitter press pour y remarcher. walk est ce que le jeu
// a envoyé de press à step, et run le temps que cela prend, en millisecondes.
const PASSAGES = {
  87032320: {
    from: 82314497, press: 99, away: 129, element: 463826, step: 245,
    walk: [99, 4196, 129, 4229, 8354, 12478, 8409, 8437], run: 1850,
  },
};

const TRIES = 3;
const OPEN = 1;
const ANSWER = 5000;
const ARRIVAL = 6000;
const STEP = 100;

// La carte d'où se prend le passage vers celle-ci, ou elle-même.
export function beforePassage(map) {
  return PASSAGES[map]?.from ?? map;
}

export function hasPassage(map) {
  return PASSAGES[map] !== undefined;
}

// Depuis la carte d'avant, entre sur celle-ci. Dit si le personnage y est.
export async function takePassage(map, context) {
  const { from, press, away, element, step, walk, run } = PASSAGES[map];
  const here = () => Number(currentMap()?.mapId ?? 0);
  let open = false;
  const updates = on("StatedElementUpdatedEvent", (traffic) => {
    const stated = traffic.payload?.statedElement;

    if (Number(stated?.elementId) === element) {
      open = Number(stated.state) === OPEN;
    }
  });

  try {
    for (let i = 0; i < TRIES && !context.stopping; i += 1) {
      await ready(context);

      if (here() !== from) {
        break;
      }

      try {
        // Déjà dessus : il faut y remarcher.
        if (currentMap().cellId === press) {
          await move(away);
        }

        open = false;
        await move(press);

        if (currentMap()?.cellId !== press || !await until(() => open, ANSWER)) {
          continue;
        }

        botInfo("progression : le passage est ouvert, j'entre");

        if (findPath(currentMap().mapId, press, step).end === step) {
          await move(step);
        } else {
          await send("MapMovementRequest", { keyCells: walk, mapId: currentMap().mapId, cautious: false });
          await sleep(run);
          await send("MapMovementConfirmRequest", {});
        }
      } catch {
        // Un combat a pu commencer, ou la carte changer en pleine marche.
      }

      if (await until(() => here() === map && currentMap()?.cellId !== undefined, ARRIVAL)) {
        return true;
      }
    }
  } finally {
    off(updates);
  }

  return here() === map;
}

async function until(test, most) {
  for (let waited = 0; !test(); waited += STEP) {
    if (waited >= most) {
      return false;
    }

    await sleep(STEP);
  }

  return true;
}
