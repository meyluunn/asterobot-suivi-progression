// Les stuffs de huzounet.fr (équipements PvM), par classe, élément puis
// tranche. Un nom que les données du jeu ne connaissent pas, ou qui désigne
// plusieurs objets, est ignoré ; un objet sans recette aussi. Le niveau qui
// compte est celui de chaque objet, pas celui de la tranche.

import { breed } from "./breed.js";
import { DATA } from "./huzounet.js";

export const TIERS = [20, 40, 60, 80, 110, 130, 160, 180, 199, 200];

// Les noms des pièces d'une tranche, aucun sans stuff connu.
export function namesOf(element, tier) {
  return DATA[breed()?.slug]?.[element]?.[tier] ?? [];
}

// La première tranche où la classe a un stuff dans cet élément, undefined sans
// aucun.
export function firstTier(element) {
  return TIERS.find((tier) => namesOf(element, tier).length > 0);
}

// La tranche du personnage, la plus haute qui ne dépasse pas son niveau, et la
// suivante.
export function tiersFor(level) {
  return { current: TIERS.filter((t) => t <= level).at(-1), next: TIERS.find((t) => t > level) };
}
