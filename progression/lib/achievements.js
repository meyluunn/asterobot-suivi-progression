// Les succès terminés dont les récompenses attendent. Une seule demande, avec
// -1, les récupère tous (capture du 01/12/2026).

import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { character } from "asterobot:character";
import { values } from "asterobot:parameters";
import { on, send } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { because } from "./ledger.js";

const ALL = -1;

// Le temps laissé aux récompenses, en millisecondes.
const REWARDS = 3000;

// Les succès reçus par le script : ceux de la liste de la connexion qui ont un
// niveau attendent leurs récompenses. Le personnage n'est connu qu'ensuite.
let waiting = [];

export function followAchievements() {
  on("AchievementsEvent", safely((payload) => {
    waiting = (payload.achievedAchievements ?? []).filter((one) => Number(one.finishedLevel ?? 0) > 0);
  }));
  on("AchievementFinishedEvent", safely((payload) => {
    waiting.push(...[payload.achievement, payload.ggmd].filter((one) => one?.achievementId !== undefined));
  }));
}

// Récupère tout, hors combat. La demande n'est pas répétée : les suivants
// attendront le prochain succès ou la prochaine connexion.
export async function claimAchievements(context) {
  const me = currentMap()?.characterId;

  if (!values.succes || waiting.length === 0 || me === undefined || context.stopping || character().inFight !== false) {
    return;
  }

  const mine = new Set(waiting.filter((one) => String(one.achievedBy) === String(me)).map((one) => one.achievementId));

  waiting = [];

  if (mine.size === 0) {
    return;
  }

  const before = character();

  try {
    await because("succes", "Récompenses de succès", async () => {
      await send("AchievementRewardRequest", { achievementId: ALL });
      await sleep(REWARDS);
    });
  } catch (error) {
    botWarn(`progression : les récompenses des succès n'ont pas pu être demandées : ${error?.message ?? error}`);

    return;
  }

  const after = character();
  const kamas = (after.kamas ?? 0) - (before.kamas ?? 0);
  const level = after.level === before.level ? "" : `, niveau ${before.level} -> ${after.level}`;

  botInfo(`progression : récompenses de ${mine.size} succès demandées${kamas > 0 ? `, +${kamas} kamas` : ""}${level}`);
}

// Un gestionnaire qui lance une erreur arrêterait le script.
function safely(handle) {
  return (traffic) => {
    try {
      handle(traffic.payload ?? {});
    } catch (error) {
      botWarn(`progression : succès non suivis : ${error?.message ?? error}`);
    }
  };
}
