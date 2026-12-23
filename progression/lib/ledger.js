// Le journal des kamas, pour la fenêtre du Mac : ce qui en rapporte et ce qui
// en coûte. Il part du solde du personnage, car les kamas d'un combat ne sont
// annoncés par aucun message de solde : les messages disent seulement d'où
// vient un changement. Les échanges avec la banque n'y sont pas : une vente
// compte quand elle est faite, pas quand ses kamas sortent de la banque.
//
// La mémoire du bot n'en garde que le plus récent : la tâche du Mac le range
// dans des fichiers. La clé n'est pas sous « progression/ », pour ne pas être
// aussi dans chaque copie de sauvegarde.

import { currentMap, memory } from "asterobot:bot";
import { character } from "asterobot:character";
import { record, text } from "asterobot:gamedata";
import { on } from "asterobot:protocol";
import { sleep } from "asterobot:timers";

const KEY = "progression-kamas";

const EVERY = 2000;
const HOUR = 3600 * 1000;

// Ce qui reste en mémoire : un jour, et pas plus de tant de lignes.
const KEPT = 24 * HOUR;
const MOST = 250;

// Le temps laissé aux messages pour expliquer un changement du solde, celui
// pendant lequel ils comptent, et celui d'un paiement en retard.
const CALM = 3000;
const VALID = 60000;
const LATE = 5000;
const FEE = 15000;

// Les ventes annoncées par le jeu : en direct, puis avec le nom seul. Leurs
// valeurs sont les kamas, puis l'objet en 2 et la quantité en 3.
const SOLD = [65, 73];
const CHEAP = 66;

// Seulement avec la fenêtre.
let active = false;
let opened;
let book;
let seen;
let changedAt = 0;
let cause;
let late;
let expected = [];
let early = [];
let storageAt = 0;

export function followLedger() {
  active = true;

  on("CharacterSelectionEvent", () => quietly(() => {
    opened = undefined;
    expected = [];
    early = [];
    late = undefined;
  }));

  on("FightEndEvent", (traffic) => quietly(() => {
    const me = String(currentMap()?.characterId);
    const mine = (traffic.payload?.results ?? []).find((one) => String(one.fighterListEntry?.fighterId) === me);
    const kamas = Number(mine?.rewards?.kamas ?? 0);

    if (kamas > 0) {
      expected.push({ kind: "combat", label: `Combats à ${zoneName()}`, amount: kamas, date: Date.now() });
    }
  }));

  on("TextInformationEvent", (traffic) => quietly(() => {
    const { messageType, messageId, parameters = [] } = traffic.payload ?? {};
    const id = Number(messageId);
    const amount = Number(parameters[0]);

    if (messageType !== "TEXT_INFORMATION_MESSAGE" || !(amount > 0)) {
      return;
    }

    if (SOLD.includes(id)) {
      const item = Number(parameters[2]);
      const count = Number(parameters[3]);

      sold(amount, `Vendu ${itemName(item)}`, item, count > 0 ? count : 1);
    } else if (id === CHEAP) {
      sold(amount, "Vendu à la milice", undefined, 1);
    }
  }));

  on("StorageInventoryContentEvent", (traffic) => quietly(() => {
    storageAt = Date.now();
    vaultIs(Number(traffic.payload?.kamas ?? 0), false);
  }));

  on("StorageKamasUpdateEvent", (traffic) => quietly(() => {
    vaultIs(Number(traffic.payload?.kamas ?? 0), true);
  }));
}

// Suit le solde jusqu'à ce que ended() le dise.
export async function keepLedger(ended) {
  while (!ended()) {
    quietly(() => {
      if (ready()) {
        look();
      }
    });

    try {
      await sleep(EVERY);
    } catch {
      return;
    }
  }
}

// Fait ce que fait act() en notant les kamas qui bougent dans cette catégorie.
export async function because(kind, label, act, item) {
  if (!active) {
    return act();
  }

  quietly(() => {
    if (ready()) {
      settle();
    }
  });

  cause = { kind, label, item };

  try {
    return await act();
  } finally {
    quietly(() => {
      const now = cause;

      cause = undefined;

      if (ready() && !settle(now)) {
        // Le solde peut suivre un peu après.
        late = { ...now, until: Date.now() + LATE };
      }
    });
  }
}

function sold(amount, label, item, count) {
  const sale = () => {
    add("vente", label, amount, { item, count });

    if (book.vault !== undefined) {
      book.vault += amount;
    }

    save();
  };

  // Les ventes faites hors ligne sont annoncées avant que la carte soit connue.
  if (ready()) {
    sale();
  } else {
    early.push(sale);
  }
}

// Ce que la banque contient. Pendant qu'elle est ouverte, un changement est un
// échange avec le personnage. Entre deux ouvertures, ce sont des ventes qui
// n'ont pas été annoncées, ou des kamas pris sans le bot.
function vaultIs(kamas, exchange) {
  if (!ready() || !Number.isFinite(kamas)) {
    return;
  }

  const moved = book.vault === undefined ? 0 : kamas - book.vault;

  book.vault = kamas;

  if (moved !== 0 && exchange) {
    expected.push({ amount: -moved, date: Date.now() });
  } else if (moved > 0) {
    add("vente", "Ventes vues à la banque", moved);
  } else if (moved < 0) {
    add("arret", "Pris à la banque sans le bot", moved);
  }

  save();
}

// Le journal du personnage en jeu. Faux tant que son solde n'est pas connu.
function ready() {
  const id = currentMap()?.characterId;
  const kamas = character().kamas;

  if (id === undefined || kamas === undefined) {
    return false;
  }

  if (opened !== String(id)) {
    const old = memory.get(`${KEY}/${id}`);

    opened = String(id);
    book = old?.format === 1
      ? { ...old, ops: [...old.ops] }
      : { format: 1, tag: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, next: 0, balance: kamas, ops: [] };
    seen = kamas;
    changedAt = 0;

    if (kamas !== book.balance) {
      add("arret", "Pendant l'arrêt du bot", kamas - book.balance);
      book.balance = kamas;
    }

    early.splice(0).forEach((sale) => sale());
    save();
  }

  return true;
}

function look() {
  const kamas = character().kamas;

  if (kamas !== seen) {
    seen = kamas;
    changedAt = Date.now();
  }

  expected = expected.filter((one) => Date.now() - one.date < VALID);

  if (cause === undefined && kamas !== book.balance && Date.now() - changedAt >= CALM) {
    settle();
  }
}

// Note tout ce qui a changé depuis la dernière fois, et dit s'il y en avait.
function settle(now) {
  const kamas = character().kamas;
  let left = kamas - book.balance;

  if (left === 0) {
    return false;
  }

  const total = expected.reduce((sum, one) => sum + one.amount, 0);
  const fee = Date.now() - storageAt < FEE;

  // Tout s'explique ; sinon, ce qui rentre dans le changement. Des frais de
  // banque peuvent rendre un échange plus petit que prévu.
  const used = total === left
    ? expected
    : expected.filter((one) => {
      const fits = Math.sign(one.amount) === Math.sign(left) && Math.abs(one.amount) <= Math.abs(left)
        || one.kind === undefined && fee;

      if (fits) {
        left -= one.amount;
      }

      return fits;
    });

  if (total === left && used === expected) {
    left = 0;
  }

  for (const { kind, label, amount } of used) {
    if (kind !== undefined) {
      add(kind, label, amount);
    }
  }

  expected = expected.filter((one) => !used.includes(one));

  if (left !== 0) {
    const why = now ?? (late !== undefined && late.until >= Date.now() ? late : undefined);

    if (why !== undefined) {
      add(why.kind, why.label, left, { item: why.item });
    } else if (left < 0 && fee) {
      add("banque", "Frais de banque", left);
    } else {
      add("autre", left > 0 ? "Autres gains" : "Autres dépenses", left);
    }
  }

  late = undefined;
  book.balance = kamas;
  seen = kamas;
  save();

  return true;
}

// Les mouvements pareils d'une même heure font une seule ligne.
function add(kind, label, amount, { item, count = 1 } = {}) {
  const date = Date.now();
  const hour = Math.floor(date / HOUR) * HOUR;
  const same = book.ops.findIndex((one) => one.hour === hour && one.kind === kind && one.label === label
    && Math.sign(one.amount) === Math.sign(amount));

  if (same >= 0) {
    const old = book.ops[same];

    book.ops[same] = { ...old, date, amount: old.amount + amount, count: old.count + count };

    return;
  }

  const icon = Number(item > 0 ? record("items", item)?.icon_id ?? 0 : 0);

  book.ops.push({
    id: `${book.tag}-${book.next}`, hour, date, kind, label, amount, count, ...(icon > 0 ? { icon } : {}),
  });
  book.next += 1;
}

function save() {
  book.ops = book.ops.filter((one) => Date.now() - one.date < KEPT).slice(-MOST);
  memory.set(`${KEY}/${opened}`, { ...book, updated: Date.now() });
}

function zoneName() {
  const zone = record("sub_areas", record("maps_information", Number(currentMap()?.mapId ?? 0))?.sub_area_id ?? -1);

  return text(zone?.name_id ?? 0) ?? "un endroit inconnu";
}

function itemName(item) {
  return (item > 0 ? text(record("items", item)?.name_id ?? 0) : undefined) ?? "un objet";
}

// Une erreur ici ne doit jamais arrêter le script.
function quietly(act) {
  try {
    return act();
  } catch {
    return undefined;
  }
}
