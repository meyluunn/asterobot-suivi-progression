// Ce que montre la fenêtre « Suivi du bot » du Mac : le script l'écrit dans la
// mémoire du bot, et la fenêtre la lit. La clé ne commence pas par
// « progression/ » : la tâche de sauvegarde ferait sinon une copie à chaque
// changement. Rien ici ne doit pouvoir arrêter le script.

import { botWarn, currentMap, memory } from "asterobot:bot";
import { character } from "asterobot:character";
import { state as fightState } from "asterobot:fight";
import { record, text } from "asterobot:gamedata";
import { values } from "asterobot:parameters";
import { on } from "asterobot:protocol";
import { sleep } from "asterobot:timers";
import { trip } from "asterobot:movement";

import { items } from "./bags.js";
import { owned } from "./bank.js";
import { breed, breedId } from "./breed.js";
import { seeLevel } from "./progress.js";
import { purchased } from "./purchases.js";

const KEY = "progression-vue/etat";
const PART = "progression-vue";

// Entre deux écritures, et au plus sans rien de neuf : la fenêtre sait ainsi
// que le script vit. En millisecondes.
const EVERY = 2000;
const ALIVE = 10000;

const HISTORY = 60;

// Ce que le bot n'arrive pas à faire, pour la fenêtre : gardé tant que le
// personnage est suivi, avec le nombre de fois. Une même raison redite dans
// ce délai ne compte pas une fois de plus. En millisecondes.
const NOTICES = 100;
const SAME_NOTICE = 30 * 60 * 1000;

// Deux actions pareilles à moins de ce temps d'écart font une seule ligne.
const TOGETHER = 10 * 60 * 1000;

const BAGS = 63;
// La mémoire compte les octets UTF-8 et ajoute un peu de sérialisation ; les
// noms français prennent souvent plus d'un octet par caractère.
const VIEW_BYTES = 52000;

const WITH_ITEM = /^(recolte\d+|fabrication|achat|vente)$/;

// Le personnage dont les données sont reprises.
let opened;
let name;
let xp;
let lastLevel;
let doing = "Démarrage";
// La salle de donjon où il est : { dungeon, number, total, boss, skipped, monsters }.
let room;
let goal = [];
let next = [];
let paths = [];
let female = false;
let history = [];
let notices = [];
let characteristics = [];
const wornEffects = new Map();

function rememberObjects(objects, replace = false) {
  if (replace) wornEffects.clear();
  for (const entry of objects ?? []) {
    const item = entry?.item;
    if (item?.uid !== undefined) wornEffects.set(item.uid, item.effects ?? []);
  }
}

export function followView() {
  on("CharacterSelectionEvent", (traffic) => quietly(() => {
    const basic = traffic.payload?.success?.character?.characterBasicInformation;

    if (typeof basic?.name !== "string") {
      return;
    }

    // Ce qui est gardé de ce personnage est relu une fois sa carte connue.
    if (opened !== undefined || basic.name !== name) {
      opened = undefined;
      history = [];
      notices = [];
      xp = undefined;
      lastLevel = undefined;
      characteristics = [];
      wornEffects.clear();
    }

    name = basic.name;
    female = basic.characterLook?.baseInformation?.gender === "FEMALE";
  }));

  on("CharacterCharacteristicsEvent", (traffic) => quietly(() => {
    const stats = traffic.payload?.stats ?? {};
    characteristics = (stats.characteristics ?? []).map((one) => {
      const data = record("characteristics", Number(one.characteristicId));
      const parts = one.detailed ?? one.usable ?? {};
      const total = one.value?.total ?? ["base", "additional", "objectsAndMountBonus", "alignmentGiftBonus", "temporary", "contextModification"].reduce((sum, key) => sum + Number(parts[key] ?? 0), 0);
      return { id: Number(one.characteristicId), name: text(data?.name_id ?? 0) ?? data?.keyword ?? `Caractéristique ${one.characteristicId}`,
        total: Number(total), base: Number(parts.base ?? 0), equipment: Number(parts.objectsAndMountBonus ?? 0), visible: data?.visible !== 0 };
    }).filter((one) => Number.isFinite(one.total));
    const told = {
      now: Number(stats.experience), floor: Number(stats.experienceLevelFloor), next: Number(stats.experienceNextLevelFloor),
    };

    if (Number.isFinite(told.now) && told.next > told.floor) {
      xp = told;
    }
  }));
  on("InventoryContentEvent", (traffic) => quietly(() => rememberObjects(traffic.payload?.objects, true)));
  on("ObjectAddedEvent", (traffic) => quietly(() => rememberObjects([traffic.payload?.object])));
  on("ObjectsAddedEvent", (traffic) => quietly(() => rememberObjects(traffic.payload?.objects)));
  on("ObjectDeletedEvent", (traffic) => quietly(() => wornEffects.delete(traffic.payload?.objectUid)));
}

// Reprend ce qui est gardé du personnage : chacun a ses données et son
// historique. Avant la 0.19.2, il n'y en avait que pour un seul.
function openCharacter(id) {
  const old = memory.get(`${KEY}/${id}`);
  const single = memory.get(KEY);
  const kept = old ?? (single !== undefined && single !== null && single.name === name ? single : undefined);
  const keptCharacteristics = memory.get(`${PART}/caracteristiques/${id}`) ?? kept?.characteristics;
  const keptGear = memory.get(`${PART}/equipement/${id}`) ?? kept?.gear;

  female = name === undefined ? kept?.female === true : female;
  name ??= kept?.name;
  xp ??= kept?.xp;
  if (characteristics.length === 0 && Array.isArray(keptCharacteristics)) characteristics = keptCharacteristics;
  if (wornEffects.size === 0 && Array.isArray(kept?.effectsByUid)) {
    for (const [uid, effects] of kept.effectsByUid) wornEffects.set(Number(uid), effects);
  }
  if (wornEffects.size === 0 && Array.isArray(keptGear)) {
    for (const stack of items() ?? []) {
      const old = keptGear.find((piece) => piece.slot === stack.position && piece.item === stack.itemId);
      if (old?.effects?.length) wornEffects.set(stack.uid, old.effects.map((effect) => ({
        action: effect.action, valueInt: Math.abs(effect.value),
      })));
    }
  }
  history = [...history, ...(Array.isArray(kept?.history) ? kept.history : [])].slice(0, HISTORY);
  const known = new Set(notices.map((notice) => notice.id));
  notices = [...notices, ...(Array.isArray(kept?.notices) ? kept.notices.filter((notice) => !known.has(notice.id)) : [])].slice(0, NOTICES);
  opened = id;

  if (kept !== undefined && kept === single) {
    memory.delete(KEY);
  }
}

// Écrit jusqu'à ce que ended() le dise. extra() ajoute les éléments joués.
export async function keepView(ended, extra) {
  let last = "";
  const lastParts = new Map();
  let written = 0;
  let problemAt = 0;

  while (!ended()) {
    try {
      const id = currentMap()?.characterId;

      if (id !== undefined) {
        if (opened !== String(id)) {
          openCharacter(String(id));
        }

        const whole = { id: opened, ...snapshot(), ...extra() };
        // Chaque valeur de la mémoire est limitée à 64 Kio. Les données
        // détaillées ont chacune leur clé, sans supprimer les anciens paliers.
        const { paths, gear, inventory, characteristics: stats, ...main } = whole;
        const parts = [
          [`${PART}/inventaire/${opened}`, inventory],
          [`${PART}/caracteristiques/${opened}`, stats],
          [`${PART}/equipement/${opened}`, gear],
          ...(paths ?? []).map((path, index) => [`${PART}/parcours/${opened}/${index}`, path]),
        ];
        for (const [key, value] of parts) {
          const serialized = JSON.stringify(value, (_key, item) => typeof item === "bigint" ? Number(item) : item);
          if (serialized !== lastParts.get(key)) {
            try {
              memory.set(key, JSON.parse(serialized));
              lastParts.set(key, serialized);
            } catch (error) {
              if (Date.now() - problemAt > 30000) {
                problemAt = Date.now();
                botWarn(`progression : détail de la fenêtre non actualisé (${key}) : ${error?.message ?? error}`);
              }
            }
          }
        }
        const shown = fitView(main);
        const now = JSON.stringify(shown, (_key, value) => typeof value === "bigint" ? Number(value) : value);

        if (now !== last || Date.now() - written >= ALIVE) {
          last = now;
          written = Date.now();
          memory.set(`${KEY}/${opened}`, { ...JSON.parse(now), updated: written });
        }
      }
    } catch (error) {
      if (Date.now() - problemAt > 30000) {
        problemAt = Date.now();
        botWarn(`progression : fenêtre de suivi non actualisée : ${error?.message ?? error}`);
      }
    }

    try {
      await sleep(EVERY);
    } catch {
      // Le script est arrêté.
      return;
    }
  }
}

// Une chose que le bot n'arrive pas à faire : kind (donjon, zone, objet,
// trajet, zaap, fabrication, achat, blocage, arrêt), subject (quoi), reason
// (ce qui bloque). Écrite tout de suite, pour rester même si le script s'arrête.
export function addNotice(kind, subject, reason) {
  quietly(() => {
    const id = `${kind}|${subject}`;
    const now = Date.now();
    const old = notices.find((notice) => notice.id === id);

    if (old !== undefined && old.reason === reason && now - old.last < SAME_NOTICE) {
      return;
    }

    notices = [
      { id, kind, subject, reason, first: old?.first ?? now, last: now, count: (old?.count ?? 0) + 1 },
      ...notices.filter((notice) => notice.id !== id),
    ].slice(0, NOTICES);

    const at = opened ?? currentMap()?.characterId;

    if (at !== undefined) {
      const shown = memory.get(`${KEY}/${at}`);

      if (shown !== undefined && shown !== null) {
        memory.set(`${KEY}/${at}`, fitView({ ...shown, notices, updated: now }));
      }
    }
  });
}

// Ce que le bot fait, en dehors des combats.
// what : un texte, ou une fonction relue à chaque écriture (une vie qui
// remonte, par exemple).
export function showDoing(what) {
  doing = what;
}

function fitView(shown) {
  const fitted = { ...shown, history: [...(shown.history ?? [])], notices: [...(shown.notices ?? [])] };
  delete fitted.effectsByUid;
  const size = () => utf8Bytes(JSON.stringify(fitted, (_key, value) => typeof value === "bigint" ? Number(value) : value));
  while (size() > VIEW_BYTES && fitted.history.length > 10) fitted.history.pop();
  while (size() > VIEW_BYTES && fitted.notices.length > 10) fitted.notices.pop();
  return fitted;
}

function utf8Bytes(value) {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

// La salle de donjon où se trouve le personnage, undefined hors donjon.
export function showRoom(shown) {
  room = shown;
}

export function currentRoom() {
  return room;
}

function roomTitle() {
  if (room === undefined) {
    return undefined;
  }

  const where = `salle ${room.number} sur ${room.total}`;

  return room.boss ? `Salle du boss (${where})` : `${where[0].toUpperCase()}${where.slice(1)}`;
}

function roomStep() {
  if (room === undefined) {
    return [];
  }

  const detail = [
    room.dungeon,
    room.skipped ? "boss évité : il n'est pas l'objectif, je ressors avant lui" : undefined,
    room.monsters?.length > 0 ? `groupe : ${room.monsters.join(", ")}` : undefined,
  ].filter(Boolean).join(" · ");

  return [{ title: roomTitle(), kind: "donjon", detail }];
}

export function currentDoing() {
  return doing;
}

// L'objectif, du plus grand au plus proche : { title, kind, item, read }.
// read() rend { have, need } pour la barre.
export function showGoal(steps) {
  goal = steps;
  quietly(() => {
    const id = currentMap()?.characterId;
    if (id !== undefined) {
      memory.set(`${PART}/objectif/${id}`, steps.map(({ read, ...step }) => ({ ...step, ...read?.() })));
    }
  });
}

export function currentGoals() {
  return goal;
}

export function restoreGoal() {
  if (goal.length > 0) return;
  const id = currentMap()?.characterId;
  const saved = id === undefined ? undefined : quietly(() => memory.get(`${PART}/objectif/${id}`));
  if (Array.isArray(saved)) goal = saved;
}

// Ce qui vient ensuite : { title, detail, kind, item }.
export function showNext(plans) {
  next = plans;
}

// Le parcours des stuffs de chaque élément (tierPath).
export function showPaths(told) {
  paths = told;
}

// Une action faite. Avec une quantité, les actions pareilles qui se suivent
// sont additionnées : label(quantité) donne alors le texte.
export function addHistory(kind, label, { key, count = 1, item } = {}) {
  quietly(() => {
    const now = Date.now();
    const same = history[0];

    if (key !== undefined && same?.key === key && same.kind === kind && now - same.date < TOGETHER) {
      const total = same.count + count;

      history = [{ ...same, date: now, count: total, text: label(total) }, ...history.slice(1)];

      return;
    }

    // Dans ces genres, la clé est l'objet.
    const about = item ?? (WITH_ITEM.test(kind) ? Number(key) : undefined);
    const line = { kind, date: now, icon: iconOf(about), text: typeof label === "function" ? label(count) : label };

    history = [key === undefined ? line : { ...line, key, count }, ...history].slice(0, HISTORY);
  });
}

function snapshot() {
  const outside = character();
  const { level, kamas, weight, maxWeight } = outside;
  const fight = fightState();
  const fighting = outside.inFight === true || fight !== undefined;
  // La fiche du personnage n’intègre pas les dégâts ni l’érosion pendant le combat.
  // Pendant le placement, la ligne reste vide jusqu’à la réception du combattant.
  const health = fighting ? fight?.fighters.find((one) => one.id === fight.characterId) : outside;
  const life = health?.maxLife > 0 ? health.life : undefined;
  const maxLife = health?.maxLife > 0 ? health.maxLife : undefined;

  seeLevel(level);

  if (lastLevel !== undefined && level > lastLevel) {
    addHistory("niveau", `Niveau ${level} atteint`);
  }

  lastLevel = level ?? lastLevel;

  const map = record("maps_information", Number(currentMap()?.mapId ?? 0));
  const zone = record("sub_areas", map?.sub_area_id ?? -1);

  return {
    format: 1,
    name,
    breed: breed()?.name,
    breedId: breedId(),
    female,
    level,
    xp,
    kamas,
    life,
    maxLife,
    weight,
    maxWeight,
    zone: zone === undefined ? undefined : text(zone.name_id),
    mapX: map?.pos_x == null ? undefined : Number(map.pos_x),
    mapY: map?.pos_y == null ? undefined : Number(map.pos_y),
    room: roomTitle(),
    fighting,
    doing: fighting ? (room === undefined ? fightText(fight) : `${roomTitle()} : ${fightText(fight)}`) : activityText(),
    goal: [...goal, ...roomStep()].map(({ read, ...step }) => ({ ...withIcon(step), ...quietly(() => read?.()) })),
    next: next.map(withIcon),
    paths: paths.map((path) => ({ ...path,
      pieces: path.pieces.map((piece) => ({ ...withIcon(piece), have: owned(piece.item) > 0 || purchased(piece.item) })),
      details: path.details?.map((one) => ({ ...one,
        pieces: one.pieces.map((piece) => ({ ...withIcon(piece), have: owned(piece.item) > 0 || purchased(piece.item) })),
      })),
    })),
    history,
    notices,
    gear: gear(),
    inventory: inventory(),
    characteristics,
  };
}

function activityText() {
  const moving = quietly(() => trip());
  if (moving?.state === "travelling") {
    const target = record("maps_information", Number(moving.mapId));
    const x = target?.pos_x, y = target?.pos_y;
    const where = x != null && y != null && Number.isFinite(Number(x)) && Number.isFinite(Number(y))
      ? `[${Number(x)},${Number(y)}]` : `carte ${String(moving.mapId)}`;
    const reason = typeof doing === "function" ? quietly(doing) : doing;
    const progress = moving.legs?.length > 0 ? ` · étape ${Math.min(Number(moving.leg ?? 0) + 1, moving.legs.length)}/${moving.legs.length}` : "";
    if (reason?.startsWith("Se déplace vers ")) return `${reason}${progress}`;
    return `Se déplace vers ${where}${progress}${reason && !reason.startsWith("Se déplace") ? ` · ${reason}` : ""}`;
  }
  if (moving?.state === "fighting") return fightText();
  return typeof doing === "function" ? quietly(doing) ?? "Se repose" : doing;
}

function fightText(fight = fightState()) {
  const enemies = (fight?.fighters ?? []).filter((fighter) => !fighter.ally && fighter.kind === "creature" && fighter.summonerId === undefined);
  const alive = enemies.filter((fighter) => fighter.alive).length;

  if (enemies.length === 0) {
    return `En combat${fight?.round > 0 ? `, tour ${fight.round}` : " · placement"}`;
  }

  return `En combat : ${alive} ennemi${alive > 1 ? "s" : ""} sur ${enemies.length}${fight.round > 0 ? `, tour ${fight.round}` : ""}`;
}

function gear() {
  return (items() ?? []).filter((stack) => stack.position >= 0 && stack.position <= 15 && stack.position !== BAGS)
    .sort((a, b) => a.position - b.position)
    .map((stack) => {
      const data = record("items", stack.itemId);

      return { slot: stack.position, item: stack.itemId, icon: iconOf(stack.itemId), name: text(data?.name_id ?? 0) ?? `objet ${stack.itemId}`, level: Number(data?.level ?? 0), effects: effectsOf(stack.uid) };
    });
}

function effectsOf(uid) {
  return (wornEffects.get(uid) ?? []).map((effect) => {
    const data = record("effects", Number(effect.action));
    const stat = Number(data?.characteristic ?? 0) > 0 ? record("characteristics", Number(data.characteristic)) : undefined;
    const value = effect.valueInt ?? effect.minMax?.min ?? effect.dice?.const ?? 0;
    const max = effect.minMax?.max;
    const description = text(data?.description_id ?? 0) ?? "";
    const sign = description.startsWith("-") ? -1 : 1;
    const label = description.replace(/\{\{[^}]*\}\}/g, "").replace(/#\d/g, "").replace(/^[-+\s]+/, "").trim();
    return { name: text(stat?.name_id ?? 0) ?? (label || `Effet ${effect.action}`),
      value: sign * Number(value), max: max === undefined ? undefined : sign * Number(max), action: Number(effect.action) };
  });
}

function inventory() {
  return (items() ?? []).filter((stack) => stack.position === BAGS).map((stack) => {
    const data = record("items", stack.itemId);
    const type = record("item_types", Number(data?.type_id ?? -1));
    return { uid: stack.uid, item: stack.itemId, icon: iconOf(stack.itemId), name: text(data?.name_id ?? 0) ?? `Objet ${stack.itemId}`,
      quantity: stack.quantity, level: Number(data?.level ?? 0), category: Number(type?.category_id ?? -1), type: text(type?.name_id ?? 0) ?? "Autre" };
  }).sort((a, b) => a.category - b.category || a.name.localeCompare(b.name, "fr"));
}

// Le numéro de l'image d'un objet, dans les fichiers du jeu.
export function iconOf(item) {
  const icon = Number(item > 0 ? record("items", item)?.icon_id ?? 0 : 0);

  return icon > 0 ? icon : undefined;
}

function withIcon(shown) {
  return { ...shown, icon: iconOf(shown.item) };
}

export function viewOn() {
  return values.fenetre === true;
}

function quietly(run) {
  try {
    return run();
  } catch {
    // La fenêtre montrera un peu moins de choses.
    return undefined;
  }
}
