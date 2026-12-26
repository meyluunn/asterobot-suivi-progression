// L'hôtel de vente : les prix moyens, et des achats qui gardent toujours la
// réserve de kamas. Les messages sont ceux de @asterobot:base (capture de ses
// auteurs du 29/10/2026), qui vérifie chaque lot mais pas le total.

import { botInfo, botWarn, currentMap } from "asterobot:bot";
import { character } from "asterobot:character";
import { query, record, text } from "asterobot:gamedata";
import { useElement } from "asterobot:movement";
import { off, on, send, wait } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

import { isExchangeBound, itemCount, items } from "./bags.js";
import { because } from "./ledger.js";
import { load, store } from "./store.js";
import { addHistory } from "./view.js";
import { isHarvestable } from "./needs.js";

// Le comptoir.
const COUNTER = 355;

// L'onglet de vente, et les sacs.
const SELL_TAB = 5;
const BAGS = 63;

const ANSWER = 5000;
const LISTING_ANSWER = 12000;

// L'ouverture compte aussi la marche jusqu'au comptoir, qui peut être loin sur
// la carte (Brâkmar, 03/12/2026 : « protocol wait timed out » après 5 s).
const OPENING = 30000;

// Une attente ratée dit laquelle.
function step(promise, what) {
  return promise.catch((error) => {
    throw new Error(`${what} : ${error?.message ?? error}`);
  });
}

// Un lot trop grand ne dépasse pas tant de fois ce qui manque.
const TOO_MANY = 10;

// Historiques de prix demandés à chaque passage.
const LOOKUPS = 10;

// Astrub et Incarnam.
const LIMITED = [18, 45];

// Le temps qu'un lot peut rester en vente, avec un peu de marge.
const EXPIRES = 26 * 24 * 3600 * 1000;
const NON_EXCHANGEABLE = 356;
// Le jeu a confirmé que cette référence est non échangeable.
const NON_EXCHANGEABLE_ITEMS = new Set([33352]);

export function isSaleableItem(item) {
  return !NON_EXCHANGEABLE_ITEMS.has(item);
}

export function isSaleableStack({ itemId, uid }) {
  return isSaleableItem(itemId) && !isExchangeBound(uid) && Number(load("tradeRefused")?.[uid]) !== itemId;
}

// Annonces qu'il faut pour un prix médian.
const ENOUGH = 3;

// L'effet qui donne le niveau, et le niveau maximum par type : familier,
// montilier, dragodinde, muldo et volkorne (annonces lues le 01/12/2026).
const LEVEL = 2821;
const TOP_LEVELS = { 18: 100, 121: 100, 331: 200, 332: 200, 333: 200 };

export const CREATURE_MARKET = "Hôtel de vente des créatures";
export const GEAR_MARKET = "Hôtel de vente des équipements";
export const MARKETS = ["Hôtel de vente des ressources", "Hôtel de vente des consommables"];

const maps = new Map();
let averages;

// Les prix moyens, que le jeu envoie sur demande.
export function followPrices() {
  on("ObjectAveragePricesEvent", (traffic) => {
    try {
      averages = new Map((traffic.payload?.objectsAveragePrices ?? [])
        .map((one) => [Number(one.objectGid), Number(one.averagePrice ?? 0)]));
    } catch (error) {
      botWarn(`progression : prix moyens non lus : ${error?.message ?? error}`);
    }
  });
}

// Demande les prix moyens s'ils ne sont pas connus, et dit s'ils le sont.
export async function pricesKnown() {
  if (averages === undefined) {
    const answer = wait("ObjectAveragePricesEvent", { timeout: ANSWER });

    answer.catch(() => {});
    await send("ObjectAveragePricesRequest", {});
    await answer.catch(() => {});
    await sleep(200);
  }

  return averages !== undefined && averages.size > 0;
}

// Le prix moyen d'un objet, 0 s'il n'est pas connu.
export function averagePrice(item) {
  return averages?.get(item) ?? 0;
}

// Les cartes des hôtels de vente de ce nom.
export async function marketMaps(name) {
  if (!maps.has(name)) {
    const { rows } = await query(
      `SELECT DISTINCT h.map_id FROM hints h
         JOIN _names n ON n.record_table = 'hints' AND n.record_id = h._id
                      AND n.language = 'fr' AND n.ordinal = 0
         JOIN world_vertices v ON v.map_id = h.map_id
        WHERE n.name = ?`,
      [name], { limit: 100 },
    );

    maps.set(name, rows.map(([map]) => Number(map)));
  }

  return maps.get(name);
}

// Le niveau des objets qu'un hôtel de vente prend : 60 au plus à Astrub et à
// Incarnam (capture et joueur, 01/12/2026), sans limite ailleurs. Ce que le jeu
// en a dit à la dernière ouverture passe avant.
export function marketLevel(map) {
  const area = marketArea(map);

  return Number((load("marketLevels") ?? {})[map] ?? (LIMITED.includes(area) ? 60 : Infinity));
}

export function marketArea(map) {
  return Number(record("sub_areas", Number(record("maps_information", Number(map))?.sub_area_id ?? -1))?.area_id ?? -1);
}

export function marketHere() {
  return currentMap()?.elements.find((element) => element.skills.some((skill) => skill.id === COUNTER));
}

// Achète ces quantités ({ item: quantité }) à l'hôtel de vente de la carte, si
// les kamas couvrent le total en gardant reserve. Aucun prix au-delà de extra
// kamas par objet au-dessus du prix moyen. Rend ce qui a été acheté, le total s'il dépasse les kamas
// (poor), ce qui n'est pas en vente à un prix correct (none) et ce que cet
// hôtel de vente ne prend pas (elsewhere).
// low sont les objets d'un niveau trop haut pour cet hôtel : rien n'est acheté.
export async function buyAll(needs, { reserve, extra, percent = 300 }, context) {
  const result = { bought: new Map(), poor: undefined, none: [], elsewhere: [], low: [] };

  // Sécurité finale, y compris pour un achat déclenché depuis l'app.
  for (const item of needs.keys()) {
    if (await isHarvestable(item)) throw new Error("une ressource récoltable ne peut pas être achetée");
  }

  if (!await pricesKnown()) {
    throw new Error("les prix moyens ne sont pas connus");
  }

  const { conditions } = await open();
  const sizes = (conditions.quantities ?? []).map(Number);
  const listings = new Map();
  const window = { listings, type: undefined, onSale: new Set(), followed: undefined };
  const updates = on("ExchangeBidHouseInListUpdatedEvent", (traffic) => {
    const uid = traffic.payload?.objectUid;

    if (listings.has(uid)) {
      listings.set(uid, (traffic.payload?.prices ?? []).map(Number));
    }
  });

  try {
    const plans = new Map();
    let total = 0;

    result.low = [...needs.keys()].filter((item) => takes(conditions, item) && !levelFits(conditions, item));

    if (result.low.length > 0) {
      return result;
    }

    for (const [item, quantity] of needs) {
      if (context.stopping) {
        return result;
      }

      if (!takes(conditions, item)) {
        result.elsewhere.push(item);
        continue;
      }

      const listing = await look(item, window);
      const usual = averagePrice(item);
      const limit = usual > 0 ? Math.min(usual + extra, usual * percent / 100) : 0;
      const plan = listing === undefined ? undefined : planLots(listing.prices, sizes, quantity, limit);

      if (plan === undefined) {
        result.none.push(item);
        continue;
      }

      plans.set(item, { quantity, limit });
      total += plan.reduce((sum, lot) => sum + lot.price, 0);
    }

    // Tout ou rien : une moitié d'ingrédients ne servirait pas.
    if (plans.size === 0 || result.none.length > 0) {
      return result;
    }

    if ((character().kamas ?? 0) < total + reserve) {
      result.poor = total;

      return result;
    }

    for (const [item, { quantity, limit }] of plans) {
      const listing = await look(item, window);
      let left = quantity;

      while (left > 0 && !context.stopping) {
        // Le jeu envoie les nouveaux prix après chaque vente.
        const prices = listings.get(listing?.uid);
        const lot = prices === undefined ? undefined : planLots(prices, sizes, left, limit)?.[0];

        if (lot === undefined) {
          result.none.push(item);

          return result;
        }

        if ((character().kamas ?? 0) < lot.price + reserve) {
          result.poor = lot.price;

          return result;
        }

        const before = character().kamas ?? 0;
        const confirmed = await because("achat", `Acheté ${nameOf(item)}`, () => buyLot(listing.uid, lot), item);

        // Une confirmation perdue ne doit pas faire acheter le même lot deux
        // fois : une baisse du solde du montant demandé confirme l'achat.
        if (!confirmed && (character().kamas ?? before) > before - lot.price) {
          result.none.push(item);

          return result;
        }

        left -= lot.size;
        result.bought.set(item, (result.bought.get(item) ?? 0) + lot.size);
        addHistory("achat", (total) => `Acheté ${total} ${nameOf(item)}`, { key: String(item), count: lot.size });
        botInfo(`progression : acheté ${lot.size} ${nameOf(item)} pour ${lot.price} kamas`);
      }

      // Comme le client, deux fois.
      await sleep(between(100, 300));
      await send("ExchangeBidHouseSearchRequest", { objectGid: item, follow: false });
      await send("ExchangeBidHouseSearchRequest", { objectGid: item, follow: false });
      window.followed = undefined;
    }
  } finally {
    off(updates);
    await close();
  }

  return result;
}

// Le niveau le plus haut d'un familier, montilier ou monture, undefined pour
// les autres objets.
export function topLevel(item) {
  return TOP_LEVELS[Number(record("items", item)?.type_id)];
}

// Le lot d'un seul objet le moins cher, au niveau maximum s'il en a un.
export function bestListing(listings, level) {
  return pricesAt(listings, level)[0];
}

// Le prix médian des annonces de ce niveau, 0 s'il y en a trop peu pour qu'il
// veuille dire quelque chose.
export function medianPrice(listings, level) {
  const found = pricesAt(listings, level);
  const middle = Math.floor(found.length / 2);

  if (found.length < ENOUGH) {
    return 0;
  }

  return found.length % 2 === 1 ? found[middle].price : Math.floor((found[middle - 1].price + found[middle].price) / 2);
}

function pricesAt(listings, level) {
  return listings
    .filter((one) => level === undefined || levelIn(one) === level)
    .map((one) => ({ uid: one.objectUid, price: Number(one.prices?.[0] ?? 0) }))
    .filter(({ price }) => price > 0)
    .sort((a, b) => a.price - b.price);
}

function levelIn(listing) {
  const effect = (listing.effects ?? []).find((one) => Number(one.action) === LEVEL);

  return effect?.dice === undefined ? undefined : Number(effect.dice.const);
}

// Achète un exemplaire d'une pièce, le moins cher au niveau maximum, si les
// kamas le permettent en gardant reserve. limit(prix habituel) donne le prix à
// ne pas dépasser, et most celui d'un familier ou d'une monture, 0 sans limite. Rend le prix payé (bought), le prix s'il dépasse les kamas (poor)
// ou limit (dear), none si rien n'est en vente, low si l'hôtel ne prend pas ce
// niveau et elsewhere s'il ne prend pas ce genre d'objet.
export async function buyPiece(item, { reserve, limit, most }, context) {
  if (!await pricesKnown()) {
    throw new Error("les prix moyens ne sont pas connus");
  }

  const { conditions } = await open();

  try {
    if (!takes(conditions, item)) {
      return { elsewhere: true };
    }

    if (!levelFits(conditions, item)) {
      return { low: true };
    }

    const window = { listings: new Map(), type: undefined, onSale: new Set(), followed: undefined };
    const listings = await listingsOf(item, window);
    const best = bestListing(listings, topLevel(item));

    if (best === undefined || context.stopping) {
      return { none: true };
    }

    // Le prix moyen du jeu mêle tous les niveaux : au niveau maximum, c'est le
    // prix médian des annonces de ce niveau qui compte.
    const usual = topLevel(item) === undefined ? averagePrice(item) : medianPrice(listings, topLevel(item));

    if (best.price > limit(usual)) {
      return { dear: best.price, usual };
    }

    if (topLevel(item) !== undefined && most > 0 && best.price > most) {
      return { dear: best.price, usual, most };
    }

    if ((character().kamas ?? 0) < best.price + reserve) {
      return { poor: best.price };
    }

    const before = character().kamas ?? 0;
    const sure = await because("achat", `Acheté ${nameOf(item)}`, () => buyLot(best.uid, { size: 1, price: best.price }), item);

    // Une réponse perdue ne doit pas faire payer deux fois : les kamas partis
    // disent que l'achat a eu lieu.
    return sure || (character().kamas ?? before) <= before - best.price ? { bought: best.price } : { none: true };
  } finally {
    await close();
  }
}

// Les lots pour avoir cette quantité, au prix à l'unité le plus bas, quitte à
// en avoir trop quand aucun lot n'est assez petit. undefined au-delà de limit
// par objet, ou si rien n'est en vente.
export function planLots(prices, sizes, quantity, limit) {
  const lots = sizes
    .map((size, index) => ({ size, price: Number(prices[index] ?? 0) }))
    .filter(({ size, price }) => size > 0 && price > 0 && price <= limit * size);
  if (!lots.length || quantity <= 0) return quantity <= 0 ? [] : undefined;
  // Les prix visibles ne garantissent que le prochain lot : ce plan est
  // recalculé après chaque achat, dès que le jeu envoie les nouveaux prix.
  const max = quantity + Math.min(Math.max(...lots.map((lot) => lot.size)) - 1, quantity * (TOO_MANY - 1));
  const cost = Array(max + 1).fill(Infinity);
  const previous = Array(max + 1);
  cost[0] = 0;
  for (let n = 1; n <= max; n += 1) {
    for (const lot of lots) {
      if (lot.size <= n && cost[n - lot.size] + lot.price < cost[n]) {
        cost[n] = cost[n - lot.size] + lot.price;
        previous[n] = lot;
      }
    }
  }
  let best = -1;
  for (let n = quantity; n <= max; n += 1) if (cost[n] < (best < 0 ? Infinity : cost[best])) best = n;
  // Ne pas multiplier le budget par la taille d'un lot excédentaire.
  if (best < 0 || cost[best] > limit * quantity) return undefined;
  const plan = [];
  while (best > 0) { const lot = previous[best]; plan.push(lot); best -= lot.size; }
  return plan;
}

// Met en vente ces objets des sacs, selon les prix et les vitesses de vente : à 1
// kama sous le moins cher de chaque taille, jamais sous floor % du prix moyen
// ni sous least kamas pièce, et sans dépasser places lots en tout. Rend le
// nombre de lots ajoutés, la valeur de tous ceux en vente ici, et full quand il
// n'y a plus de place. tracked sont les lots mis en vente par le script dans
// cet hôtel ({ uid: { item, date, since, rolled } }) : ceux d'avant olderThan sont d'abord remis au prix
// du marché. Ceux du joueur ne changent pas. tracked est tenu à jour, et
// onOutcome(objet, vendu) dit ce qui part ou reste. low sont les objets trop
// haut niveau pour cet hôtel. onHistory(objet, jours) donne l'historique des
// prix des objets de lookups. rolled sont les équipements
// que le script a fabriqués : les seuls objets à caractéristiques qu'il vend.
export async function sellAll(wanted, { floor, least, places, tracked = {}, olderThan = 0, rolled = new Set(), onOutcome, lookups = [], onHistory, lotSize }, context) {
  const result = { listed: 0, value: 0, full: false, low: [], house: undefined };
  const report = { present: undefined, checked: 0, changed: 0, unchanged: 0, regrouped: 0, tax: 0 };
  const ignored = new Map();
  const ignore = (reason, count = 1) => ignored.set(reason, (ignored.get(reason) ?? 0) + count);
  let opened = false;
  const saleStats = load("lotSales") ?? {};
  const marketKey = String(currentMap()?.mapId ?? 0);
  const recordSale = (entry, sold) => {
    if (!entry?.item || !entry?.size || !entry?.since) return;
    const key = `${marketKey}:${entry.item}:${entry.size}`;
    const s = saleStats[key] ?? { sold: 0, pending: 0, hours: 0 };
    if (sold) { s.sold += 1; s.hours += Math.max(0.1, (Date.now() - entry.since) / 3600000); }
    else s.pending += 1;
    saleStats[key] = s;
    store("lotSales", saleStats);
  };

  try {
    const { conditions } = await open();
    opened = true;
    const mine = await sellTab(conditions);
    report.present = mine.length;
    const initial = new Set(mine);
    const own = new Set(mine.map((lot) => `${lot.object?.gid}:${lot.object?.quantity}:${lot.price}`));
    const sizes = (conditions.quantities ?? []).map(Number);
    const cap = Number(conditions.gbzx ?? conditions.fykr ?? 0);
    const capacity = Number.isInteger(cap) && cap > 0 && cap <= 2000 ? cap : places;
    const lots = [];
    let followed;

    // Les lots vendus ou retirés ne sont plus là.
    const here = new Set(mine.map((lot) => String(lot.object?.uid)));

    for (const uid of Object.keys(tracked)) {
      if (!here.has(uid)) {
        // Au bout de quatre semaines, le jeu rend un lot pas vendu.
        if (tracked[uid].item !== undefined && Date.now() - tracked[uid].since < EXPIRES) {
          onOutcome?.(tracked[uid].item, true);
          recordSale(tracked[uid], true);
        }

        delete tracked[uid];
      }
    }

    result.house = conditions.auctionHouseId;
    const regroup = () => regroupListings(mine, { conditions, sizes, tracked, own, floor, least, marketKey, onRegroup: (price) => {
      report.regrouped += 1;
      report.tax += Math.ceil(price * (conditions.taxPercentage ?? 0) / 100);
    } }, context);
    const regrouped = await regroup();
    for (const lot of initial) {
      if (!mine.includes(lot)) ignore("lot regroupé ou retiré");
    }
    if (!regrouped) {
      return { ...result, full: mine.length >= capacity, value: mine.reduce((sum, lot) => sum + Number(lot.price ?? 0), 0), regroupFailed: true };
    }

    for (const lot of mine) {
      const uid = String(lot.object?.uid);

      if (!initial.has(lot)) continue;
      if (context.stopping) { ignore("arrêt demandé"); continue; }
      if (!Object.prototype.hasOwnProperty.call(tracked, uid)) { ignore("annonce manuelle ou non suivie"); continue; }
      if (!(lotDate(tracked[uid]) <= olderThan)) { ignore("délai non atteint"); continue; }
      report.checked += 1;

      const item = Number(lot.object.gid);
      const size = Number(lot.object.quantity);
      const bid = await prices(item, followed);

      followed = item;

      if (bid === undefined) {
        ignore("prix indisponible");
        continue;
      }

      const entry = { item, since: lotDate(tracked[uid]), ...Object(tracked[uid]), date: Date.now() };

      onOutcome?.(item, false);
      recordSale({ ...entry, size }, false);

      const price = newPrice({ item, size, price: Number(lot.price) }, sizes,
        (bid.bidPriceForSeller?.minimalPrices ?? []).map(Number), Number(bid.averagePrice ?? 0), { floor, least, own });

      // Déjà au bon prix : revu dans deux jours.
      if (bid.bidPriceForSeller?.allIdentical !== true && entry.rolled !== true || price === undefined) {
        tracked[uid] = entry;
        if (bid.bidPriceForSeller?.allIdentical !== true && entry.rolled !== true) ignore("effets non comparables");
        else report.unchanged += 1;
        continue;
      }

      const tax = Math.ceil(price * (conditions.taxModificationPercentage ?? conditions.taxPercentage ?? 0) / 100);
      if ((character().kamas ?? 0) < tax) {
        botWarn(`progression : pas assez de kamas pour changer le prix de ${nameOf(item)}`);
        ignore("kamas insuffisants pour la taxe");
        continue;
      }

      const changed = wait((traffic) => traffic.type === "ExchangeBidHouseItemAddedEvent"
        && Number(traffic.payload?.item?.gid) === item
        && Number(traffic.payload?.item?.quantity) === size && Number(traffic.payload?.price) === price, { timeout: ANSWER });

      changed.catch(() => {});
      await sleep(between(2000, 4000));

      const answer = await because("taxe", "Taxes de changement de prix", async () => {
        await send("ExchangeObjectModifyPricedRequest", { gbwh: [{ objectUid: lot.object.uid, quantity: size, price }] });

        return changed.catch(() => undefined);
      });

      if (answer === undefined) {
        ignore("modification non confirmée");
        botWarn("progression : nouveau prix non confirmé pour " + nameOf(item));
        break;
      }

      delete tracked[uid];
      tracked[String(answer.payload.item.uid ?? uid)] = { ...entry, since: Date.now() };
      report.changed += 1;
      report.tax += tax;
      own.add([item, size, price].join(":"));
      botInfo("progression : " + size + " × " + nameOf(item) + " · ancien prix " + lot.price + " → nouveau prix " + price + " kamas");
      lot.price = price;
    }

    for (const stack of (items() ?? []).filter((stack) => stack.position === BAGS && stack.quantity > 0
      && wanted.includes(stack.itemId) && isSaleableStack(stack))) {
      if (context.stopping || !takes(conditions, stack.itemId)) {
        continue;
      }

      if (!levelFits(conditions, stack.itemId)) {
        result.low.push(stack.itemId);
        continue;
      }

      const bid = await prices(stack.itemId, followed);

      followed = stack.itemId;

      // Un objet qui a ses propres effets n'a pas de prix commun.
      if (bid?.bidPriceForSeller?.allIdentical === true || bid !== undefined && rolled.has(stack.itemId)) {
        lots.push(...lotsToSell(stack, sizes, (bid.bidPriceForSeller.minimalPrices ?? []).map(Number),
          Number(bid.averagePrice ?? 0), { floor, least, own, lotSize }));
      }
    }

    lots.sort((a, b) => b.size - a.size || b.price - a.price);

    result.value = mine.reduce((sum, lot) => sum + Number(lot.price ?? 0), 0);

    let room = capacity - mine.length;
    let poor = false;

    for (const { stack, size, price } of lots) {
      if (context.stopping) {
        break;
      }

      if (!isSaleableStack(stack)) continue;

      if (room <= 0) {
        result.full = true;
        break;
      }

      if ((character().kamas ?? 0) < Math.round(price * (conditions.taxPercentage ?? 0) / 100)) {
        // Un lot moins cher a une taxe plus basse.
        poor = true;
        continue;
      }

      // Comme le client, l'objet est choisi avant d'être mis en vente.
      if (followed !== stack.itemId) {
        await prices(stack.itemId, followed);
        followed = stack.itemId;
      }

      const before = itemCount(stack.itemId);
      const listing = await listStack(stack, size, price, tracked, rolled.has(stack.itemId), context, lotSize !== undefined);
      if (listing === undefined) {
        if (!isSaleableStack(stack)) continue;
        botWarn(`progression : vente de ${size} ${nameOf(stack.itemId)} non confirmée (${capacity - room}/${capacity} annonces relevées)`);
        if (lotSize !== undefined && !context.stopping && isSaleableStack(stack) && itemCount(stack.itemId) === before) {
          const current = await sellTab(conditions);
          const known = new Set(mine.map((lot) => String(lot.object?.uid)));
          result.unlisted = itemCount(stack.itemId) === before && !current.some((lot) =>
            !known.has(String(lot.object?.uid)) && Number(lot.object?.gid) === stack.itemId);
        }
        break;
      }

      mine.push(listing);
      result.listed += 1;
      report.tax += Math.ceil(price * (conditions.taxPercentage ?? 0) / 100);
      result.value += price;
      room -= 1;
    }

    if (result.listed > 0 && !context.stopping) {
      result.regroupFailed = !await regroup();
      result.value = mine.reduce((sum, lot) => sum + Number(lot.price ?? 0), 0);
      room = capacity - mine.length;
    }

    for (const item of context.stopping ? [] : lookups.slice(0, LOOKUPS)) {
      if (takes(conditions, item)) {
        const seen = await history(item, followed);

        followed = item;

        if (seen !== undefined) {
          onHistory(item, seen);
        }
      }
    }

    if (poor) {
      botWarn("progression : pas assez de kamas pour la taxe de certains lots, ils ne sont pas en vente");
    }

    result.full = room <= 0;
    if (result.full) {
      botInfo(`progression : hôtel de vente plein (${capacity - room}/${capacity} annonces)`);
    }
  } finally {
    const count = [...ignored.values()].reduce((sum, amount) => sum + amount, 0);
    const pending = (report.present ?? 0) - report.changed - report.unchanged - count;
    if (pending > 0) ignore("passage interrompu", pending);
    const reasons = [...ignored].map(([reason, amount]) => reason + " : " + amount).join(", ");
    botInfo("progression : bilan HDV · " + (report.present ?? "nombre indisponible") + " annonces présentes, "
      + report.checked + " vérifiées, " + report.changed + " modifiées, " + report.unchanged + " inchangées, "
      + (count + Math.max(0, pending)) + " ignorées" + (reasons ? " (" + reasons + ")" : "") + ", "
      + (result.listed + report.regrouped) + " nouveaux lots, taxes estimées " + report.tax + " kamas");
    if (opened) await close();
    else await send("DialogLeaveRequest", {}).catch(() => {});
  }

  return result;
}

async function listStack(stack, size, price, tracked, rolled, context, diagnose = false) {
  if (!isSaleableStack(stack)) return undefined;
  await sleep(between(2000, 4000));
  if (context.stopping) return undefined;
  const added = wait((traffic) => traffic.type === "ExchangeBidHouseItemAddedEvent"
    && Number(traffic.payload?.item?.gid) === stack.itemId
    && Number(traffic.payload?.item?.quantity) === size, { timeout: ANSWER });
  added.catch(() => {});
  let refusal;
  const listener = on("TextInformationEvent", (traffic) => {
    if (traffic.payload?.messageType === "TEXT_INFORMATION_ERROR"
      && (diagnose || Number(traffic.payload.messageId) === NON_EXCHANGEABLE)) refusal = traffic.payload;
  });
  const objectError = diagnose ? on("ObjectErrorEvent", (traffic) => {
    refusal ??= traffic.payload;
  }) : undefined;
  let answer;
  try {
    if (diagnose) botInfo(`progression : essai de vente de ${size} ${nameOf(stack.itemId)} pour ${price} kamas`);
    answer = await because("taxe", "Taxes de mise en vente", async () => {
      await send("ExchangeObjectMovePricedRequest", { objectUid: stack.uid, quantity: size, price });
      return added.catch(() => undefined);
    });
  } finally {
    if (listener !== undefined) off(listener);
    if (objectError !== undefined) off(objectError);
  }
  if (answer === undefined && refusal !== undefined) {
    if (Number(refusal.messageId) === NON_EXCHANGEABLE) {
      store("tradeRefused", { ...(load("tradeRefused") ?? {}), [stack.uid]: stack.itemId });
    }
    if (refusal.messageId === undefined) {
      botWarn(`progression : l’hôtel de vente a renvoyé une erreur d’objet (${refusal.reason ?? "code inconnu"})`);
    } else {
      const id = Number(refusal.messageId);
      const { rows } = await query("SELECT text_id FROM info_messages WHERE type_id = 1 AND message_id = ?", [id]);
      let detail = rows.length > 0 ? text(Number(rows[0][0])) : undefined;
      (refusal.parameters ?? []).forEach((value, index) => {
        detail = detail?.replaceAll(`%${index + 1}`, String(value));
      });
      botWarn(`progression : l’hôtel de vente a refusé le lot : ${detail ?? "erreur du jeu"} (${id})`);
    }
  }
  const item = answer?.payload?.item;
  if (item?.uid === undefined) return undefined;
  tracked[String(item.uid)] = { item: stack.itemId, size, date: Date.now(), since: Date.now(), rolled };
  addHistory("vente", (total) => `Mis en vente ${total} ${nameOf(stack.itemId)}`, { key: String(stack.itemId), count: size });
  botInfo(`progression : en vente : ${size} ${nameOf(stack.itemId)} pour ${price} kamas`);
  return { object: item, price };
}

export function regroupCandidates(mine, sizes) {
  const groups = new Map();
  for (const lot of mine) {
    const key = `${lot.object.gid}:${lot.object.quantity}`;
    const group = groups.get(key) ?? [];
    group.push(lot);
    groups.set(key, group);
  }
  const candidates = [];
  for (const [source, target] of [[10, 100], [1, 100], [1, 10]]) {
    if (!sizes.includes(target)) continue;
    for (const lots of groups.values()) {
      if (Number(lots[0].object.quantity) !== source || lots.length < target / source) continue;
      candidates.push({ item: Number(lots[0].object.gid), size: target,
        lots: [...lots].sort((a, b) => Number(b.price) - Number(a.price)).slice(0, target / source) });
    }
  }
  return candidates;
}

async function regroupListings(mine, { conditions, sizes, tracked, own, floor, least, marketKey, onRegroup }, context) {
  const pending = load("regroupAuctions") ?? {};
  const save = (entry) => {
    if (entry === undefined) delete pending[marketKey];
    else pending[marketKey] = entry;
    store("regroupAuctions", pending);
  };
  const blocked = new Set();
  let followed;
  while (!context.stopping) {
    const leftover = pending[marketKey];
    const next = leftover ?? regroupCandidates(mine.filter((lot) => tracked[String(lot.object?.uid)]), sizes)
      .find((group) => !blocked.has(group.item));
    if (next === undefined) return true;
    const item = Number(next.item);
    const bid = await prices(item, followed);
    followed = item;
    const pricesBySize = (bid?.bidPriceForSeller?.minimalPrices ?? []).map(Number);
    const average = Number(bid?.averagePrice ?? 0);
    const quantity = leftover ? Math.min(leftover.quantity, itemCount(item) ?? 0) : next.size;
    const plan = bid?.bidPriceForSeller?.allIdentical === true && average > 0
      ? lotsToSell({ itemId: item, quantity }, sizes, pricesBySize, average, { floor, least, own }) : [];
    const quote = plan[0];
    if (!quote || !leftover && quote.size !== next.size
      || (character().kamas ?? 0) < Math.ceil(quote.price * (conditions.taxPercentage ?? 0) / 100)) {
      if (leftover) return false;
      blocked.add(item);
      continue;
    }
    let returned = leftover?.quantity ?? 0;
    for (const lot of next.lots ?? []) {
      if (context.stopping) return false;
      const uid = lot.object.uid;
      const count = Number(lot.object.quantity);
      const before = itemCount(item) ?? 0;
      await send("ExchangeObjectMoveRequest", { objectUid: uid, quantity: -count });
      for (let checks = 0; checks < 20 && (itemCount(item) ?? 0) < before + count; checks += 1) {
        await sleep(250);
      }
      if ((itemCount(item) ?? 0) < before + count) {
        botWarn(`progression : retrait d’une annonce de ${nameOf(item)} non confirmé, regroupement suspendu`);
        return false;
      }
      mine.splice(mine.indexOf(lot), 1);
      delete tracked[String(uid)];
      returned += count;
      save({ item, quantity: returned });
      await sleep(between(350, 600));
    }
    const stack = (items() ?? []).find((entry) => entry.position === BAGS && entry.itemId === item && entry.quantity >= quote.size);
    if (stack === undefined) return false;
    const listing = await listStack(stack, quote.size, quote.price, tracked, false, context);
    if (listing === undefined) return false;
    mine.push(listing);
    onRegroup(quote.price);
    own.add(`${item}:${quote.size}:${quote.price}`);
    save(returned > quote.size ? { item, quantity: returned - quote.size } : undefined);
    botInfo(`progression : annonces de ${nameOf(item)} regroupées en lot de ${quote.size}`);
  }
  return false;
}

// Les nouvelles annonces remplissent les lots de 100, puis 10, puis 1.
export function lotsToSell(stack, sizes, cheapest, average, { floor, least, own = new Set(), lotSize }) {
  const lots = [];
  let left = stack.quantity;
  for (const size of lotSize === undefined ? [100, 10, 1] : [lotSize]) {
    const index = sizes.indexOf(size);
    if (index < 0 || left < size) continue;
    const lowest = cheapest[index] ?? 0;
    const mine = own.has(`${stack.itemId}:${size}:${lowest}`);
    const market = lowest > 0 ? lowest - (mine ? 0 : 1) : Math.round(average * size);
    const price = Math.max(market, Math.ceil(average * size * floor / 100));

    if (!(size > 0) || price < least * size || price < 1) {
      continue;
    }

    for (; left >= size; left -= size) lots.push({ stack, size, price });
  }

  return lots;
}

// 0.10.0 ne gardait que la date.
export function lotDate(entry) {
  return typeof entry === "number" ? entry : entry?.date;
}

// Le nouveau prix d'un lot resté en vente : 1 kama sous un moins cher que lui,
// undefined s'il est déjà le moins cher ou si le marché est trop bas.
export function newPrice({ item, size, price }, sizes, cheapest, average, { floor, least, own = new Set() }) {
  const lowest = cheapest[sizes.indexOf(size)] ?? 0;

  if (lowest <= 0 || lowest >= price) {
    return undefined;
  }

  const next = Math.max(lowest - (own.has(`${item}:${size}:${lowest}`) ? 0 : 1), Math.ceil(average * size * floor / 100));

  return next < price && next >= Math.max(1, least * size) ? next : undefined;
}

async function sellTab(conditions) {
  await sleep(between(700, 1100));

  const started = wait("ExchangeBidSellerStartedEvent", { timeout: ANSWER });

  started.catch(() => {});
  await send("InventoryUpdateMergedInventoryTypeRequest", { mergedInventoryType: "MERGED_INVENTORY_TYPE_BID_HOUSE" });
  await send("NpcGenericActionRequest", {
    npcActionId: SELL_TAB, npcId: conditions.npcContextualId ?? -1, npcMapId: currentMap().mapId,
  });

  return (await started).payload?.objects ?? [];
}

function takes(conditions, item) {
  return (conditions.types ?? []).map(Number).includes(Number(record("items", item)?.type_id));
}

function levelFits(conditions, item) {
  return !(conditions.maxItemLevel > 0) || Number(record("items", item)?.level ?? 0) <= conditions.maxItemLevel;
}

// L'historique des prix d'un objet, comme le client dans l'onglet de vente :
// [{ date, price, quantity }] par jour, undefined sans réponse.
async function history(item, followed) {
  await prices(item, followed);
  await sleep(between(1500, 3500));

  const answer = wait((traffic) => traffic.type === "ObjectAveragePricesHistoryEvent"
    && (traffic.payload?.dailyHistory ?? []).every((day) => Number(day.objectGid) === item), { timeout: ANSWER });

  answer.catch(() => {});
  await send("ObjectAveragePricesHistoryRequest", { objectGid: item });

  return (await answer.catch(() => undefined))?.payload?.dailyHistory?.map((day) => ({
    date: Date.parse(day.date), price: Number(day.averagePrice), quantity: Number(day.quantity),
  }));
}

// Les prix d'un objet, dans l'onglet de vente.
async function prices(item, followed) {
  const answer = wait((traffic) => traffic.type === "ExchangeBidPriceEvent"
    && Number(traffic.payload?.objectGid) === item, { timeout: ANSWER });

  answer.catch(() => {});
  await sleep(between(700, 1100));

  if (followed !== undefined && followed !== item) {
    await send("ExchangeBidHouseSearchRequest", { objectGid: followed, follow: false });
  }

  await send("ExchangeBidHouseSearchRequest", { objectGid: item, follow: true });
  await send("ExchangeBidHousePriceRequest", { objectGid: item });

  return (await answer.catch(() => undefined))?.payload;
}

async function open() {
  const counter = marketHere();

  if (counter === undefined) {
    throw new Error("pas d'hôtel de vente ici");
  }

  const opened = wait("ExchangeBidBuyerStartedEvent", { timeout: OPENING });

  opened.catch(() => {});
  await useElement(counter.id, { skill: COUNTER });

  const conditions = (await step(opened, `le comptoir de la carte ${currentMap()?.mapId} ne s'est pas ouvert`)).payload?.sellingConditions ?? {};
  const level = Number(conditions.maxItemLevel ?? 0);

  store("marketLevels", { ...(load("marketLevels") ?? {}), [String(currentMap().mapId)]: level > 0 ? level : 100000 });

  return { conditions };
}

// Toutes les annonces d'un objet, aucune s'il n'est pas en vente.
async function listingsOf(item, window) {
  const type = Number(record("items", item)?.type_id);

  if (type !== window.type) {
    const list = wait((traffic) => traffic.type === "ExchangeTypesExchangerDescriptionForUserEvent"
      && Number(traffic.payload?.objectType) === type, { timeout: LISTING_ANSWER });

    list.catch(() => {});
    await sleep(between(1500, 4000));
    await send("ExchangeBidHouseTypeRequest", { typeId: type, follow: true });
    const category = await list.catch(() => undefined);

    if (category === undefined) {
      botWarn(`progression : l'hôtel de vente n'a pas confirmé la catégorie ${type}, je cherche directement l'objet ${item}`);
    }

    window.onSale = new Set((category?.payload?.typeDescription ?? []).map(Number));
    window.type = type;
  }

  // La liste de catégorie n'est qu'un index. La réponse complète à une
  // recherche est ExchangeTypesItemsExchangerDescriptionForUserEvent ; une
  // mise à jour d'une ligne suivie n'est pas une nouvelle réponse.
  const lots = wait((traffic) => Number(traffic.payload?.objectGid) === item
    && traffic.type === "ExchangeTypesItemsExchangerDescriptionForUserEvent", { timeout: LISTING_ANSWER });

  lots.catch(() => {});
  await sleep(between(1200, 2500));

  if (window.followed !== undefined && window.followed !== item) {
    await send("ExchangeBidHouseSearchRequest", { objectGid: window.followed, follow: false });
  }

  window.followed = item;
  await send("ExchangeBidHouseSearchRequest", { objectGid: item, follow: true });

  const answer = await step(lots, `pas d'annonces reçues pour ${nameOf(item)}`);

  return answer.payload?.itemDescriptions ?? [];
}

// Les prix d'un objet dont tous les lots sont identiques, undefined sinon ou
// s'il n'est pas en vente.
async function look(item, window) {
  // Le serveur répond à la première recherche, mais pas toujours à une
  // seconde recherche identique tant que cet objet est déjà suivi. La phase
  // d'achat réutilise donc l'annonce lue pendant la préparation.
  if (window.followed === item && window.currentListing?.item === item) {
    const { uid, prices } = window.currentListing;

    return { uid, prices: window.listings.get(uid) ?? prices };
  }

  const found = await listingsOf(item, window);
  const listed = found.find((one) => one.objectUid !== undefined && (one.prices ?? []).some((price) => Number(price) > 0));

  if (listed === undefined) {
    return undefined;
  }

  const uid = listed.objectUid;
  const prices = (listed.prices ?? []).map(Number);

  window.listings.set(uid, prices);
  window.currentListing = { item, uid, prices };

  return { uid, prices };
}

async function buyLot(uid, { size, price }) {
  const answer = wait((traffic) => traffic.type === "ExchangeBidHouseBuyResultEvent"
    && Number(traffic.payload?.objectUid) === Number(uid), { timeout: ANSWER });

  answer.catch(() => {});
  await sleep(between(1500, 3000));
  await send("ExchangeBidHouseBuyRequest", { objectUid: uid, price, quantity: size });

  const bought = (await answer.catch(() => undefined))?.payload?.bought === true;

  // Le temps que les kamas et les sacs suivent.
  await sleep(800);

  return bought;
}

async function close() {
  const closed = wait("ExchangeLeaveEvent", { timeout: ANSWER });

  closed.catch(() => {});
  await sleep(between(400, 1000));
  await send("DialogLeaveRequest", {});
  await closed.catch(() => {});
}

function nameOf(item) {
  return text(record("items", item)?.name_id ?? 0) ?? `objet ${item}`;
}

function between(min, max) {
  return min + Math.floor(Math.random() * (max - min));
}
