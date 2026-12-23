// Les zones du jeu dans l'ordre où les faire, lues dans les données du jeu.

import { query } from "asterobot:gamedata";

export const INCARNAM = 45;

// Les régions qui ne se farment pas comme les autres.
const EXCLUDED_AREAS = [
  42, // Île de Nowel : saisonnier
  50, // Archipel de Vulkania : saisonnier
  52, // Convention : zone de test
  68, // Rêve du Monde des Douze
  88, // Cauchemar des Ravageurs
  97, // Expéditions
  100, // Arènes de Goultard
];

const EXCLUDED_ZONES = [
  536, // Tutoriel guidé
  541, // Maison de Bob l'Enutrof
  849, // Rocher des Sacrifiés
  965, // Jardin secret de Pandala
  1017, // Champ de citwouilles : saisonnier
];

// Une zone dont même le monstre le plus faible dépasse de plus que cela le
// niveau annoncé passe au palier de ce monstre (Souterrains d'Amakna).
const LEVEL_GAP = 10;

// Les archimonstres (bit 8 de flags) et les poutchs ne comptent pas pour le
// niveau d'une zone. Les donjons sont laissés de côté, comme les zones dont le
// graphe de déplacement ne connaît aucune carte.
const ZONES = `
  SELECT s.id, n.name, s.level, s.area_id, MIN(g.level) AS lowest
    FROM sub_areas s
    JOIN sub_areas__monsters sm ON sm._parent_id = s._id
    JOIN monsters m ON m._id = sm.value AND (m.flags & 8) = 0
    JOIN monsters__grades g ON g.monster_id = sm.value
    LEFT JOIN _names n ON n.record_table = 'sub_areas' AND n.record_id = s._id
                      AND n.language = 'fr' AND n.ordinal = 0
   WHERE s.dungeon_id = -1
     AND NOT EXISTS (SELECT 1 FROM _names p
                      WHERE p.record_table = 'monsters' AND p.record_id = sm.value
                        AND p.language = 'fr' AND p.name LIKE 'Poutch%')
     AND EXISTS (SELECT 1 FROM maps_information mi
                   JOIN world_vertices v ON v.map_id = mi._id
                  WHERE mi.sub_area_id = s.id)
   GROUP BY s.id
   ORDER BY s.level, s.area_id, s.id`;

// Les zones à faire, par palier croissant.
export async function loadZones() {
  const { rows, truncated } = await query(ZONES, [], { limit: 1000 });

  if (truncated) {
    throw new Error("la liste des zones est incomplète");
  }

  return rows
    .map(([id, name, level, area, lowest]) => ({
      id: Number(id),
      name: name ?? `zone ${id}`,
      area: Number(area),
      tier: lowest > level + LEVEL_GAP ? Number(lowest) : Number(level),
    }))
    .filter((zone) => !EXCLUDED_AREAS.includes(zone.area) && !EXCLUDED_ZONES.includes(zone.id))
    .sort((a, b) => a.tier - b.tier || a.area - b.area || a.id - b.id);
}

// Les mannequins d'entraînement, à ne jamais attaquer.
export async function loadDummies() {
  const { rows } = await query(
    "SELECT DISTINCT record_id FROM _names WHERE record_table = 'monsters' AND language = 'fr' AND name LIKE 'Poutch%'",
    [], { limit: 1000 },
  );

  return rows.map(([id]) => Number(id));
}
