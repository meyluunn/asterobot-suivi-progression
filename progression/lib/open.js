// Ouvre les sacs de ressources, sachets et tonneaux : les objets dont le seul
// effet est de donner une ressource. Les cadeaux, friandises, potions et
// objets de quête restent fermés. Un sac pèse autant que son contenu : l'ouvrir
// ne remplit pas les sacs du personnage.

import { botInfo, botWarn } from "asterobot:bot";
import { character } from "asterobot:character";
import { query } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { send } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { itemCount, items } from "./bags.js";

// Les sacs du personnage, et le temps laissé au jeu pour répondre, en
// millisecondes.
const BAGS = 63;
const ANSWER = 5000;
const STEP = 200;

// Pour chaque contenant : son nom, la ressource et son nom.
let containers;

// Les contenants que le jeu n'a pas ouverts, jusqu'au prochain lancement.
const refused = new Set();

// Types d'objets 100 (Sac de ressources) et 184 (Conteneur), effet 209 (donne
// l'objet « value »), catégorie 9 (ressources), sans condition d'utilisation.
async function load() {
  const { rows } = await query(
    `SELECT i._id, t.text, r._id, rt.text FROM items i
       JOIN text_fr t ON t.id = i.name_id
       JOIN items r ON r._id = json_extract(i.possible_effects, '$[0].value')
       JOIN item_types ry ON ry._id = r.type_id AND ry.super_type_id = 9
       JOIN text_fr rt ON rt.id = r.name_id
      WHERE i.type_id IN (100, 184) AND COALESCE(i.criterions, '') = ''
        AND json_array_length(i.possible_effects) = 1
        AND json_extract(i.possible_effects, '$[0].actionId') = 209`,
  );

  return new Map(rows.map(([id, name, resource, resourceName]) => [
    Number(id), { name, resource: Number(resource), resourceName },
  ]));
}

export async function openContainers(context) {
  if (!values.ouvrirSacs) {
    return;
  }

  containers ??= await load();

  while (!context.stopping && character().inFight !== true) {
    const stack = items()?.find((s) => s.position === BAGS && s.quantity > 0
      && containers.has(s.itemId) && !refused.has(s.itemId)
      && !(values.garder ?? []).includes(s.itemId));

    if (stack === undefined) {
      return;
    }

    await openOne(stack);
  }
}

async function openOne(stack) {
  const { name, resource, resourceName } = containers.get(stack.itemId);
  const bags = itemCount(stack.itemId) ?? 0;
  const before = itemCount(resource) ?? 0;

  await send("ObjectUseRequest", { objectUid: stack.uid });

  if (await settled(() => (itemCount(stack.itemId) ?? 0) < bags)) {
    await settled(() => (itemCount(resource) ?? 0) > before);
    botInfo(`progression : ${name} ouvert, +${(itemCount(resource) ?? 0) - before} ${resourceName}`);
  } else if (character().inFight !== true) {
    refused.add(stack.itemId);
    botWarn(`progression : ${name} n'a pas pu être ouvert`);
  }

  await sleep(600 + Math.floor(Math.random() * 600));
}

async function settled(test) {
  for (let waited = 0; !test(); waited += STEP) {
    if (waited >= ANSWER) {
      return false;
    }

    await sleep(STEP);
  }

  return true;
}
