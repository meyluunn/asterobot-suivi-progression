// Les îles dont l'accès doit être vérifié pour ce personnage. Un zaap connu
// grâce à un autre personnage du compte ne prouve pas qu'il peut y aller.

import { currentMap } from "asterobot:bot";
import { values } from "asterobot:parameters";
import { record } from "asterobot:gamedata";
import { load, store } from "./store.js";

const ISLANDS = [
  1, // Île des Wabbits, avec celle de la Cawotte
  2, // Île de Moon
  30, // Île du Minotoror
  46, // Île d'Otomaï
  48, // Île de Frigost
  61, // Saharach
  78, // Île de Pandala
  93, // Archipel de Valonia
];

// Une visite réelle déverrouille l'île. Sur Frigost, les zones se débloquent
// individuellement ; depuis l'île, on peut tenter le chemin vers la suivante.
export function openMaps(maps) {
  const here = areaOf(currentMap()?.mapId ?? 0);
  if (ISLANDS.includes(here)) verifyHere();
  const locked = ISLANDS.filter((area) => area !== here && !verified(area));
  const zones = new Set([
    ...Object.keys(load("islandSubareasVisited") ?? {}).map(Number),
    ...(values.zonesDebloquees ?? []).map(Number),
  ]);

  return maps.filter((map) => !locked.includes(areaOf(map))
    && (areaOf(map) !== 48 || here === 48 || verified(48) && subAreaOf(map) === 601
      || subAreaOf(map) === subAreaOf(currentMap()?.mapId ?? 0)
      || zones.has(subAreaOf(map))));
}

export function verified(area) {
  if ((values.ilesDebloquees ?? []).map(Number).includes(Number(area))) return true;
  if (!load("islandAreasVisited")?.[area]) return false;
  if (area !== 46 && area !== 48) return true;
  const land = Object.keys(load("islandSubareasVisited") ?? {}).map(Number)
    .some((id) => Number(record("sub_areas", id)?.area_id) === area
      && (area !== 46 || ![451, 452].includes(id))
      && (area !== 48 || id !== 625));
  return land || area === 48 && load("frigostPortTalked") === true;
}

export function verifyHere() {
  const map = Number(currentMap()?.mapId ?? 0);
  const area = areaOf(map);
  if (!ISLANDS.includes(area)) return false;
  // Le bateau et l'île des naufragés sont déjà rangés dans la région Otomaï,
  // mais le personnage n'a pas encore accès à l'île principale.
  if (area === 46 && [451, 452].includes(subAreaOf(map))) return false;
  // La quête de Frigost se termine seulement après le dernier dialogue au
  // port. Avant cela, le jeu refuse même de quitter la carte d'arrivée.
  if (area === 48 && [56623104, 56624128, 56625152, 54175012].includes(map)
    && load("frigostPortTalked") !== true) return false;
  if (verified(area) && load("islandSubareasVisited")?.[subAreaOf(map)]) return true;
  const areas = { ...(load("islandAreasVisited") ?? {}), [area]: Date.now() };
  const subareas = { ...(load("islandSubareasVisited") ?? {}), [subAreaOf(map)]: Date.now() };
  store("islandAreasVisited", areas);
  store("islandSubareasVisited", subareas);
  return true;
}

export function areaOfMap(map) {
  return areaOf(map);
}

// Explique le vrai passage à emprunter quand une destination est tenue fermée.
// Une simple découverte de zaap sur un autre personnage ne prouve pas l'accès.
export function accessHint(maps) {
  const areas = [...new Set(maps.map(areaOf))];
  if (areas.length !== 1) return undefined;
  const area = areas[0];
  if (!ISLANDS.includes(area) || area === areaOf(currentMap()?.mapId ?? 0) || verified(area)) return undefined;

  return {
    1: "Île des Wabbits : faire « Intrusion chez les wabbits » auprès de l'assistante d'Otomaï [-2,-4] avec une aile de Scarafeuille de chaque couleur (bleu, blanc, vert, rouge ; à obtenir en combat ou en hôtel de vente), puis prendre le bateau en [9,-2] avec la Potion Wabbit (500 kamas)",
    2: "Île de Moon : commencer « Partir un jour sans retour » en [11,10], obtenir le billet (1 000 kamas), fabriquer ou obtenir le Casque et les Ailes en bois avec leurs ressources, les équiper, puis utiliser le canon",
    30: "Île du Minotoror : parler à Nikos Monote en [-36,-10] et payer 300 kamas pour le bateau ; puis rejoindre le labyrinthe, actionner ses leviers et obtenir les reliques du Mominotor et du Déminoboule avant le boss",
    61: "Saharach : prendre le bateau du Capitaine Nérée au port de Madrestam [12,-6] (500 kamas, abonnement requis) ; [11,-57] est déjà sur Saharach, au Phare Ouest",
    78: "Pandala : commencer « Le réveil de Pandala » auprès de Moktwa en [12,-21] ; vaincre les quatre Sidoa cinq fois chacun, trouver ou acheter 5 Laines de Boufton Noir et 50 Orties, fabriquer le sérum avec l'échantillon de Sel Dawa, puis terminer la quête avant de traverser",
  }[area];
}

// Ces îles ne se rejoignent et ne se quittent que par zaap : Asterobot croit
// ouverts des passages que le jeu refuse. Le personnage est-il du même côté que
// cette carte, donc sans mer à traverser ?
export function sameSide(map) {
  return sideOf(map) === sideOf(currentMap()?.mapId ?? 0) || verified(areaOf(map));
}

function sideOf(map) {
  const area = areaOf(map);

  return ISLANDS.includes(area) ? area : 0;
}

function subAreaOf(map) {
  return Number(record("maps_information", Number(map))?.sub_area_id ?? -1);
}

function areaOf(map) {
  return Number(record("sub_areas", record("maps_information", Number(map))?.sub_area_id ?? -1)?.area_id ?? -1);
}
