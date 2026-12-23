// Les banques du jeu, lues dans ses données : les bâtiments qui ont l'icône de
// banque sur la carte du monde, et les salles derrière leurs portes sans
// condition. Idée et requête du paquet « Banques » 0.1.0 de deluni
// (asterobot.net).

import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { query } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { sleep } from "asterobot:timers";

const ICON = 401;

// Des salles qui ne sont pas celles du banquier : le Sabloon de Sarakech, et
// l'autre salle de la banque de Bonta.
const NOT_BANKS = [173938178, 217060352];

// À La Cuirasse, on ne sait pas laquelle des deux salles a le banquier : la
// seconde ne sert que si la première n'en a pas.
const SECOND = new Map([[214696968, 214695944]]);

// Attente d'un PNJ sur la carte, en millisecondes.
const NPC = 6000;
const STEP = 500;

let known;

// Les salles sans PNJ, jusqu'au prochain lancement.
const empty = new Set();

// Les salles où chercher un banquier.
export async function bankMaps() {
  if (known === undefined) {
    const { rows } = await query(
      `SELECT DISTINCT b.map_id FROM hints h
         JOIN world_vertices a ON a.map_id = h.map_id
         JOIN world_transitions t ON t.from_uid = a.uid AND t.type = 32 AND t.criterion = ''
         JOIN world_vertices b ON b.uid = t.to_uid
         JOIN maps_information mi ON mi._id = b.map_id AND mi.world_map = -1
        WHERE h.gfx = ?`,
      [ICON], { limit: 500 },
    );

    known = rows.map(([map]) => Number(map)).filter((map) => !NOT_BANKS.includes(map));
    botInfo(`progression : ${known.filter((map) => !SECOND.has(map)).length} banques connues`);
  }

  const excluded = values.banquesExclues ?? [];

  return [...new Set([...known, ...(values.banques ?? [])])].filter((map) => !excluded.includes(map)
    && !empty.has(map) && (!SECOND.has(map) || empty.has(SECOND.get(map))));
}

// La salle où se trouve le personnage a-t-elle un PNJ ? Sinon, elle n'est plus
// proposée.
export async function bankerHere() {
  for (let waited = 0; waited <= NPC; waited += STEP) {
    if ((currentMap()?.actors ?? []).some((actor) => actor.npc === true)) {
      return true;
    }

    await sleep(STEP);
  }

  const map = Number(currentMap()?.mapId ?? 0);

  empty.add(map);
  botWarn(`progression : pas de banquier sur la carte ${map}, j'en cherche un ailleurs`);

  return false;
}
