// Les kamas : faut-il en gagner, jusqu'où, et quoi récolter pour cela.

import { character, jobLevel } from "asterobot:character";
import { query } from "asterobot:gamedata";
import { values } from "asterobot:parameters";

import { averagePrice, lotDate } from "./market.js";
import { load, store } from "./store.js";

// Les métiers de récolte : Paysan, Alchimiste, Pêcheur, Mineur et Bûcheron.
export const GATHERERS = [28, 26, 36, 24, 2];

// Ressources qui comptent pour comparer deux zones.
const BEST = 3;

// Attente des ventes avant de revoir la banque et l'hôtel de vente, en
// millisecondes. Le script continue sa progression pendant ce temps.
const WAIT = 3600 * 1000;

const gathered = new Map();
// Un lot pas vendu est remis au prix du marché après ce temps ; un hôtel de
// vente plein n'est pas revu avant celui-là.
const FULL = 3600 * 1000;

let pausedUntil = 0;
let recheckAt = 0;
const fullUntil = new Map();

// Les ventes sont en cours : la récolte pour les kamas attend leur résultat.
export function moneyPaused() {
  return Date.now() < pausedUntil;
}

// Les kamas à atteindre, 0 s'il n'y a rien à gagner : la réserve une première
// fois, puis chaque fois que les kamas passent sous le minimum. Le prix d'un
// achat qui attend vient du devis courant, pas d'un objectif sauvegardé.
export function moneyGoal(purchaseGoal = 0) {
  const kamas = character().kamas;

  if (!values.gererKamas || kamas === undefined) {
    return 0;
  }

  const saved = load("money") ?? {};
  let goal = purchaseGoal;
  let reserved = saved.reserved === true;

  if (kamas >= values.reserveKamas) {
    reserved = true;
  }

  if (!reserved || kamas < values.kamasMin) {
    goal = Math.max(goal, values.reserveKamas);
  }

  if (kamas >= goal) {
    goal = 0;
  }

  if ("goal" in saved || reserved !== (saved.reserved === true)) {
    store("money", { reserved });
  }

  return goal;
}

// Laisse le temps aux ventes.
export function waitForSales() {
  pausedUntil = Date.now() + WAIT;
}

// La valeur de ce qui est en vente, relevée à chaque passage, par hôtel.
export function onSale() {
  return Object.values(load("onsale") ?? {}).reduce((sum, value) => sum + Number(value), 0);
}

export function setOnSale(market, value) {
  store("onsale", { ...(load("onsale") ?? {}), [market]: value });
}

// Les lots que le script a mis en vente dans cet hôtel : { uid: date }.
export function trackedLots(market) {
  return { ...(load("lots") ?? {})[market] };
}

// Les hôtels où le script a des lots.
export function usedMarkets() {
  return Object.entries(load("lots") ?? {}).filter(([market, lots]) => market.includes("@") && Object.keys(lots).length > 0).map(([market]) => market);
}

export function setTrackedLots(market, lots) {
  store("lots", { ...(load("lots") ?? {}), [market]: lots });
}

// Avant cette date, un lot est à revoir.
export function oldDate() {
  return Date.now() - Math.max(1, Number(values.delaiReajustement ?? 48)) * 3600000;
}

// Avant la 0.13.0, la carte n'était pas notée (nom@carte) : ces lots ne sont
// plus suivis.
// Les hôtels où un lot du script attend depuis trop longtemps.
export function oldMarkets() {
  return Date.now() < recheckAt ? [] : Object.entries(load("lots") ?? {})
    .filter(([market, lots]) => market.includes("@") && Object.values(lots).some((lot) => lotDate(lot) < oldDate()))
    .map(([market]) => market);
}

export function recheckLater() {
  recheckAt = Date.now() + FULL;
}

export function isFull(market) {
  return (fullUntil.get(market) ?? 0) > Date.now();
}

export function setFull(market, full) {
  fullUntil.set(market, full ? Date.now() + FULL : 0);
}

// Ce qui est récolté pour être vendu, gardé pour un script relancé.
export function toSell() {
  return (load("sell") ?? []).map(Number);
}

export function addToSell(items) {
  store("sell", [...new Set([...toSell(), ...items])]);
}

export function forgetToSell() {
  store("sell", []);
}

// Les zones où ce métier rapporte, la plus rentable d'abord, d'après les prix
// moyens : { zone, resources }. avoid est ce dont le script a besoin.
export async function profitable(job, zones, avoid, least) {
  await loadGathered(job);

  const level = jobLevel(job) ?? 0;
  const found = [];

  for (const zone of zones) {
    const resources = gathered.get(job)
      .filter((one) => one.zone === zone.id && one.level <= level && !avoid.has(one.item)
        && averagePrice(one.item) >= Math.max(1, least))
      .map((one) => one.item);

    if (resources.length > 0) {
      const best = resources.map(averagePrice).sort((a, b) => b - a).slice(0, BEST);

      found.push({ zone, resources: [...new Set(resources)], score: best.reduce((sum, price) => sum + price, 0) });
    }
  }

  return found.sort((a, b) => b.score - a.score || a.zone.id - b.zone.id);
}

// Ce que ce métier récolte, et où : [{ zone, item, level }].
export async function harvestables(job) {
  await loadGathered(job);

  return gathered.get(job);
}

// Tout ce que donnent les métiers de récolte.
export async function gatheredItems() {
  await Promise.all(GATHERERS.map(loadGathered));

  return new Set(GATHERERS.flatMap((job) => gathered.get(job).map((one) => one.item)));
}

async function loadGathered(job) {
  if (!gathered.has(job)) {
    const { rows } = await query(
      `SELECT DISTINCT h._parent_id, k.gathered_ressource_item, k.level_min
         FROM skills k JOIN sub_areas__harvestables h ON h.value = k.gathered_ressource_item
        WHERE k.parent_job_id = ? AND k.gathered_ressource_item > 0`,
      [job], { limit: 5000 },
    );

    gathered.set(job, rows.map(([zone, item, level]) => ({ zone: Number(zone), item: Number(item), level: Number(level) })));
  }
}
