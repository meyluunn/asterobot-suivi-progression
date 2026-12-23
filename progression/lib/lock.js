// Ferme les combats aux autres joueurs. L'option est une bascule, et le jeu
// peut la remettre tout seul d'un combat à l'autre (vu le 29/11/2026) : elle
// n'est envoyée que si le jeu n'a pas déjà dit que le combat est fermé.

import { botInfo, botWarn, session } from "asterobot:bot";
import { onFight } from "asterobot:fight";
import { values } from "asterobot:parameters";
import { on, send } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

const CLOSED = "FIGHT_OPTION_SET_CLOSED";

// Messages du jeu : l'équipe n'accepte plus, ou accepte de nouveau, d'autres
// personnages.
const NOW_CLOSED = 95;
const NOW_OPEN = 96;

// Le temps que le jeu dise l'état de l'option, en millisecondes : il l'a dit
// moins de 0,1 s après le début du combat dans la capture.
const TOLD = 1200;

let closed = false;
let fight = 0;
let fighting = false;

export function lockFights() {
  on("ContextCreationEvent", (traffic) => {
    // Avant tout autre message du combat : l'état repart de « ouvert ».
    if (traffic.payload?.context === "FIGHT") {
      closed = false;
    }
  });
  on("FightOptionUpdateEvent", (traffic) => {
    if (traffic.payload?.option === CLOSED) {
      closed = traffic.payload.state === true;
    }
  });
  on("TextInformationEvent", (traffic) => {
    const { messageType, messageId } = traffic.payload ?? {};

    if (messageType === "TEXT_INFORMATION_MESSAGE" && (messageId === NOW_CLOSED || messageId === NOW_OPEN)) {
      closed = messageId === NOW_CLOSED;
    }
  });

  onFight((event) => {
    if (event.type === "started") {
      fight += 1;
      fighting = true;
      void close(fight);
    } else if (event.type === "ended") {
      fighting = false;
    }
  });
}

async function close(id) {
  if (session.shared || !values.fermerCombats) {
    return;
  }

  try {
    await sleep(TOLD);

    if (id === fight && fighting && !closed) {
      await send("FightOptionToggleRequest", { option: CLOSED });
      botInfo("progression : combat fermé aux autres joueurs");
    }
  } catch (error) {
    botWarn(`progression : le combat n'a pas pu être fermé : ${error?.message ?? error}`);
  }
}
