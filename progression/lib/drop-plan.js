// Ne compter comme source commune que les monstres recherchés dans la zone,
// pas les autres monstres du même territoire.
import { originOf } from "./needs.js";

export async function sharedDropTargets(search, needs) {
  if (search.monsters.length === 0 || !needs?.size) return [];

  const targets = [];
  for (const [item, quantity] of needs) {
    if (item === search.item || quantity <= 0) continue;
    const { monsters } = await originOf(item);
    const shared = (monsters.get(search.zone.id) ?? []).filter((id) => search.monsters.includes(id));
    if (shared.length > 0) targets.push({ item, quantity, monsters: shared });
  }

  return targets;
}

// Une pièce prioritaire peut attendre un ingrédient qu'un farm prévu pour
// une autre pièce de la tranche rapportera aussi.
export async function sharedHuntBeforeBuy(buy, needs, find) {
  const sources = await Promise.all([...buy.keys()].map(async (item) => (await originOf(item)).monsters));
  if (sources.every((source) => source.size === 0)) return undefined;

  for (const [item, quantity] of needs) {
    if (buy.has(item) || quantity <= 0) continue;
    const { monsters } = await originOf(item);
    if (![...monsters].some(([zone, ids]) => sources.some((source) => source.get(zone)?.some((id) => ids.includes(id))))) continue;

    const search = await find(item, quantity);
    if (search !== undefined && sources.some((source) => source.get(search.zone.id)?.some((id) => search.monsters.includes(id)))) {
      return search;
    }
  }

  return undefined;
}
