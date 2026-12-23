// Le passage d'Incarnam à Astrub, comme dans la capture du 30/11/2026 : un PNJ,
// « Portail vers Astrub », et deux réponses. Dans l'autre sens, le graphe de
// déplacement connaît le chemin : travel() suffit.

import { botInfo, currentMap } from "asterobot:bot";
import { send, wait } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { FinalError } from "./errors.js";

// La carte du portail, à Incarnam, et la case du PNJ : asterobot ne dit pas
// quel PNJ est quel acteur.
export const PORTAL = 153880835;
const CELL = 430;

// « Hésiter avant de quitter Incarnam. » puis « Confirmer votre décision de
// partir pour Astrub. ». Toute autre conversation arrête le script.
const REPLIES = [36982, 36980];

const TALK = 3;
const ANSWER = 5000;
const ARRIVAL = 20;

// Prend le portail, depuis sa carte. Rend la main une fois à Astrub.
export async function takePortal() {
  const npc = (currentMap()?.actors ?? []).find((actor) => actor.npc === true && actor.cellId === CELL);

  if (npc === undefined) {
    throw new Error("le portail vers Astrub n'est pas à sa place");
  }

  let question = await ask("NpcGenericActionRequest", {
    npcActionId: TALK, npcId: Number(npc.id), npcMapId: currentMap().mapId,
  });

  if (question === undefined) {
    throw new Error("le portail vers Astrub ne répond pas");
  }

  for (const replyId of REPLIES) {
    const offered = (question?.payload?.visibleReplies ?? []).map((reply) => reply.replyId);

    if (!offered.includes(replyId)) {
      throw new FinalError(`le portail vers Astrub propose d'autres réponses : ${offered.join(", ") || "aucune"}`);
    }

    await sleep(1200);

    if (replyId === REPLIES.at(-1)) {
      await send("NpcDialogReplyRequest", { replyId });
    } else {
      question = await ask("NpcDialogReplyRequest", { replyId });
    }
  }

  for (let i = 0; i < ARRIVAL * 2; i += 1) {
    if (Number(currentMap()?.mapId ?? PORTAL) !== PORTAL && currentMap()?.cellId !== undefined) {
      await sleep(2000);
      botInfo("progression : arrivé à Astrub par le portail");

      return;
    }

    await sleep(500);
  }

  throw new FinalError("le portail vers Astrub ne m'a pas emmené");
}

async function ask(type, payload) {
  const question = wait("NpcDialogQuestionEvent", { timeout: ANSWER });

  question.catch(() => {});
  await send(type, payload);

  return question.catch(() => undefined);
}
