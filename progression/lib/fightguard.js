// Un combat sans issue ne doit pas immobiliser la progression indéfiniment.

import { botWarn } from "asterobot:bot";
import { onFight, state } from "asterobot:fight";
import { send } from "asterobot:protocol";
import { addNotice } from "./view.js";

const MAX_ROUNDS = 100;

export function guardLongFights() {
  let lastRound = 0;
  let pending = false;
  let warned = false;

  function abandon(round) {
    if (round < MAX_ROUNDS || round === lastRound || pending) return;
    lastRound = round;
    pending = true;

    if (!warned) {
      warned = true;
      botWarn(`progression : combat encore en cours au tour ${round}, abandon`);
      addNotice("combatLong", "Combat abandonné", `Toujours en cours après ${MAX_ROUNDS} tours.`);
    }

    // C'est le même message que le bouton « Quitter le combat » du jeu.
    void send("ContextQuitRequest", {}).catch((error) => {
      botWarn(`progression : abandon du combat refusé au tour ${round} : ${error?.message ?? error}`);
    }).finally(() => {
      pending = false;
    });
  }

  onFight((event) => {
    if (event.type === "ended") {
      lastRound = 0;
      warned = false;
    } else if (event.type === "started") {
      lastRound = 0;
      warned = false;
      abandon(state()?.round ?? 0);
    } else if (event.type === "turnStarted") {
      abandon(event.round ?? state()?.round ?? 0);
    }
  });

  // Le script peut être rechargé alors qu'un combat dépasse déjà le seuil.
  abandon(state()?.round ?? 0);
}
