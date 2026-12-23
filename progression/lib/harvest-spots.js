import { currentMap } from "asterobot:bot";
import { query, record } from "asterobot:gamedata";
import { harvestAtlas } from "./harvest-atlas.js";
import { load, store } from "./store.js";

const MAX_MAPS = 150;
const MAX_SPOTS = 80;
const resourceOf = new Map();

export function harvestMaps(item) {
  return load(`harvest-maps/${item}`) ?? {};
}

const atlasCache = new Map();

export async function indicatedHarvestMaps(item) {
  const atlas = harvestAtlas[item];
  if (!atlas) return new Map();
  if (atlasCache.has(item)) return atlasCache.get(item);

  const [zones, positions] = atlas;
  const { rows } = await query(
    `SELECT mi.id, MAX(p.value)
       FROM json_each(?) p
       JOIN maps_information mi ON mi.pos_x = CAST(substr(p.key, 1, instr(p.key, ',') - 1) AS INTEGER)
        AND mi.pos_y = CAST(substr(p.key, instr(p.key, ',') + 1) AS INTEGER)
      WHERE mi.world_map = 1
        AND mi.sub_area_id IN (SELECT value FROM json_each(?))
      GROUP BY p.key HAVING COUNT(DISTINCT mi.id) = 1`,
    [JSON.stringify(positions), JSON.stringify(zones)], { limit: 5000 },
  );
  const maps = new Map(rows.map(([map, count]) => [Number(map), Number(count)]));
  atlasCache.set(item, maps);
  return maps;
}

// Le serveur ne montre que les actions disponibles. L'union des observations
// conserve les spots déjà vus même quand la carte attend la repousse.
export function rememberHarvestSpots() {
  const map = currentMap();
  if (map?.characterId === undefined || map.cellId === undefined) return;
  const found = new Map();
  for (const element of map.elements ?? []) {
    if (!Number.isSafeInteger(element.id)) continue;
    for (const skill of element.skills ?? []) {
      const skillId = Number(skill.id);
      if (!Number.isSafeInteger(skillId) || skillId <= 0) continue;
      if (!resourceOf.has(skillId)) {
        const data = record("skills", skillId);
        resourceOf.set(skillId, Number(data?.gathered_ressource_item ?? 0));
      }
      const item = resourceOf.get(skillId);
      if (item > 0) {
        if (!found.has(item)) found.set(item, new Set());
        found.get(item).add(element.id);
      }
    }
  }

  for (const [item, spots] of found) {
    const saved = harvestMaps(item);
    const id = String(map.mapId);
    const previous = saved[id]?.spots ?? [];
    const combined = [...new Set([...previous, ...spots])].slice(0, MAX_SPOTS);
    if (combined.length === previous.length) continue;
    saved[id] = { spots: combined, seenAt: Date.now() };
    const recent = Object.entries(saved).sort((a, b) => b[1].seenAt - a[1].seenAt).slice(0, MAX_MAPS);
    store(`harvest-maps/${item}`, Object.fromEntries(recent));
  }
}
