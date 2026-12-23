// Asterobot oublie la mémoire du bot quand il redémarre. Une tâche du Mac
// (sauvegarde.py) la copie dans un fichier et, quand elle est vide, met la
// dernière copie dans le réglage « sauvegarde », que le script reprend ici.

import { botInfo, memory } from "asterobot:bot";
import { values } from "asterobot:parameters";
import { sleep } from "asterobot:timers";

const PREFIX = "progression/";

// Présente seulement quand la mémoire est complète : sans elle, la tâche ne
// copie rien.
const READY = "progression/session";

// Une copie plus vieille est restée là d'une autre fois : la tâche envoie la
// bonne toutes les deux minutes. En millisecondes.
const FRESH = 5 * 60 * 1000;
const PATIENCE = 10 * 60 * 1000;
const STEP = 1000;

// À appeler avant tout ce qui lit ou écrit la mémoire. stopped() dit si un
// arrêt est demandé. Rend faux dans ce cas, et lance une erreur si la copie
// n'arrive pas : repartir de zéro ferait perdre l'avancement.
export async function restore(stopped) {
  if (memory.get(READY) !== undefined) {
    return true;
  }

  // Une mémoire déjà là vient d'une version d'avant cette sauvegarde.
  if (values.sauvegardeAuto === true && !memory.keys().some((key) => key.startsWith(PREFIX))) {
    const copy = await waitForCopy(stopped);

    if (copy === undefined) {
      return false;
    }

    put(copy.entries);
  }

  memory.set(READY, { id: `${Date.now()}-${Math.floor(Math.random() * 1e9)}`, date: Date.now() });

  return true;
}

async function waitForCopy(stopped) {
  let told = false;

  for (let waited = 0; waited < PATIENCE; waited += STEP) {
    if (stopped()) {
      return undefined;
    }

    const copy = read();

    if (copy !== undefined) {
      return copy;
    }

    if (!told) {
      told = true;
      botInfo("progression : la mémoire du bot est vide, j'attends la copie de l'avancement (2 minutes en général)");
    }

    await sleep(STEP);
  }

  throw new Error("la copie de l'avancement n'arrive pas. Je m'arrête pour ne pas repartir de zéro : vérifie la tâche de sauvegarde du Mac, ou désactive « Sauvegarde automatique » pour commencer sans elle");
}

function read() {
  try {
    const copy = JSON.parse(values.sauvegarde || "null");
    const age = Date.now() - Number(copy?.published);

    return copy?.format === 1 && age > -FRESH && age < FRESH && typeof copy.entries === "object" && copy.entries !== null
      ? copy
      : undefined;
  } catch {
    return undefined;
  }
}

// Tout ou rien.
function put(entries) {
  const done = [];

  try {
    for (const [key, value] of Object.entries(entries)) {
      if (key.startsWith(PREFIX) && key !== READY) {
        memory.set(key, value);
        done.push(key);
      }
    }
  } catch (error) {
    done.forEach((key) => memory.delete(key));

    throw new Error(`la copie de l'avancement n'a pas pu être remise : ${error?.message ?? error}`);
  }

  botInfo(done.length > 0
    ? `progression : avancement retrouvé après le redémarrage d'Asterobot (${done.length} éléments)`
    : "progression : aucune copie de l'avancement, je commence de zéro");
}
