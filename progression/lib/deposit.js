// Déposer les sacs à la banque, pile par pile, comme le deposit() de base, mais
// avec les piles qu'Asterobot n'a pas vues : base les laisserait dans les sacs.

import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { distance } from "asterobot:pathfinding";
import { off, on, send, wait } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { isBound, items } from "./bags.js";
import { addHistory } from "./view.js";

const BAGS = 63;

// Parler à un PNJ, et l'action de la réponse qui ouvre la banque.
const TALK = 3;
const BANK = 196;

const ANSWER = 5000;

// « Objet non-échangeable. »
const REFUSED = 356;

// Dépose tout ce qui n'est pas dans keep. Rend les objets que la banque n'a pas
// pris. Avec look, ouvre la banque même sans rien à déposer, pour la relever.
// Prend aussi les kamas qui y sont (takeKamas) : les ventes y arrivent.
export async function depositAll(keep, context, { look = false, takeKamas = false } = {}) {
  const stacks = (items() ?? []).filter((stack) => stack.position === BAGS && stack.quantity > 0
    && !keep.includes(stack.itemId) && !isBound(stack.uid));

  if (stacks.length === 0 && !look) {
    return [];
  }

  const kamas = await open();

  const refused = [];
  let moved = 0;

  try {
    await sleep(between(1200, 3000));

    for (const stack of stacks) {
      if (context.stopping) {
        break;
      }

      if (await put(stack)) {
        moved += 1;
      } else {
        refused.push(stack.itemId);
      }

      await sleep(between(500, 1500));
    }

    if (takeKamas && kamas > 0 && !context.stopping) {
      await take(kamas);
    }
  } finally {
    const closed = wait("ExchangeLeaveEvent", { timeout: ANSWER });

    closed.catch(() => {});
    await send("DialogLeaveRequest", {});
    await closed.catch(() => {});
  }

  addHistory("banque", "Sacs vidés à la banque", {});
  botInfo(`progression : ${moved} pile(s) déposée(s) à la banque${refused.length > 0 ? `, ${refused.length} refusée(s)` : ""}`);

  return moved > 0 ? refused : [];
}

async function put(stack) {
  let gone;
  const taken = new Promise((resolve) => {
    gone = resolve;
  });
  const subscriptions = [
    on("TextInformationEvent", (traffic) => {
      if (traffic.payload?.messageType === "TEXT_INFORMATION_ERROR" && Number(traffic.payload.messageId) === REFUSED) {
        gone(false);
      }
    }),
    on("ObjectDeletedEvent", (traffic) => {
      if (traffic.payload?.objectUid === stack.uid) {
        gone(true);
      }
    }),
    on("ObjectQuantityEvent", (traffic) => {
      if (traffic.payload?.object?.objectUid === stack.uid) {
        gone(true);
      }
    }),
  ];

  try {
    await send("ExchangeObjectMoveRequest", { objectUid: stack.uid, quantity: stack.quantity });

    return await Promise.race([taken, sleep(ANSWER).then(() => false)]);
  } finally {
    subscriptions.forEach((subscription) => off(subscription));
  }
}

async function open() {
  const map = currentMap();
  const away = (actor) => (map.cellId === undefined ? 0 : distance(map.cellId, actor.cellId));
  const banker = (map?.actors ?? []).filter((actor) => actor.npc === true).sort((a, b) => away(a) - away(b))[0];

  if (banker === undefined) {
    throw new Error("pas de banquier ici");
  }

  await sleep(between(600, 1000));

  const question = wait("NpcDialogQuestionEvent", { timeout: ANSWER });

  question.catch(() => {});
  await send("NpcGenericActionRequest", { npcActionId: TALK, npcId: Number(banker.id), npcMapId: map.mapId });

  const replies = (await question).payload?.visibleReplies ?? [];
  const reply = replies.find(({ actions }) => (actions ?? []).some((action) => action.id === BANK));

  if (reply === undefined) {
    throw new Error("le PNJ ne propose pas la banque");
  }

  await sleep(between(600, 900));

  const opened = wait("StorageInventoryContentEvent", { timeout: ANSWER });

  opened.catch(() => {});
  await send("NpcDialogReplyRequest", { replyId: reply.replyId });

  return Number((await opened).payload?.kamas ?? 0);
}

// Les kamas sortent de la banque avec une quantité négative, comme dans base.
async function take(kamas) {
  const done = wait("StorageKamasUpdateEvent", { timeout: ANSWER });

  done.catch(() => {});
  await send("ExchangeMoveKamaRequest", { quantity: -kamas });

  if (await done.then(() => true, () => false)) {
    addHistory("kamas", `Pris ${kamas} kamas à la banque`);
    botInfo(`progression : ${kamas} kamas pris à la banque`);
  } else {
    botWarn("progression : la banque n'a pas donné ses kamas");
  }
}

function between(min, max) {
  return min + Math.floor(Math.random() * (max - min));
}
