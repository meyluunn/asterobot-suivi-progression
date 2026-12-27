// La boucle de farm : choisir une zone, la parcourir, recommencer.

import { botInfo, botWarn, currentMap, onStopRequest } from "asterobot:bot";
import { raise } from "asterobot:alarms";
import { character, jobLevel } from "asterobot:character";
import { query, text, record } from "asterobot:gamedata";
import { changeMap, route, useElement } from "asterobot:movement";
import { distance } from "asterobot:pathfinding";
import { state as fightState } from "asterobot:fight";
import { values } from "asterobot:parameters";
import { sleep } from "asterobot:timers";
import { send } from "asterobot:protocol";
import {
  bagsAbove, connect, equip, findMaps,
  lifeBelow, mapInfo, nearest, rest, travel, withdraw,
} from "@asterobot:base";

import { followBags, itemCount, items } from "./bags.js";
import { restore } from "./backup.js";
import { adaptive, enterZone, followLimits, leaveZone, limitsOf, limitsText } from "./adapt.js";
import { followChallenges } from "./challenges.js";
import { effortOf } from "./effort.js";
import { followHarvestXp, followHarvests, harvestXp } from "./harvests.js";
import { bankKnown, bankOld, followBank, inBank, owned } from "./bank.js";
import { bankMaps, bankerHere } from "./banks.js";
import { NoBankOption, RecipePlacementError, WORKSHOPS, craft, craftRecipe, lowJobs, notInBags, planCrafts, workshopHere, workshopMaps } from "./craft.js";
import { depositAll } from "./deposit.js";
import { died, followDeaths, forgetDeath, isDeath } from "./death.js";
import { BOSS_SKIPPED, closeDialog, doneCount, exitByButton, exitByNpc, exitCorbac, hasKeys, loadDungeons, playDungeon } from "./dungeons.js";
import { FinalError, isFinal } from "./errors.js";
import { attack, harvest, setBeforeActing } from "./fight.js";
import { followJobs, jobState, nameOfJob } from "./jobs.js";
import { allKills, followKills, killsIn, lastFight, zoneHere } from "./kills.js";
import { claimAchievements, followAchievements } from "./achievements.js";
import { breed, followBreed, keepBreed } from "./breed.js";
import { firstTier } from "./builds.js";
import {
  ELEMENTS, activeElement, activeStat, bestElement, canSwitch, chosenElements, elementReady, followsMain, keptElements, mainElement,
  switchTo, wantedElement,
} from "./element.js";
import { allGear, bankedGear, desiredTiers, finishedGear, isBought, isStarter, isWeapon, piecesToBuy, starterSet, starting, tierPath, toWear, wear, wearable } from "./gear.js";
import { followRunes, hunting, isHunting, keepRunes } from "./hunt.js";
import { accessHint, areaOfMap, openMaps, sameSide, verified, verifyHere } from "./islands.js";
import { accessInProgress, canOpen, openArea, talk, talkNear } from "./access.js";
import { followLedger, keepLedger } from "./ledger.js";
import { followFightReports } from "./fight-reports.js";
import { followProgress } from "./progress.js";
import { lockFights } from "./lock.js";
import {
  addCrafted, craftChoices, craftedGear, dropChoices, endgameLevel, identical, noteDeath, noteHistory, noteRound,
  noteSale, pick, wantHistory, wantedHistory,
  rateOf, saturated, startRound, worth,
} from "./endgame.js";
import { CREATURE_MARKET, GEAR_MARKET, MARKETS, averagePrice, buyAll, buyPiece, followPrices, isSaleableItem, isSaleableStack, marketArea, marketHere, marketLevel, marketMaps, pricesKnown, sellAll, topLevel } from "./market.js";
import {
  GATHERERS, addToSell, forgetToSell, gatheredItems, harvestables, isFull, moneyGoal, moneyPaused, oldDate, oldMarkets,
  onSale, profitable, recheckLater, setFull, setOnSale, setTrackedLots, toSell, trackedLots, usedMarkets,
  waitForSales,
} from "./money.js";
import { canCome, isHarvestable, missingFor, originOf, partsOf, recipeOf } from "./needs.js";
import { sharedDropTargets, sharedHuntBeforeBuy } from "./drop-plan.js";
import { openContainers } from "./open.js";
import { PORTAL, takePortal } from "./portal.js";
import { notePurchase } from "./purchases.js";
import { beforePassage, hasPassage, takePassage } from "./passages.js";
import { dismissInterface, positionUnknown, ready } from "./ready.js";
import { followStats, placePoints } from "./stats.js";
import { load, store } from "./store.js";
import { save } from "./summary.js";
import { announce, announceDrop, forgetAnnounce } from "./tell.js";
import { jobXp, trainingStep } from "./train.js";
import { canPayTrip, escapeByZaap, followZaaps, keepZaaps, neighbours, takeZaap, zaapAllowedHere, zaapMaps, zaapNear, zaapTo } from "./zaap.js";
import { INCARNAM, loadDummies, loadZones } from "./zones.js";
import { addHistory, addNotice, currentDoing, currentGoals, followView, iconOf, keepView, restoreGoal, showDoing, showGoal, showNext, showPaths, viewOn } from "./view.js";
import { harvestMaps, indicatedHarvestMaps, rememberHarvestSpots } from "./harvest-spots.js";
import { blockedExitReason, isInteriorMap, leaveBlockedMap } from "./escape.js";
import { guardLongFights } from "./fightguard.js";

// Bûcheron, Mineur, Alchimiste, Paysan, Pêcheur.
const GATHERING = [2, 24, 26, 28, 36];

// Pièces équipées d'un coup à partir desquelles c'est tout un stuff.
const WHOLE_GEAR = 4;

// Tours de zone sans un seul combat, et trajets ratés de suite, avant de
// laisser une zone de côté ; attente entre deux tours sans combat.
const EMPTY_LAPS = 3;

// Tours sans un seul combat contre un monstre recherché, même en battant
// d'autres groupes pour en faire apparaître.
const HUNT_LAPS = 6;
const NO_DROP_FIGHTS = 50;
const NO_DROP_TIME = 45 * 60 * 1000;
const FAILED_TRIPS = 5;
const RESPAWN = 60;

// Une recette dont la banque n'avait plus les ingrédients.
const RECOUNTED = "recounted";

// Banques essayées avant d'abandonner.
const BANK_TRIES = 4;

// Le trousseau de clefs.
const KEYRING = 10207;

// Attente au démarrage, en secondes : plus qu'une récolte.
const SETTLE = 5;

// Erreurs de suite, sans un monstre battu entre elles, avant d'arrêter le
// script ; attente avant de reprendre, en secondes.
const MAX_ERRORS = 5;
const RETRY = 15;

// Le temps de réapparaître après une mort, en secondes.
const RESPAWNED = 10;

let stopping = false;
let current;
let dummies = [];
let dungeons = [];

// Jusqu'au prochain lancement : les donjons et les ressources laissés de côté,
// et les ressources déjà annoncées comme introuvables.
const dungeonsAside = new Set();

// Pour chaque ressource d'une pièce : les moyens essayés, dans l'ordre, et
// pourquoi ceux d'avant bloquent. Montrés dans la fenêtre.
const chains = new Map();
// Pourquoi la dernière recherche d'un objet en zone a échoué.
const searchWhy = new Map();
// Pourquoi une clef ne peut pas être préparée maintenant.
const keyWhy = new Map();

// Le dernier achat voulu, pour dire pourquoi le script gagne des kamas.
let buyWhy;
let activeSearch;
let requestedBuyItem;
let bankSaleRequested;
let manualBuyItem;
let manualBuyKind;
let manualBuyPhase;
let manualBuyGoal;
let cancelledBuyItem;
const itemsAside = new Set();
const craftsAside = new Set();
const workshopRetry = new Map();

// Pour le stuff : les ressources et les pièces laissées de côté jusqu'à la
// prochaine zone finie, les pièces que la banque n'a pas rendues, et les objets
// que la banque refuse.
const gearAside = new Set();

// Un essai par élément sur les deux premiers combats gagnés d'une recherche.
// Une défaite suspend l'essai : l'adaptation existante essaie alors l'autre stuff.
const speedTrials = new Map();

// Les donjons refaits de suite pour une ressource sans en obtenir, au plus :
// à 55 %, cela n'arrive qu'une fois sur 600. Et les clefs prises à la banque
// en un passage.
const MAX_DRY = 8;
const KEYS_AT_ONCE = 5;
const ENTRANCE_TRIES = 3;
const dryRuns = new Map();

// Ce qui n'a pas pu être acheté, et jusqu'à quand ne pas réessayer.
const NO_BUY = 3600 * 1000;
const buyAside = new Map();

// Ce qui était trop cher : les kamas qu'il faut, et jusqu'à quand ne pas
// regarder de nouveau le prix.
const buyPoor = new Map();

// Pièces trop chères pour l'instant : kamas qu'il faut avoir, réserve comprise.
const piecePoor = new Map();

// Part des sacs par métier de récolte, et ce qui reste libre, en pourcentage.
const SHARE = 20;
const FREE_BAGS = 6;

// Zones essayées par métier, et tous les kamas de la banque pour base.
const ZONES_TRIED = 3;
const ALL_KAMAS = 2000000000;

// Durée d'un tour de kamas au niveau 200, et attente quand tout est en vente.
const ROUND = 30 * 60 * 1000;
const SALES_WAIT = 600;

// Des activités qui n'ont rien donné, jusqu'au prochain lancement.
const kamasAside = new Set();

// Trop d'invendus : les ventes sont revues toutes les heures.
const SALES_CHECK = 3600 * 1000;
let salesUntil = 0;

// Le mode kamas pour l'étape en cours.
let modeNow = "progression";
let kamasTold = false;

// La dernière recette annoncée pour chaque métier.
const choices = new Map();

// Pièces montrées dans les prochaines étapes.
const NEXT_PIECES = 4;

// L'objectif de la fabrication qui vient est déjà donné.
let aimed = false;

// La fenêtre du Mac n'est plus à tenir à jour.
let viewEnded = false;
let waitTold = false;

// Les morts dans un donjon depuis le lancement, la dernière victoire ou le
// dernier report : au-delà, il attend que le personnage ait pris des niveaux
// (« retry » dans la mémoire du bot, qui survit à une relance).
const MAX_DEATHS = 3;
const dungeonDeaths = new Map();

// Le combat en cours dans un donjon est-il contre le boss ? Et les passages
// faits dans chaque donjon depuis le lancement, boss battu ou évité.
let fightBoss = false;
const runsMade = new Map();

// Le dernier parcours des stuffs, pour dire à quel stuff sert une pièce.
let lastPaths = [];

// Pourquoi il monte de niveau en zone, quand un donjon le demande.
let levelWhy;

// Les défaites de chaque élément dans chaque salle, et la dernière salle jouée.
const elementLosses = new Map();
let fightRoom;

// Ce qui a été dit des éléments.
let elementsTold;

// Le niveau du personnage s'arrête là.
const LAST_LEVEL = 200;

// Cartes au plus d'un trajet fait sans travel().
const SHORT_TRIP = 8;

// Attente derrière une porte, en millisecondes.
const DOOR = 10000;

// Le niveau attendu pour le donjon d'un ingrédient, undefined sans attente, et
// ce qui en a déjà été dit.
let levelWanted;
const piecesTold = new Set();
const levelsTold = new Set();
const notWithdrawn = new Set();
const bankRefuses = new Set();

// Les zaaps pris depuis le dernier monstre battu : jamais deux fois le même, et
// pas plus de six, pour ne pas y laisser tous les kamas. Ceux que le jeu a
// refusés ne comptent pas, mais ne sont pas redemandés avant le prochain combat.
const MAX_ZAAPS = 6;
const zaapsFailed = new Set();

// Plus rien à faire, ou trop d'erreurs de suite : attente avant de tout
// revoir, au lieu d'arrêter le script. En secondes.
const BLOCKED_WAIT = 30 * 60;
const ERRORS_WAIT = 10 * 60;

// Le dernier trajet raté, pour dire ce qui bloque.
let lastTrip;
const TRIP_FRESH = 10 * 60 * 1000;
// Les donjons hors de portée déjà signalés, jusqu'au prochain lancement.
const toldUnreachable = new Set();
// Le repos qui suit une mort, pour le dire dans la fenêtre.
let revivedRest = false;

// Après une mort : les trajets se font tout de suite, mais ni combat ni
// récolte avant d'avoir toute sa vie.
let restPending = false;
// Le métier des modes « Up métier » et « Farm métier », celui d'un tour de
// farm métier, et l'heure avant laquelle un mode impossible n'est pas retenté.
let modeJob = 0;
let modeSeen = "";
let farmJob;
let jobModeUntil = 0;
const JOB_ZONES = 8;
const LAST_JOB_LEVEL = 200;
// La raison donnée par playDungeon quand le mode kamas fait quitter un donjon.
const KAMAS_LEAVE = "autre mode choisi";
const zaapsTaken = new Set();
let zaapKills = -1;

// Cartes qu'un zaap doit épargner pour valoir son temps et son prix, et ceux que
// le jeu a refusés comme raccourci.
const ZAAP_GAIN = 3;
const noShortcut = new Set();

// Une fois, sans rien d'autre à faire, les zaaps déjà pris peuvent resservir.
let zaapsRested = false;

// Le zaap d'Astrub, quand le script ne sait pas où est le personnage.
const ASTRUB = 191105026;
const ASTRUB_BANK = 192415750;

// Fabrications d'un même objet à la suite, au plus.
const MAX_TIMES = 10;
const announced = new Set();
const unreachable = new Set();
let bankTried = 0;

// Un échec n'est pas retenté avant une heure.
const BANK_RETRY = 3600 * 1000;
let weaponAside = false;

// Ce que les étapes de base regardent pour s'arrêter tôt.
const context = {
  get stopping() {
    return stopping;
  },
};

export async function farm() {
  let finish;
  const finished = new Promise((resolve) => {
    finish = resolve;
  });

  onStopRequest(() => {
    stopping = true;

    return finished;
  });

  try {
    // Avant tout ce qui se sert de la mémoire.
    if (!await restore(() => stopping)) {
      return;
    }

    if (viewOn()) {
      followView();
      followLedger();
      followProgress();
    }

    const reportFight = viewOn() ? followFightReports() : undefined;
    followKills(() => current?.id ?? zoneHere(), reportFight);
    guardLongFights();
    followDeaths();
    followBags();
    followZaaps();
    followStats();
    followHarvests();
    followJobs();
    followHarvestXp();
    followRunes();
    followPrices();
    followBreed();
    followAchievements();
    followBank();
    lockFights();

    if (adaptive()) {
      followLimits(zoneHere);
    }

    if (values.defis === true) {
      await followChallenges(() => {
        const zone = record("sub_areas", zoneHere() ?? -1);

        return zone === undefined || Number(zone.dungeon_id ?? -1) !== -1;
      });
    }

    // Au rechargement pendant un combat, la carte du personnage est absente.
    // base.connect() attendrait une minute puis échouerait. Le module de combat
    // continue à jouer ; on attend sa fin avant de refaire l'identification.
    await settle();
    if (stopping) return;
    await connect();
    await dismissInterface();

    if (viewOn()) {
      void keepView(() => viewEnded, () => ({ elements: chosenElements(), element: activeElement(), limits: limitsText(),
        buyRequestedItem: manualBuyKind === "resource" ? manualBuyItem : undefined,
        buyRequestedCraft: manualBuyKind === "craft" ? manualBuyItem : undefined,
        buyRequestPhase: manualBuyPhase }));
      void keepLedger(() => viewEnded);
    }

    // Un rechargement en plein combat peut attendre longtemps avant de
    // reprendre la boucle. La fenêtre doit quand même voir que le script vit.
    await settle();

    keepZaaps();
    keepRunes();
    tellElements();
    forgetDungeon();

    const zones = await loadZones();
    dummies = await loadDummies();
    dungeons = await loadDungeons();
    botInfo(`progression : ${zones.length} zones et ${dungeons.length} donjons connus`);

    await keepRunning(zones);
  } finally {
    viewEnded = true;
    finish();
  }
}

// Un script relancé peut trouver le personnage en pleine récolte, où le
// serveur refuse tout déplacement, ou en plein combat : il laisse finir.
// Sorti à la main d'un donjon où le script s'était arrêté.
function forgetDungeon() {
  const zone = record("sub_areas", record("maps_information", Number(currentMap()?.mapId ?? 0))?.sub_area_id ?? -1);

  if (Number(load("inside") ?? 0) !== 0 && zone !== undefined && Number(zone.dungeon_id ?? -1) === -1) {
    store("inside", 0);
  }
}

async function settle() {
  await pause(SETTLE);

  // Après un rechargement en combat, inFight peut être faux alors que la carte
  // du personnage n'a pas encore été renvoyée par le serveur.
  while (!stopping && (fightState() !== undefined || character().inFight === true || !Number(currentMap()?.mapId ?? 0))) {
    await sleep(1000);
  }
}

// Reprend la boucle après une mort ou une erreur peut-être passagère. Des sacs
// pleins sans banque, une erreur dans un donjon sans y mourir, ou trop
// d'erreurs sans un monstre battu entre elles arrêtent le script.
async function keepRunning(zones) {
  let errors = 0;
  let before = totalKills();
  let revived = false;

  while (!stopping) {
    try {
      if (revived) {
        await afterDeath();
        revived = false;
      }

      return await run(zones);
    } catch (error) {
      if (stopping || isFinal(error)) {
        throw error;
      }

      if (isDeath(error)) {
        botWarn(`progression : le personnage est mort. Je reprends dans ${RESPAWNED} s`);
        addHistory("mort", "Mort, le bot reprend");
        showDoing("Reprend après une mort");
        raise("progression", "le personnage est mort, le script reprend");
        revived = true;
        continue;
      }

      const now = totalKills();

      errors = now > before ? 1 : errors + 1;
      before = now;

      if (errors >= MAX_ERRORS) {
        botWarn(`progression : ${MAX_ERRORS} erreurs de suite sans monstre battu : ${error?.message ?? error}. J'attends ${ERRORS_WAIT / 60} min avant de tout revoir`);
        addNotice("blocage", "Erreurs répétées", String(error?.message ?? error));
        showDoing("Bloqué : attend avant de réessayer");
        errors = 0;
        await pause(ERRORS_WAIT);
        continue;
      }

      botWarn(`progression : ${error?.message ?? error}. Je reprends dans ${RETRY} s (erreur ${errors}/${MAX_ERRORS})`);

      // Où l'erreur est née, pour la corriger ensuite.
      if (typeof error?.stack === "string") {
        botWarn(`progression : origine : ${error.stack.split("\n").slice(1, 6).map((line) => line.trim()).join(" | ")}`);
      }
      await pause(RETRY);
      // Une mort peut arriver pendant cette pause. Le prochain tour de la
      // boucle garde l'attente de position dans son try, puis traite la mort.
    }
  }

  return undefined;
}

// Attend la réapparition et se repose, puis laisse la boucle reprendre.
// L'énergie n'est pas regardée : à zéro, le personnage ne devient plus un
// fantôme.
async function afterDeath() {
  noteDeath();
  await pause(RESPAWNED);
  forgetDeath();
  await ready(context);
  forgetDungeon();

  // Pas de repos ici : il se fera juste avant le prochain combat ou la
  // prochaine récolte, les trajets d'abord (sortie de donjon, zaap, banque).
  restPending = true;
  setBeforeActing(restBeforeActing);
}

async function restBeforeActing() {
  if (!restPending || stopping) {
    return;
  }

  if (lifeBelow({ percent: 100 })) {
    revivedRest = true;

    try {
      await restUp(100, "Récupère sa vie après une mort (avant de combattre ou récolter)");
    } finally {
      revivedRest = false;
    }
  }

  if (!stopping && !lifeBelow({ percent: 100 })) {
    restPending = false;
  }
}

function totalKills() {
  return Object.values(allKills()).reduce((sum, count) => sum + Number(count), 0);
}

async function run(zones) {
  // Les zones laissées de côté jusqu'au prochain lancement.
  const aside = unreachable;

  modeNow = currentMode();
  modeJob = Number(values.metierMode ?? 0);
  modeSeen = modeSettings();

  while (!stopping) {
    followMode();
    verifyHere();
    for (const [item, { skill, after }] of workshopRetry) {
      if (Date.now() >= after || workshopHere(skill) !== undefined) {
        workshopRetry.delete(item);
        craftsAside.delete(item);
      }
    }

    const corbac = await exitCorbac();

    if (corbac !== undefined) {
      if (corbac) {
        store("inside", 0);
        save();
      } else {
        botWarn("progression : sortie Corbac impossible, nouvel essai dans 30 secondes");
        await sleep(30000);
      }
      continue;
    }

    if (await resumeDungeon()) {
      save();
      continue;
    }

    const crossing = accessInProgress();
    if (crossing !== undefined && !verified(crossing)) {
      showDoing(crossing === 46 ? "Termine la traversée vers Otomaï" : "Termine la traversée vers Frigost");
      const opened = await openArea(crossing, accessCallbacks(zones));
      if (!opened && !stopping) {
        addNotice("zone", crossing === 46 ? "Accès à Otomaï" : "Accès à Frigost",
          "traversée en cours, mais une étape n'a pas encore pu être terminée");
        await sleep(30000);
      }
      save();
      continue;
    }

    // Un rechargement dans un atelier, une grotte ou un donjon ne doit pas
    // effacer l'objectif et ses commandes pendant la recherche de sortie.
    if (isInteriorMap()) restoreGoal();

    // Une carte intérieure ne doit plus déclencher une série d'objectifs
    // impossibles (hôtel de vente, zaap, zones) : sortir d'abord, puis
    // seulement reprendre la planification.
    if (!await leaveBlockedMap(context)) {
      const why = blockedExitReason() ?? `sortie de la carte ${Number(currentMap()?.mapId ?? 0)} introuvable`;
      showDoing("Cherche la sortie du souterrain");
      if (values.zaaps && await escapeByZaap(ASTRUB, context)) {
        save();
        continue;
      }
      addNotice("blocage", "Sortie du souterrain", why);
      await sleep(15000);
      continue;
    }

    if (requestedBuyItem !== undefined && activeSearch === undefined) {
      const item = requestedBuyItem;
      requestedBuyItem = undefined;
      if (manualBuyItem === item) {
        const needs = manualBuyKind === "craft"
          ? await missingFor([item])
          : new Map([[item, Math.max(0, Number(manualBuyGoal ?? owned(item)) - owned(item))]]);
        for (const [resource, count] of needs) if (count <= 0) needs.delete(resource);
        if (needs.size > 0) {
          if (manualBuyKind === "craft") await setAim({ buy: needs, aim: [pieceAim(item)] });
          await buyResources(needs, item);
        }
        if (manualBuyItem === item) { manualBuyItem = undefined; manualBuyKind = undefined; manualBuyPhase = undefined; manualBuyGoal = undefined; }
      }
      if (cancelledBuyItem === item) cancelledBuyItem = undefined;
      save();
      continue;
    }

    if (bankSaleRequested) {
      try {
        if (bankSaleRequested.length > 0) await sellBankRemainders(bankSaleRequested);
        else if (await goToBank() && await pricesKnown()) await sellBankSurplus({ manual: true });
        else if (!stopping) botWarn("progression : vente des surplus impossible : banque ou prix moyens indisponibles");
      } finally {
        bankSaleRequested = undefined;
        save();
      }
      continue;
    }

    // Ensuite : revu à chaque tour. Les autres modes le disent à leurs étapes.
    if (currentMode() === "progression") {
      await planView(zones);
    }

    keepRunes();
    await claimAchievements(context);

    keepBreed();

    tellElements();

    // Avec des limites automatiques, chaque zone a son élément : revenir au
    // principal à chaque étape déplacerait les points pour rien.
    if (followsMain() && !(adaptive() && canSwitch())) {
      await switchTo(mainElement(), context);
    }

    await placePoints(context, activeStat());
    await findMyself();
    await openContainers(context);
    await emptyBags();

    await discoverBank();

    if (await regroupMarket()) {
      save();
      continue;
    }

    if (await repriceOld()) {
      save();
      continue;
    }

    // Le mode kamas passe avant tout, à n'importe quel niveau. Quand tout est
    // en vente, la progression continue en attendant.
    if (currentMode() === "astuces") {
      if (await tipsMode(zones)) {
        save();
        continue;
      }
    }

    if (currentMode() === "upMetier" || currentMode() === "farmMetier") {
      if (await jobMode(zones, currentMode())) {
        save();
        continue;
      }
    }

    if (currentMode() === "kamas") {
      if (await kamasMode(zones)) {
        save();
        continue;
      }
    }

    await takeGear();
    await equipHunting();
    await wearGear();

    if (await buyPieces()) {
      save();
      continue;
    }

    if (currentMode() === "progression" && await gearDone() && await makeKamas(zones) === true) {
      save();
      continue;
    }

    if (await craftNext()) {
      save();
      continue;
    }

    const step = await gearStep(zones);

    if (stopping) {
      break;
    }
    if (requestedBuyItem !== undefined || bankSaleRequested) continue;

    if (step !== undefined) {
      current = undefined;
      await setAim(step);

      if (step.buy !== undefined) {
        if (!await tryResourceAccess(step.buy.keys(), zones)) await buyResources(step.buy);
      } else if (step.dungeon !== undefined) {
        await runForItem(step);
      } else if (step.craft === undefined) {
        await runSearch(step.search, gearAside, step.tell, step.why);
      } else {
        await craftOrPutAside(step.craft);
      }

      save();
      continue;
    }

    if (currentMode() === "progression" && values.equipement && levelWanted === undefined) {
      const remaining = (await bothGear()).filter((item) => owned(item) === 0);
      if (remaining.length > 0) {
        current = undefined;
        if (await leaveIncarnam(zones, aside, "accéder à la banque et aux ateliers pour terminer le stuff")) continue;
        const recipes = remaining.filter((item) => !isBought(item));
        const missing = await missingFor(recipes);
        if (missing.has(7018) && !verified(78) && !await inIncarnam()
          && (accessRetry.get(78) ?? 0) <= Date.now()) {
          showGoal([{ title: "Débloquer Pandala pour récolter du Riz", kind: "trajet",
            detail: `Il manque ${missing.get(7018)} Riz pour la tranche d'équipement en cours` }]);
          showDoing("Débloque Pandala pour récolter du Riz");
          if (await openArea(78, accessCallbacks(zones))) {
            save();
            continue;
          }
          accessRetry.set(78, Date.now() + 30 * 60 * 1000);
          addNotice("zone", "Akwadala", "Accès à Pandala non confirmé pour la récolte du Riz");
        }

        let trained = false;
        for (const item of missing.keys()) {
          const need = await harvestLevelNeeded(item);
          if (!need || await inIncarnam()) continue;
          const purpose = `pour récolter ${nameOf(item)} nécessaire à l’équipement`;
          const problem = await upHarvest(zones, need.job, need.level, purpose);
          if (problem === undefined) {
            trained = true;
            break;
          }
          addNotice("metier", nameOfJob(need.job), `${purpose} : ${problem}`);
        }
        if (trained) {
          save();
          continue;
        }

        const search = await nextSearch(zones, missing, false);
        if (search !== undefined) {
          const targets = [];
          let previous = 0;
          for (const [index, piece] of recipes.entries()) {
            const count = (await missingFor(recipes.slice(0, index + 1))).get(search.item) ?? 0;
            if (count > previous) targets.push(piece);
            previous = count;
          }
          const names = targets.map(nameOf).join(", ");
          const why = names ? `fabriquer ${names}` : "préparer les équipements";
          await setAim({ search, why, aim: targets.map((piece) => pieceAim(piece)) });
          await runSearch(search, itemsAside, undefined, why);
          save();
          continue;
        }

        if (await earnMoney(zones)) {
          save();
          continue;
        }

        const names = remaining.map(nameOf).join(", ");
        const reasons = [...missing].map(([item, quantity]) => `${quantity} ${nameOf(item)}`).join(", ");
        const why = reasons ? `${names} · ingrédients manquants : ${reasons}` : names;
        showDoing("Équipement en attente · nouvelle tentative dans 2 min");
        showGoal(remaining.map((item) => ({ ...pieceAim(item), detail: "En attente d'une étape de fabrication, de récolte ou d'achat" })));
        addNotice("blocage", "Équipements à terminer", why);
        save();
        await pause(120);
        for (const item of remaining) craftsAside.delete(item);
        for (const item of missing.keys()) {
          gearAside.delete(item);
          itemsAside.delete(item);
        }
        continue;
      }
    }

    if (currentMode() !== "kamas" && await earnMoney(zones)) {
      save();
      continue;
    }

    if (await backToIncarnam(zones, aside)) continue;

    const missing = await missingItems();
    const zone = await nextZone(zones, aside);
    const next = await nextDungeon(missing, zones, zone);

    current = undefined;

    if (next?.key !== undefined) {
      const step = await startKey(next.dungeon, next.key);

      await setAim({
        ...step,
        aim: keyAim(next.dungeon, next.key),
      });

      if (step.buy !== undefined) {
        await buyResources(step.buy);
      } else if (step.craft === undefined) {
        await runSearch(step.search, itemsAside, step.tell, step.why);
      } else {
        await craftOrPutAside(step.craft);
      }

      save();
      continue;
    }

    if (next !== undefined) {
      showGoal([{ ...dungeonAim(next.dungeon), detail: await dungeonWhy(next.dungeon, missing) }]);
      await runDungeon(next.dungeon);
      save();
      continue;
    }

    // Les ingrédients des clefs attendent le tour de leur donjon, après le
    // métier qui les fabrique.
    const gearMissing = bankKnown() || await inIncarnam() ? await missingFor(await wantedGear()) : new Map();
    const search = await nextSearch(zones, gearMissing, zone !== undefined);

    if (search !== undefined) {
      await setAim({ search });
      await runSearch(search, itemsAside);
      save();
      continue;
    }

    current = zone;

    if (current === undefined) {

      const access = await inIncarnam() ? undefined : nextAccessArea(zones, aside);
      if (access !== undefined) {
        if (await prepareAccessMaterials(zones, access.area)) {
          save();
          continue;
        }
        showDoing(`Débloque ${access.name}`);
        showGoal([{ title: `Débloquer ${access.name}`, kind: "trajet", detail: "faire le prérequis, traverser, puis vérifier l'arrivée" }]);
        const opened = await openArea(access.area, accessCallbacks(zones));
        if (opened) {
          botInfo(`progression : accès à ${access.name} vérifié pour ce personnage`);
        } else {
          accessRetry.set(access.area, Date.now() + 30 * 60 * 1000);
          addNotice("zone", access.name, `accès initial non terminé : ${accessHint((await findMaps({ subArea: access.id })).map(Number)) ?? "traversée refusée ou prérequis manquant"}`);
        }
        save();
        continue;
      }

      if (await leaveIncarnam(zones, aside) || await zaapToZone(zones, aside)) {
        continue;
      }

      if (await levelUp(zones, aside)) {
        save();
        continue;
      }

      if (stopping) {
        break;
      }

      // Plus rien d'autre à faire : les kamas, même s'il reste des pièces
      // impossibles à avoir.
      const round = endgameLevel() || currentMode() === "kamas" ? await makeKamas(zones) : false;

      if (round === true || round === "full" && !stopping) {
        if (round === "full") {
          if (!waitTold) {
            waitTold = true;
            botInfo("progression : rien d'autre à faire pour l'instant, j'attends avant de revoir l'hôtel de vente");
          }

          showDoing("Attend que les objets en vente partent");
          kamasStep({ title: "Attendre que les objets en vente partent", kind: "vente", detail: `je revois l'hôtel de vente dans ${SALES_WAIT / 60} min` },
            [{ title: "Revoir l'hôtel de vente", kind: "vente", detail: "remettre en vente ce qui est parti" }]);
          await pause(SALES_WAIT);
        }

        save();
        continue;
      }

      if (stopping) {
        break;
      }

      // Des zaaps déjà pris pour rien ne doivent pas arrêter le script sur une
      // île : un seul nouvel essai avec eux.
      if (zaapsTaken.size > 0 && !zaapsRested) {
        zaapsTaken.clear();
        zaapsRested = true;
        continue;
      }

      save(true);
      await finishedHere(await inIncarnam(), aside, zones);

      // Rien d'autre à faire : attendre, puis tout revoir. Ce qui était hors
      // de portée l'est peut-être plus (kamas, niveau).
      showDoing("Plus rien de faisable : attend avant de tout revoir");
      await pause(BLOCKED_WAIT);
      aside.clear();
      zaapsTaken.clear();
      zaapsRested = false;
      continue;
    }

    botInfo(`progression : ${current.name} (palier ${current.tier}), ${killsIn(current.id)}/${values.monstresParZone}`);

    const farmed = current;

    showGoal([{
      title: `Battre ${values.monstresParZone} monstres à ${farmed.name}`,
      kind: "combat",
      detail: levelWanted !== undefined && levelWhy !== undefined
        ? `pour monter au niveau ${levelWanted} (${levelWhy}) · zone de palier ${farmed.tier}`
        : `XP et ressources : chaque zone de mon niveau, ${values.monstresParZone} monstres chacune, dans l'ordre · palier ${farmed.tier}`,
      read: () => ({ have: Math.min(killsIn(farmed.id), values.monstresParZone), need: values.monstresParZone }),
    }]);

    const reason = await farmZone(current, zoneGoal(current, levelWanted));

    if (reason !== undefined) {
      botWarn(`progression : ${current.name} laissée de côté : ${reason}`);
      addNotice("zone", current.name, reason);
      aside.add(current.id);
    } else if (modeChanged()) {
      // La zone reste à finir.
    } else if (!stopping && killsIn(current.id) < values.monstresParZone) {
      botInfo(`progression : niveau ${character().level} atteint, je reviens à l'équipement`);
    } else if (!stopping) {
      botInfo(`progression : ${current.name} terminée`);
      gearAside.clear();
    }

    save();
  }
}

// Le mode kamas prend et vend même si « Gérer les kamas » est désactivé.
function handlesKamas() {
  return values.gererKamas || currentMode() === "kamas";
}

function bankKamas() {
  return handlesKamas() ? { kamasUpTo: ALL_KAMAS } : {};
}

// Une ressource à acheter : { buy: true, item, quantity }, si elle ne peut venir
// d'aucune zone ni d'aucun donjon que le script fait.
async function buySearch(item, quantity, zones, { fallback = false } = {}) {
  return (await buyBlock(item)) === undefined && (fallback || await mustBuy(item, zones)) ? { buy: true, item, quantity } : undefined;
}

// Pourquoi cette ressource ne peut pas être achetée maintenant, undefined si
// elle le peut.
async function buyBlock(item) {
  if (await isHarvestable(item)) return "ressource récoltable : elle doit être récoltée, jamais achetée";
  if (!values.gererKamas || !values.acheter) {
    return "l'achat de ressources est désactivé dans les réglages";
  }

  if ((buyAside.get(item) ?? 0) > Date.now()) {
    return `pas en vente à un prix correct, nouvel essai à ${new Date(buyAside.get(item)).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
  }

  const poor = pendingResourcePrice(item);

  if (poor !== undefined && (character().kamas ?? 0) < poor.goal) {
    return `pas assez de kamas (${character().kamas ?? 0} sur ${poor.goal}, réserve comprise) : je farme des kamas d'abord`;
  }

  return undefined;
}

// Les moyens d'avoir une ressource, dans l'ordre : le donjon qui la donne, une
// zone, puis l'achat. Le premier possible est pris. chain garde, pour la
// fenêtre, ceux qui bloquent et pourquoi, puis celui qui est retenu.
// Combats pendant la recherche de cette ressource, depuis le dernier
// exemplaire obtenu. Gardé entre les rechargements du script.
function dropFights(item, fought = false) {
  const all = load("dropFights") ?? {};
  const before = all[item];
  const have = owned(item);
  const changed = before !== undefined && before.have !== have;
  const fights = changed ? 0 : Number(before?.fights ?? 0) + (fought ? 1 : 0);

  if (before === undefined || changed || fought) {
    store("dropFights", { ...all, [item]: { have, fights } });
  }

  if (fought && fights === NO_DROP_FIGHTS) {
    botWarn(`progression : ${NO_DROP_FIGHTS} combats pour ${nameOf(item)}, aucun exemplaire reçu : seuil d'achat atteint`);
  }

  return fights;
}

// Depuis le dernier exemplaire obtenu, y compris à travers les rechargements.
// Le nombre de combats ne suffit pas lorsque le bot parcourt des cartes vides.
function searchElapsed(item, start = false) {
  const all = load("searchClock") ?? {};
  let state = all[item];
  const have = owned(item);

  if (state !== undefined && state.have !== have || state === undefined && start) {
    state = { have, since: Date.now() };
    store("searchClock", { ...all, [item]: state });
  }

  return state === undefined ? 0 : Date.now() - Number(state.since ?? Date.now());
}

function buyDue(item) {
  return dropFights(item) >= NO_DROP_FIGHTS || searchElapsed(item) >= NO_DROP_TIME;
}

// Action appelée par le bouton de la fenêtre. Elle interrompt la recherche au
// prochain point sûr ; l'achat attend la sortie d'un souterrain si nécessaire.
function requestManualBuy(item, kind, goal) {
  if (manualBuyPhase === "buying") return "L'achat est déjà en cours.";
  requestedBuyItem = Number(item);
  manualBuyItem = Number(item);
  manualBuyKind = kind;
  manualBuyGoal = goal;
  manualBuyPhase = "pending";
  cancelledBuyItem = undefined;
  if (activeSearch !== undefined) {
    activeSearch.buy = kind === "resource" && activeSearch.item === item;
    activeSearch.cancelForBuy = true;
  }
  botInfo(`progression : achat immédiat demandé pour ${kind === "craft" ? `toutes les ressources de ${nameOf(item)}` : nameOf(item)}`);
  return `Achat de ${nameOf(item)} demandé.`;
}

export async function buyCurrentResource() {
  const step = currentGoals().findLast((one) => (one.kind === "recherche" || one.kind === "donjon") && one.item !== undefined && (one.read !== undefined || one.need !== undefined));
  if (step === undefined) return "Aucune ressource en recherche.";
  if (await isHarvestable(step.item)) {
    const reason = `${nameOf(step.item)} est une ressource récoltable : elle ne sera pas achetée`;
    botWarn(`progression : ${reason}`);
    addNotice("recolte", nameOf(step.item), reason);
    return reason;
  }
  return requestManualBuy(step.item, "resource", Number(step.read?.().need ?? step.need));
}

export async function buyCurrentCraftResources({ item = 0 } = {}) {
  if (item > 0) {
    if (await craftRecipe(item) === undefined) return "Cet objet n'a pas de recette.";
    return requestManualBuy(item, "craft");
  }
  const goals = currentGoals();
  const step = goals.find((one) => one.kind === "equipement" && one.item !== undefined && (one.read !== undefined || one.parts !== undefined))
    ?? goals.findLast((one) => one.kind === "fabrication" && one.item !== undefined);
  if (step === undefined) return "Aucun craft en cours.";
  return requestManualBuy(step.item, "craft");
}

export function cancelCurrentResourceBuy() {
  if (manualBuyItem === undefined) return "Aucun achat demandé à annuler.";
  if (manualBuyPhase === "buying") return "L'achat a déjà commencé : il ne peut plus être annulé.";
  const item = manualBuyItem;
  const kind = manualBuyKind;
  manualBuyItem = undefined;
  manualBuyKind = undefined;
  manualBuyGoal = undefined;
  manualBuyPhase = undefined;
  requestedBuyItem = undefined;
  cancelledBuyItem = item;
  if (activeSearch !== undefined) { activeSearch.buy = false; activeSearch.cancelForBuy = false; }
  if (kind === "resource") {
    store("dropFights", { ...(load("dropFights") ?? {}), [item]: { have: owned(item), fights: 0 } });
    store("searchClock", { ...(load("searchClock") ?? {}), [item]: { have: owned(item), since: Date.now() } });
  }
  botInfo(`progression : achat immédiat annulé pour ${nameOf(item)} ; la recherche reprend`);
  return `Achat de ${nameOf(item)} annulé.`;
}

async function chooseWay(item, quantity, { keys, find, zones, incarnam }, chain) {
  if (!await isHarvestable(item) && buyDue(item)) {
    const bought = await buySearch(item, quantity, zones, { fallback: true });
    chain.push({ way: "Acheter à l'hôtel de vente", kind: "achat", ok: bought !== undefined,
      ...(bought === undefined ? { why: await buyBlock(item) ?? "recherche trop longue, achat impossible pour l'instant" } : {}) });
    return bought;
  }
  const origin = await originOf(item);
  const inside = await dungeonSearch(item, quantity, keys);

  if (inside !== undefined) {
    chain.push({ way: dungeonLabel(inside.dungeon), kind: "donjon", ok: true });

    return inside;
  }

  const zone = await find(item, quantity);

  if (zone !== undefined) {
    chain.push({ way: `Zone ${zone.zone?.name ?? ""}`.trim(), kind: "recherche", ok: true });

    return zone;
  }

  const places = zoneNames(origin);

  if (places.length > 0) {
    chain.push({ way: `${origin.harvest.size > 0 ? "Récolte" : "Drop"} à ${places.slice(0, 2).join(", ")}`, kind: "recherche", ok: false, why: searchWhy.get(item) ?? zoneBlock(origin, zones, incarnam) });
  }

  // La zone ne sert pas : le donjon qui la donne aussi, clef comprise, avant
  // d'acheter. Seuls un combat perdu ou une entrée inconnue y renoncent.
  const again = await dungeonSearch(item, quantity, keys, { anyway: true });

  if (again !== undefined) {
    chain.push({ way: dungeonLabel(again.dungeon), kind: "donjon", ok: true });

    return again;
  }

  const dungeonWhy = values.donjons ? await dungeonBlock(origin, incarnam) : undefined;

  if (dungeonWhy !== undefined) {
    chain.push({ ...dungeonWhy, kind: "donjon", ok: false });
  }

  // Ni donjon ni zone : l'achat, même pour ce qui se trouve ailleurs.
  const bought = await buySearch(item, quantity, zones, { fallback: chain.length > 0 || await mustBuy(item, zones) });

  if (bought !== undefined) {
    chain.push({ way: "Acheter à l'hôtel de vente", kind: "achat", ok: true });

    return bought;
  }

  chain.push({ way: "Acheter à l'hôtel de vente", kind: "achat", ok: false, why: await buyBlock(item) ?? "rien d'autre ne marche, et rien ne dit qu'elle se vend" });

  return undefined;
}

// Le donjon qui donnerait la ressource, et pourquoi il ne peut pas servir.
async function dungeonBlock(origin, incarnam) {
  for (const dungeon of dungeons) {
    if (!gives(dungeon, origin) || (dungeon.area === INCARNAM) !== incarnam) {
      continue;
    }

    const way = dungeonLabel(dungeon);

    if ((values.donjonsExclus ?? []).includes(dungeon.id)) {
      return { way, why: "exclu dans les réglages" };
    }

    if (dungeonsAside.has(dungeon.id)) {
      return { way, why: "laissé de côté pour ce lancement" };
    }

    if (retryLevel(dungeon) > (character().level ?? 0)) {
      return { way, why: `boss pas vaincu (mort 3 fois) : pas avant le niveau ${retryLevel(dungeon)}` };
    }

    if (dungeonTier(dungeon) > (character().level ?? 0)) {
      return { way, why: `demande le niveau ${dungeonTier(dungeon)}` };
    }

    if (!await reachable(dungeon)) {
      return { way, why: "entrée hors de portée" };
    }

    const key = lackingKey(dungeon, incarnam);

    if (key === undefined) {
      return { way, why: "déjà fait plusieurs fois sans l'obtenir" };
    }

    return { way, why: `pas de ${nameOf(key.id)} : ${keyWhy.get(key.id) ?? "impossible de la préparer maintenant"}` };
  }

  return undefined;
}

// « Donjon des Forgerons » plutôt que « Donjon Donjon des Forgerons ».
function dungeonLabel(dungeon) {
  return /^donjon\b/i.test(dungeon.name) ? dungeon.name : `Donjon ${dungeon.name}`;
}

// Les zones qui donnent la ressource.
function zoneNames(origin) {
  return [...new Set([...origin.harvest, ...origin.monsters.keys()])]
    .filter((zone) => Number(record("sub_areas", zone)?.dungeon_id ?? -1) === -1)
    .map((zone) => text(record("sub_areas", zone)?.name_id ?? 0) ?? `zone ${zone}`);
}

// Pourquoi aucune des zones qui donnent la ressource ne sert.
function zoneBlock(origin, zones, incarnam) {
  const ids = [...new Set([...origin.harvest, ...origin.monsters.keys()])];
  const known = zones.filter((zone) => ids.includes(zone.id));

  if (known.length === 0) {
    return "zone fermée au personnage (île, quête ou accès inconnu)";
  }

  if (known.every((zone) => (values.zonesExclues ?? []).includes(zone.id))) {
    return "zone exclue dans les réglages";
  }

  if (known.every((zone) => zone.tier > (character().level ?? 0))) {
    return `zone de niveau ${Math.min(...known.map((zone) => zone.tier))}`;
  }

  if (known.every((zone) => (zone.area === INCARNAM) !== incarnam)) {
    return incarnam ? "zone hors d'Incarnam" : "zone à Incarnam";
  }

  return "hors de portée, ou déjà beaucoup farmée sans l'obtenir";
}

// Cette ressource ne peut-elle venir d'aucune zone ni d'aucun donjon que le
// script fait, maintenant ou plus tard ?
async function mustBuy(item, zones) {
  const ids = new Set(zones.map((zone) => zone.id));
  const doable = new Set(values.donjons ? dungeons.map((dungeon) => dungeon.id) : []);
  const inZone = (id) => ids.has(id) || doable.has(Number(record("sub_areas", id)?.dungeon_id ?? -1));

  return !await canCome(item, { inZone, inDungeon: (id) => doable.has(id) });
}

function buyFor(zones, options = {}) {
  return (item, quantity) => buySearch(item, quantity, zones, options);
}

function itemLevel(item) {
  return Number(record("items", item)?.level ?? 0);
}

// Un hôtel de vente où le script a des lots se note nom@carte : rien ne dit que
// ceux d'une ville se voient dans une autre.
function placeOf(name) {
  return `${name}@${currentMap().mapId}`;
}

// Va à l'hôtel de vente de ce nom le plus proche qui prend les objets de ce
// niveau. Un nom@carte ne vise que cette carte. Dit si le personnage y est.
// Les hôtels de vente qui n'ont pas répondu : un autre est choisi pendant ce temps.
const marketsFailed = new Map();
const MARKET_REST = 6 * 3600 * 1000;
const MARKET_TRIES = 3;

async function goToMarket(place, level = 0, purpose = "faire des achats") {
  if (stopping) return false;
  await dismissInterface();

  const [name, only] = place.split("@");
  const missed = new Set();
  showDoing(`Va à ${name} pour ${purpose}`);

  // Pour les achats et ventes ordinaires, le comptoir sera à Astrub ou dans
  // une autre ville : il faut d'abord quitter Incarnam.
  if (only === undefined && level > 0 && await inIncarnam()) {
    if (!values.portail || !await toAstrub() || await inIncarnam()) {
      botWarn(`progression : impossible de quitter Incarnam pour rejoindre ${name} (niveau ${level})`);
      return false;
    }
    showDoing(`Va à ${name} pour ${purpose}`);
  }

  for (let i = 0; i < 12 && !stopping; i += 1) {
    const all = (await marketMaps(name)).filter((map) => !missed.has(map) && marketLevel(map) >= level
      && (level <= 0 || (level <= 60 ? marketArea(map) === 18 : ![18, 45, -1].includes(marketArea(map))))
      && !((marketsFailed.get(map) ?? 0) > Date.now())
      && (only === undefined || String(map) === only));
    const market = await closest(all);

    if (market === undefined) {
      if (await byZaap(all)) {
        continue;
      }

      botWarn(`progression : aucun trajet vers ${name} (niveau ${level}) parmi ${all.length} comptoir(s) disponibles${tripReason()}`);
      return false;
    }

    if (await go(market) && marketHere() !== undefined) {
      return true;
    }

    // Changer de comptoir ne résout pas une sortie de grotte indisponible.
    if (blockedExitReason() !== undefined) {
      return false;
    }

    missed.add(market);
  }

  return false;
}

// Achète ces ressources en gardant la réserve. Sans assez de kamas, ce prix
// devient le but à gagner. Ce qui n'est pas en vente à un prix correct attend.
async function buyResources(needs, manualItem) {
  let left = new Map(needs);
  const wait = (items) => items.forEach((item) => buyAside.set(item, Date.now() + NO_BUY));
  const names = (items) => items.map(nameOf).join(", ");
  const blocked = (items, reason) => items.forEach((item) => addNotice("achat", nameOf(item), reason));

  for (const item of left.keys()) {
    if (await isHarvestable(item)) {
      left.delete(item);
      botWarn(`progression : ${nameOf(item)} doit être récolté, je ne l'achète pas`);
      addNotice("recolte", nameOf(item), "ressource à récolter ; achat désactivé");
    }
  }
  if (left.size === 0) return;

  // Un panier mixte visite Astrub pour les objets de niveau 60 au plus,
  // puis un autre hôtel pour ceux de niveau 61 et plus.
  const astrub = new Map([...left].filter(([item]) => itemLevel(item) <= 60));
  const other = new Map([...left].filter(([item]) => itemLevel(item) > 60));
  if (astrub.size && other.size) {
    await buyResources(astrub, manualItem);
    if (!stopping && (manualItem === undefined ? requestedBuyItem === undefined : manualBuyItem === manualItem)) {
      await buyResources(other, manualItem);
    }
    return;
  }

  botInfo(`progression : direction l'hôtel de vente pour ${[...left].map(([item, count]) => `${count} ${nameOf(item)}`).join(", ")}`);

  for (const market of MARKETS) {
    let result;
    let again;
    let failures = 0;

    // Un hôtel qui refuse quand même un niveau est connu une fois ouvert : un
    // autre est alors choisi. Pareil pour un hôtel qui ne répond pas.
    do {
      again = false;

      if (stopping || (manualItem === undefined ? bankSaleRequested : manualBuyItem !== manualItem)) {
        return;
      }

      if (manualItem !== undefined && manualBuyPhase !== "buying") manualBuyPhase = "travelling";

      const level = Math.max(0, ...[...left.keys()].map(itemLevel));

      const reached = await goToMarket(market, level, `acheter ${[...left].map(([item, count]) => `${count} ${nameOf(item)}`).join(", ")}`);
      if (manualItem === undefined && bankSaleRequested) return;
      if (manualItem !== undefined && manualBuyItem !== manualItem) return;
      if (!reached) {
        if (!stopping) {
          const reason = blockedExitReason() !== undefined
            ? `je suis bloqué sur une carte souterraine : ${blockedExitReason()}`
            : `je n'arrive pas à rejoindre un « ${market} »${level > 0 ? ` qui prend les objets de niveau ${level}` : ""}`;
          botWarn(`progression : ${reason}`);
          blocked([...left.keys()], reason);
          wait([...left.keys()]);
        }

        return;
      }

      if (manualItem !== undefined && manualBuyItem !== manualItem) return;

      try {
        if (manualItem !== undefined) manualBuyPhase = "buying";
        result = await buyAll(left, { reserve: values.reserveKamas, extra: values.prixMaxEcart, percent: values.prixRessourceMaxPct ?? 300 }, context);
      } catch (error) {
        const here = Number(currentMap()?.mapId ?? 0);

        marketsFailed.set(here, Date.now() + MARKET_REST);
        failures += 1;

        if (failures < MARKET_TRIES && !stopping) {
          botWarn(`progression : l'hôtel de vente de ${placeName(here)} ne répond pas (${error?.message ?? error}) : j'en essaie un autre`);
          again = true;
          continue;
        }

        const reason = `achat impossible : ${error?.message ?? error}`;
        botWarn(`progression : ${reason}`);
        blocked([...left.keys()], reason);
        wait([...left.keys()]);

        return;
      }
    } while (again || result.low.length > 0);

    for (const item of left.keys()) buyPoor.delete(item);

    if (result.poor !== undefined) {
      const goal = result.poor + values.reserveKamas;

      const pending = [...left].filter(([item, quantity]) => !result.elsewhere.includes(item)
        && (result.bought.get(item) ?? 0) < quantity).map(([item]) => item);
      for (const item of pending) {
        buyPoor.set(item, { goal, have: owned(item), until: Date.now() + NO_BUY });
      }
      botInfo(`progression : pour ${names(pending)}, il faut ${goal} kamas avec la réserve de ${values.reserveKamas}, j'en ai ${character().kamas}`);

      return;
    }

    if (result.none.length > 0) {
      const reason = `prix supérieur à ${values.prixRessourceMaxPct ?? 300} % du prix moyen ou à ${values.prixMaxEcart} kamas de plus par objet ; nouvel essai dans une heure`;
      botWarn(`progression : ${reason} : ${names(result.none)}`);
      blocked(result.none, reason);
      wait(result.none);

      return;
    }

    left = new Map(result.elsewhere.map((item) => [item, left.get(item)]));

    if (left.size === 0) {
      return;
    }
  }

  botWarn(`progression : aucun hôtel de vente ne prend ${names([...left.keys()])}`);
  blocked([...left.keys()], "aucun hôtel de vente accessible ne prend cet objet");
  wait([...left.keys()]);
}

function buyable() {
  return values.equipement && values.gererKamas && values.acheterPieces && currentMode() !== "kamas" && bankKnown();
}

async function allPiecesToBuy() {
  return buyable() ? await piecesToBuy(chosenElements()) : [];
}

function levelText(item) {
  return topLevel(item) === undefined ? "" : ` niveau ${topLevel(item)}`;
}

// Le prix à ne pas dépasser, 0 sans prix habituel.
function priceLimit(usual) {
  return usual > 0 ? usual + values.prixMaxEcart : 0;
}

// Achète la première pièce possible de la tranche à faire : Dofus, familier,
// montilier ou monture. Sans assez de kamas, son prix est retenu. Dit si le
// personnage s'est déplacé pour cela.
async function buyPieces() {
  if (stopping || !buyable() || await inIncarnam()) {
    return false;
  }

  const wanted = await allPiecesToBuy();

  // Un élément enlevé des réglages ou une pièce trouvée : plus rien à garder.
  for (const item of [...piecePoor.keys()].filter((one) => !wanted.includes(one))) {
    piecePoor.delete(item);
  }

  const piece = wanted.find((item) => !((buyAside.get(item) ?? 0) > Date.now())
    && !((character().kamas ?? 0) < (piecePoor.get(item) ?? 0)));

  if (piece === undefined) {
    return false;
  }

  await buyOnePiece(piece);

  return true;
}

async function buyOnePiece(item) {
  const market = topLevel(item) === undefined ? GEAR_MARKET : CREATURE_MARKET;
  const name = `${nameOf(item)}${levelText(item)}`;
  const later = (why) => {
    buyAside.set(item, Date.now() + NO_BUY);
    botWarn(`progression : ${name} : ${why}. Je réessaierai dans une heure`);
    addNotice("achat", name, `${why} ; nouvel essai dans une heure`);
  };
  let result;

  showGoal([pieceAim(item), { title: `Acheter ${name}`, kind: "achat", item }]);
  botInfo(`progression : direction l'hôtel de vente pour ${name}`);

  do {
    if (!await goToMarket(market, itemLevel(item), `acheter ${name}`)) {
      if (!stopping) {
        later(`je n'arrive pas à rejoindre un « ${market} »`);
      }

      return;
    }

    try {
      result = await buyPiece(item, { reserve: values.reserveKamas, limit: priceLimit, most: values.prixMaxMonture }, context);
    } catch (error) {
      later(`achat impossible : ${error?.message ?? error}`);

      return;
    }
  } while (result.low === true && !stopping);

  if (result.bought !== undefined) {
    notePurchase(item, result.bought);
    zaapsUseful();
    piecePoor.delete(item);
    addHistory("achat", () => `Acheté ${name}`, { key: String(item) });
    botInfo(`progression : acheté ${name} pour ${result.bought} kamas`);
  } else if (result.poor !== undefined) {
    piecePoor.set(item, result.poor + values.reserveKamas);
    botInfo(`progression : ${name} coûte ${result.poor} kamas, et j'en ai ${character().kamas} avec une réserve de ${values.reserveKamas} : je finis d'abord les autres pièces possibles`);
  } else if (result.dear !== undefined) {
    later(result.most !== undefined
      ? `${result.dear} kamas, c'est au-dessus du prix maximum (${result.most})`
      : result.usual > 0
      ? `${result.dear} kamas, c'est trop cher : le prix ${topLevel(item) === undefined ? "moyen" : "médian à ce niveau"} est de ${result.usual}, et j'accepte ${values.prixMaxEcart} kamas de plus (${Math.floor(priceLimit(result.usual))})`
      : topLevel(item) === undefined ? "le jeu ne donne pas son prix moyen" : "trop peu d'annonces à ce niveau pour connaître son prix habituel");
  } else if (!stopping) {
    later(result.elsewhere === true ? "cet hôtel de vente ne prend pas ce genre d'objet" : "aucun en vente");
  }
}

function pendingResourcePrice(item) {
  const quote = buyPoor.get(item);
  if (quote === undefined) return undefined;
  if (Date.now() >= quote.until || owned(item) !== quote.have) {
    buyPoor.delete(item);
    return undefined;
  }
  return quote;
}

function currentMoneyGoal() {
  const balance = character().kamas ?? 0;
  const goals = buyable() ? [...piecePoor.values()] : [];
  if (values.acheter) {
    for (const item of buyPoor.keys()) {
      const quote = pendingResourcePrice(item);
      if (quote !== undefined) goals.push(quote.goal);
    }
  }
  const nextPurchase = Math.min(...goals.filter((goal) => goal > balance));
  return moneyGoal(Number.isFinite(nextPurchase) ? nextPurchase : 0);
}

// Avant le niveau 20, l'arme de chasse et la panoplie de l'Aventurier passent
// avant les kamas.
async function starterReady() {
  if (!starting()) {
    return true;
  }

  const worn = new Set((items() ?? []).filter((stack) => stack.position !== 63).map((stack) => stack.itemId));

  return !await needsHunting() && starterSet().every((item) => worn.has(item));
}

// Gagne des kamas quand il en faut : récolte pour environ 20 % des sacs par
// métier, met en vente, puis prend à la banque ce que les ventes y ont mis.
// Fait un tour, et dit s'il y avait quelque chose à gagner.
async function earnMoney(zones) {
  if (stopping || !values.gererKamas || moneyPaused() || !await starterReady()) {
    return false;
  }

  const goal = currentMoneyGoal();

  if (goal === 0) {
    return false;
  }

  // Les ventes arrivent à la banque, et Incarnam n'en a pas.
  if (await inIncarnam() && (!values.portail || !await toAstrub())) {
    return false;
  }

  // Après une mort ou une relance, la récolte déjà faite est vendue.
  if (stopping || toSell().some((item) => (itemCount(item) ?? 0) > 0)) {
    await sellGathered();
  }

  if (stopping || !await goToBank()) {
    return false;
  }

  await depositBags(true);

  if (stopping) {
    return true;
  }

  if (currentMoneyGoal() === 0) {
    botInfo(`progression : ${character().kamas} kamas, c'est assez`);

    return true;
  }

  if (!await pricesKnown()) {
    botWarn("progression : le jeu n'a pas donné les prix moyens, je ne sais pas quoi récolter pour les kamas. Je réessaierai dans une heure");
    waitForSales();

    return false;
  }

  if (await sellBankSurplus()) return true;

  const saving = [...piecePoor].find(([, price]) => price <= goal)?.[0];

  // Un achat bloqué faute de kamas : la chaîne continue jusqu'au farm.
  const poorBuys = (buyWhy?.buys ?? []).filter((one) => pendingResourcePrice(one.item)?.goal === goal);
  const why = poorBuys.length === 0 ? [] : [...buyWhy.aim, ...poorBuys.map((one) => ({
    ...one,
    detail: `pas assez de kamas : il en faut ${buyPoor.get(one.item).goal}, réserve de ${values.reserveKamas} comprise`,
    chain: [...(one.chain ?? [{ way: "Acheter à l'hôtel de vente", kind: "achat", ok: true }]).map((step) => (step.kind === "achat" ? { ...step, ok: false, why: "pas assez de kamas" } : step)),
      { way: "Farmer des kamas", kind: "kamas", ok: true }],
  }))];

  showGoal([...(saving === undefined || why.length > 0 ? [] : [pieceAim(saving)]), ...why, { title: `Avoir ${goal} kamas`, kind: "kamas", detail: why.length > 0 ? "pour acheter les ressources qui manquent" : undefined, read: () => ({ have: Math.min(character().kamas ?? 0, goal), need: goal }) }]);
  botInfo(`progression : ${character().kamas}/${goal} kamas, je récolte pour en gagner`);

  await gatherToSell(zones);

  const { listed, full } = await sellGathered();

  // Les joueurs achètent quand ils veulent : la progression continue.
  if (!stopping && (full || listed === 0 || (character().kamas ?? 0) + onSale() >= goal)) {
    const why = full ? "l'hôtel de vente est plein" : listed === 0 ? "rien de plus à vendre" : "assez d'objets sont en vente";

    botInfo(`progression : ${why} (environ ${onSale()} kamas en vente au dernier relevé), je continue ma progression et je reviens voir dans une heure`);
    waitForSales();
  }

  return true;
}

// Deux places par niveau. Le niveau du personnage compte sans doute les
// niveaux Oméga ; si l'hôtel de vente est plein avant, il refuse le lot.
function sellingPlaces() {
  return 2 * (character().level ?? 0);
}

// Pendant qu'il manque des kamas, la récolte des zones est vendue elle aussi,
// avant d'aller en banque.
async function sellHarvest() {
  if (stopping || !values.gererKamas || currentMoneyGoal() === 0 || !await starterReady() || await inIncarnam()) {
    return;
  }

  const avoid = await neededItems();
  const harvest = await gatheredItems();

  addToSell((items() ?? []).filter((stack) => stack.position === 63 && harvest.has(stack.itemId) && !avoid.has(stack.itemId)
    && !(values.garder ?? []).includes(stack.itemId)).map((stack) => stack.itemId));
  await sellGathered();
}

// Ce qui sert au stuff n'est pas vendu.
async function neededItems() {
  const parts = await Promise.all((await bothGear()).map((item) => partsOf([item])));

  return new Set(parts.flat().map((part) => part.item));
}

async function gatherToSell(zones) {
  const level = character().level ?? 0;
  const usable = zones.filter((zone) => zone.tier <= level && zone.area !== INCARNAM
    && !(values.zonesExclues ?? []).includes(zone.id));

  const avoid = new Set([...await neededItems(), ...(values.garder ?? [])]);
  const share = Math.min(SHARE, Math.max(1, (values.sacsMax - FREE_BAGS - bagsPercent()) / GATHERERS.length));

  for (const job of GATHERERS) {
    const until = Math.min(bagsPercent() + share, values.sacsMax - FREE_BAGS);
    let tried = 0;

    for (const { zone, resources } of await profitable(job, usable, avoid, values.prixMin)) {
      if (stopping || requestedBuyItem !== undefined || modeChanged() || bagsPercent() >= until || tried >= ZONES_TRIED) {
        break;
      }

      if (!await canReach((await findMaps({ subArea: zone.id })).map(Number))) {
        continue;
      }

      tried += 1;
      addToSell(resources);
      botInfo(`progression : ${nameOfJob(job)} pour les kamas, direction ${zone.name} : ${resources.map(nameOf).join(", ")}`);

      await farmZone(zone, {
        fight: false,
        monsters: [],
        resources,
        done: () => requestedBuyItem !== undefined || bagsPercent() >= until,
        progress: () => resources.reduce((sum, item) => sum + (itemCount(item) ?? 0), 0),
      });
    }
  }
}

function bagsPercent() {
  const { weight, maxWeight } = character();

  return maxWeight > 0 ? weight * 100 / maxWeight : 100;
}

export function requestBankSale({ items = [] } = {}) {
  bankSaleRequested = items;
  return "Vente des surplus de banque demandée.";
}

async function sellBankRemainders(requested) {
  const saleable = new Set((items() ?? []).filter((stack) => stack.position === 63 && isSaleableStack(stack)).map((stack) => stack.itemId));
  const wanted = requested.filter((item) => saleable.has(item));
  if (wanted.length === 0) {
    botInfo("progression : aucune pile échangeable parmi les objets demandés");
    return;
  }
  const destinations = new Map([
    [78, { market: "Hôtel de vente des runes", level: 0 }],
    [326, { market: CREATURE_MARKET, level: 1 }],
  ]);
  for (const [type, { market, level }] of destinations) {
    const stock = wanted.filter((item) => Number(record("items", item)?.type_id) === type);
    if (stock.length === 0 || stopping) continue;
    showGoal([{ title: "Vendre les surplus de banque", kind: "vente", detail: namesOf(stock) }]);
    const result = await sellAt(market, stock, level, type === 326 ? 100 : undefined);
    let listed = result?.listed ?? 0;
    if (type === 326 && result?.unlisted && !result.full && !stopping) {
      botInfo("progression : stock de 100 confirmé dans les sacs, nouvel essai par lots de 10");
      listed += (await sellAt(market, stock, level, 10))?.listed ?? 0;
    }
    botInfo(`progression : vente des surplus de banque à ${market}, ${listed} annonces confirmées`);
  }
}

async function sellBankSurplus({ manual = false } = {}) {
  if (stopping || requestedBuyItem !== undefined || !manual && isFull(MARKETS[0])) return false;
  const activeCrafts = currentGoals().filter((goal) => ["fabrication", "equipement"].includes(goal.kind) && goal.item !== undefined);
  const activeParts = (await Promise.all(activeCrafts.map((goal) => partsOf([goal.item])))).flat();
  const protectedItems = new Set([...await kept(), ...await neededItems(),
    ...activeParts.map((part) => part.item),
    ...ACCESS_MATERIALS.filter(({ area }) => !verified(area)).flatMap(({ items }) => items.map(([item]) => item)),
    ...(!verified(46) ? [429, 2553, 2551, 399, 1002, 8759, 2618, 2617] : [])]);
  let free = Math.floor((character().maxWeight ?? 0) * (values.sacsMax - FREE_BAGS) / 100 - (character().weight ?? 0));
  const candidates = Object.keys(load("bank") ?? {}).map(Number).filter((item) => isSaleableItem(item) && (itemCount(item) ?? 0) === 0 && !protectedItems.has(item)
    && Number(record("item_types", Number(record("items", item)?.type_id))?.category_id) === 2
    && inBank(item) >= 100 && averagePrice(item) >= values.prixMin);
  const shipment = [];
  for (const item of candidates.sort((a, b) => averagePrice(b) - averagePrice(a))) {
    const weight = 100 * Math.max(1, Number(record("items", item)?.real_weight ?? 1));
    if (weight > free) continue;
    shipment.push(item);
    free -= weight;
    if (!manual) break;
  }
  if (shipment.length === 0) {
    if (manual) botWarn("progression : aucun lot de 100 de surplus disponible avec la place libre dans les sacs");
    return false;
  }

  showGoal([{ title: "Vendre les surplus de banque", kind: "vente", detail: shipment.map(nameOf).join(", ") }]);
  botInfo(`progression : retrait pour vendre les surplus de banque : ${shipment.map(nameOf).join(", ")}`);
  await withdraw({ items: shipment, upTo: 100 }, context);
  const received = shipment.filter((item) => (itemCount(item) ?? 0) >= 100);
  if (received.length === 0) {
    if (manual) botWarn("progression : aucun lot de surplus retiré de la banque");
    return false;
  }
  addToSell(received);
  const result = await sellGathered();
  if (manual) {
    botInfo(`progression : vente des surplus de banque terminée, ${result.listed} annonces confirmées sur ${received.length} lots de 100 retirés`);
  }
  return result.listed > 0;
}

const regroupRetry = new Map();

async function regroupMarket() {
  if (stopping || !handlesKamas() || await inIncarnam()) return false;
  const pending = load("regroupAuctions") ?? {};
  const market = usedMarkets().find((place) => {
    if ((regroupRetry.get(place) ?? 0) > Date.now()) return false;
    if (pending[place.split("@").at(-1)]) return true;
    const groups = new Map();
    for (const { item, size } of Object.values(trackedLots(place))) {
      if (size !== 1 && size !== 10) continue;
      const key = `${item}:${size}`;
      const count = (groups.get(key) ?? 0) + 1;
      if (count === 10) return true;
      groups.set(key, count);
    }
    return false;
  });
  if (market === undefined) return false;
  regroupRetry.set(market, Date.now() + 30 * 60 * 1000);
  showGoal([{ title: "Regrouper les annonces existantes", kind: "vente" }]);
  await sellAt(market, []);
  return true;
}

// Met en vente ce qui a été récolté pour cela. Ce qui ne s'y vend pas ira en
// banque. Rend le nombre de lots ajoutés, et si un hôtel de vente est plein.
async function sellGathered() {
  const saleable = new Set((items() ?? []).filter((stack) => stack.position === 63 && isSaleableStack(stack)).map((stack) => stack.itemId));
  const gathered = toSell().filter((item) => saleable.has(item));
  const total = { listed: 0, full: false };

  const crafted = craftedGear();
  const markets = gathered.some((item) => crafted.has(item)) ? [...MARKETS, GEAR_MARKET] : MARKETS;

  for (const market of gathered.length > 0 ? markets : []) {
    const left = gathered.filter((item) => (itemCount(item) ?? 0) > 0);

    if (left.length === 0 || stopping) {
      break;
    }

    if (isFull(market)) {
      total.full = true;
      continue;
    }

    let result = await sellAt(market, left, Math.min(...left.map(itemLevel)));

    if (result === undefined) {
      break;
    }

    total.listed += result.listed;
    total.full ||= result.full;

    // Les objets d'un niveau trop haut vont dans un autre hôtel, s'il y en a un
    // à portée.
    while (result !== undefined && result.low.length > 0 && !result.full && !stopping) {
      result = await sellAt(market, result.low, Math.max(...result.low.map(itemLevel)));
      total.listed += result?.listed ?? 0;
      total.full ||= result?.full === true;
    }
  }

  if (!stopping) {
    forgetToSell();
  }

  return total;
}

// Va dans cet hôtel de vente, y remet au prix du marché les lots du script qui
// attendent depuis deux jours, puis met ces objets en vente. undefined s'il n'a
// pas pu.
async function sellAt(market, wanted, level = 0, lotSize) {
  const [name] = market.split("@");

  if (!await goToMarket(market, level, wanted.length ? `vendre ${wanted.map(nameOf).join(", ")}` : "vérifier les ventes")) {
    if (!stopping) {
      botWarn(`progression : je n'arrive pas à rejoindre un « ${name} »${level > 0 ? ` qui prend les objets de niveau ${level}` : ""}`);
    }

    return undefined;
  }

  const place = placeOf(name);
  const tracked = trackedLots(place);

  try {
    const result = await sellAll(wanted, {
      floor: values.prixPlancher, least: values.prixMin, places: sellingPlaces(), tracked, olderThan: oldDate(),
      rolled: craftedGear(), onOutcome: noteSale, lookups: wantedHistory(), onHistory: noteHistory, lotSize,
    }, context);

    setOnSale(String(result.house ?? place), result.value);
    setFull(name, result.full);

    return result;
  } catch (error) {
    botWarn(`progression : vente impossible : ${error?.message ?? error}`);

    return undefined;
  } finally {
    // Même après une erreur, ce qui a été mis en vente est retenu.
    setTrackedLots(place, tracked);
  }
}

// Les lots du script pas vendus après deux jours, même sans besoin de kamas.
// Dit s'il y en avait.
async function repriceOld() {
  // Hors progression, l'hôtel de vente attend des sacs pleins.
  const markets = stopping || !handlesKamas() ? [] : oldMarkets();

  if (markets.length === 0 || await inIncarnam()) {
    return false;
  }

  // Un échec ne doit pas recommencer tout de suite.
  recheckLater();
  botInfo("progression : des annonces du script ont atteint le délai de vérification, je vais revoir leur prix");

  for (const market of markets) {
    if (!stopping) {
      await sellAt(market, []);
    }
  }

  return true;
}

// Toutes les pièces que le script peut avoir au niveau 200 sont là. Les Dofus
// sans recette n'en font pas partie.
async function gearDone() {
  if (!values.gererKamas || !values.kamasFin || !endgameLevel() || !bankKnown()) {
    return false;
  }

  const gear = await wantedGear();

  return gear.length > 0 && gear.every((item) => owned(item) > 0);
}

// Le mode « Astuces kamas » : chaque astuce a sa boucle. Les astuces choisies
// font chacune une boucle, à tour de rôle. Une astuce rend ce qu'elle fabrique
// et vend ({ item, count, why }), ou pourquoi elle ne peut pas ({ no }).
const TIP_COUNT = 100;
const TIPS = [
  {
    id: 1,
    name: "Filet de capture universel",
    plan: () => ({ item: NET, count: TIP_COUNT, why: "se vend bien, Frêne et Fer se récoltent" }),
  },
  {
    id: 2,
    name: "Extrait de mangeoire",
    plan: () => {
      const breeder = jobLevel(BREEDER) ?? 0;
      const fisher = jobLevel(FISHER) ?? 0;
      const tier = FEEDERS.find((one) => breeder >= one.breeder && fisher >= one.fisher);

      return tier === undefined
        ? { item: NET, count: TIP_COUNT, why: `Éleveur ${breeder} : filets jusqu'au niveau 5` }
        : { item: tier.item, count: TIP_COUNT, why: `Éleveur ${breeder}, Pêcheur ${fisher}` };
    },
  },
];
const NET = 32521;
const BREEDER = 79;
const FISHER = 36;
// Les extraits d'expérience de monture, du plus haut au plus bas, avec les
// niveaux d'Éleveur et de Pêcheur qu'ils demandent (choix de l'utilisateur).
const FEEDERS = [
  { item: 33352, breeder: 45, fisher: 40 },
  { item: 33331, breeder: 25, fisher: 20 },
  { item: 33320, breeder: 15, fisher: 1 },
  { item: 33314, breeder: 5, fisher: 1 },
];
let tipTurn = 0;

function chosenTips() {
  const ids = (values.astuces ?? []).map(Number);

  return ids.length === 0 ? TIPS : TIPS.filter((tip) => ids.includes(tip.id));
}

// Une boucle de la prochaine astuce choisie. Faux quand aucune n'est possible :
// la progression continue en attendant, avec un nouvel essai dans une heure.
async function tipsMode(zones) {
  const tips = chosenTips();

  if (stopping || Date.now() < jobModeUntil) {
    return false;
  }

  const reasons = [];

  for (let i = 0; i < tips.length && !stopping; i += 1) {
    const tip = tips[(tipTurn + i) % tips.length];
    const why = await tipLoop(zones, tip);

    if (why === undefined) {
      tipTurn = (tipTurn + i + 1) % tips.length;

      return true;
    }

    if (stopping || modeChanged()) {
      return true;
    }

    reasons.push(`${tip.name} : ${why}`);
    addNotice("astuce", `Astuce ${String(tip.id).padStart(2, "0")} : ${tip.name}`, why);
  }

  if (stopping) {
    return true;
  }

  botWarn(`progression : aucune astuce kamas possible pour l'instant (${reasons.join(" ; ")}). La progression continue en attendant`);
  jobModeUntil = Date.now() + SALES_CHECK;

  return false;
}

// Une boucle : les ingrédients qui manquent, la fabrication par séries, puis
// la vente. Rend pourquoi elle n'a pas pu se faire, undefined sinon.
async function tipLoop(zones, tip) {
  const plan = tip.plan();

  if (plan.no !== undefined) {
    return plan.no;
  }

  const { item, count, why } = plan;
  const recipe = await craftRecipe(item);

  if (recipe === undefined) {
    return `pas de recette connue pour ${nameOf(item)}`;
  }

  if ((jobLevel(recipe.job) ?? 0) < recipe.level) {
    return `${nameOfJob(recipe.job)} niveau ${jobLevel(recipe.job) ?? 0}, il faut ${recipe.level} pour ${nameOf(item)}`;
  }

  if (await inIncarnam() && (!values.portail || !await toAstrub())) {
    return "le personnage est à Incarnam et n'arrive pas à en sortir";
  }

  const label = `Astuce ${String(tip.id).padStart(2, "0")} : ${tip.name}`;
  const aim = { title: label, kind: "kamas", detail: `mode astuces kamas · ${why}` };
  const left = () => Math.max(0, count - (itemCount(item) ?? 0));
  const goal = (step) => {
    showGoal([aim, { title: `Fabriquer ${count} ${nameOf(item)}`, kind: "fabrication", item, read: () => ({ have: Math.min(count, itemCount(item) ?? 0), need: count }) }, ...(step ? [step] : [])]);
    showNext([{ title: `Vendre ${count} ${nameOf(item)}`, kind: "vente", detail: "à l'hôtel de vente" },
      ...chosenTips().filter((one) => one.id !== tip.id).map((one) => ({ title: `Astuce ${String(one.id).padStart(2, "0")} : ${one.name}`, kind: "kamas", detail: "ensuite, à tour de rôle" }))]);
  };

  botInfo(`progression : ${label}, ${count} ${nameOf(item)} (${why})`);

  // Les ingrédients, en sacs ou en banque, pour ce qu'il reste à fabriquer.
  for (let round = 0; round < recipe.ingredients.length * 3 && left() > 0 && !stopping && !modeChanged(); round += 1) {
    const missing = recipe.ingredients.map(({ id, quantity }) => ({ id, need: quantity * left() - owned(id) })).filter((one) => one.need > 0);

    if (missing.length === 0) {
      break;
    }

    const needs = new Map(missing.map(({ id, need }) => [id, need]));
    const find = (item, quantity) => itemsAside.has(item) ? undefined : findSearch(zones, item, quantity, false);
    const first = missing[0];
    let search = await find(first.id, first.need);

    if (search === undefined && buyDue(first.id) && await buyBlock(first.id) === undefined) {
      search = await sharedHuntBeforeBuy(new Map([[first.id, first.need]]), needs, find);
      if (search === undefined) {
        const before = owned(first.id);
        await buyResources(new Map([[first.id, first.need]]));
        if (owned(first.id) > before) continue;
      }
    }

    if (search === undefined) {
      return `${nameOf(first.id)} introuvable à portée (${first.need} à trouver)`;
    }

    const id = search.item;
    const need = needs.get(id);
    goal({ title: `Trouver ${need} ${nameOf(id)}`, kind: "recherche", item: id, detail: search.zone.name, read: () => ({ have: Math.min(owned(id), search.goal), need: search.goal }) });
    await runSearch({ ...search, needs }, itemsAside, undefined, label);

    if (itemsAside.has(id)) {
      return `${nameOf(id)} : la recherche n'a pas abouti à ${search.zone.name}`;
    }
  }

  if (stopping || modeChanged()) {
    return undefined;
  }

  // La fabrication, par séries de MAX_TIMES.
  while (left() > 0 && !stopping && !modeChanged()) {
    const times = Math.min(left(), ...recipe.ingredients.map(({ id, quantity }) => Math.floor(owned(id) / quantity)));

    if (times < 1) {
      return `il manque encore des ingrédients pour ${nameOf(item)}`;
    }

    goal({ title: `Fabriquer à l'${WORKSHOPS[recipe.job]?.replace(/^Atelier/, "atelier") ?? "atelier"}`, kind: "fabrication", item });
    showDoing(`Fabrique ${nameOf(item)}`);

    const before = itemCount(item) ?? 0;
    const problem = await craftOne({ ...recipe, times: Math.min(times, MAX_TIMES) }, false, "pour produire les objets de l’astuce kamas");

    if (problem === RECOUNTED) {
      continue;
    }

    if (problem !== undefined) {
      return `${nameOf(item)} n'a pas été fabriqué : ${problem}`;
    }

    if ((itemCount(item) ?? 0) <= before) {
      return `${nameOf(item)} : l'atelier n'a rien donné`;
    }
  }

  if (stopping || modeChanged()) {
    return undefined;
  }

  goal({ title: `Vendre ${itemCount(item) ?? 0} ${nameOf(item)}`, kind: "vente", item });
  addToSell([item]);

  const { listed, full } = await sellGathered();

  if (listed === 0 && !stopping) {
    return full ? "l'hôtel de vente est plein" : `${nameOf(item)} n'a pas pu être mis en vente`;
  }

  addHistory("kamas", `${label} : ${count} ${nameOf(item)} en vente`);

  return undefined;
}

// Les modes « Up métier » et « Farm métier ». Rend vrai quand un tour a été
// fait. Sinon, dit pourquoi dans une notification et laisse la progression
// continuer, avec un nouvel essai dans une heure.
async function jobMode(zones, mode) {
  const job = Number(values.metierMode ?? 0);

  if (stopping || Date.now() < jobModeUntil) {
    return false;
  }

  let why;

  if (!(job > 0)) {
    why = "aucun métier choisi";
  } else if (mode === "farmMetier" && !GATHERERS.includes(job)) {
    why = `${nameOfJob(job)} n'est pas un métier de récolte`;
  } else if (await inIncarnam() && (!values.portail || !await toAstrub())) {
    why = "le personnage est à Incarnam et n'arrive pas à en sortir";
  }

  if (why === undefined && !stopping) {
    if (mode === "farmMetier") {
      const round = await makeKamas(zones, job);

      if (round === true || stopping) {
        return true;
      }

      if (round === "full") {
        farmJob = job;
        kamasStep({ title: "Attendre que les objets en vente partent", kind: "vente", detail: `je revois l'hôtel de vente dans ${SALES_WAIT / 60} min` },
          [{ title: "Revoir l'hôtel de vente", kind: "vente" }]);
        farmJob = undefined;
        showDoing("Attend que les objets en vente partent");
        await pause(SALES_WAIT);

        return true;
      }

      why = chosenResources().length > 0
        ? `aucune zone à portée n'a ${namesOf(chosenResources())} au niveau ${jobLevel(job) ?? 0} de ${nameOfJob(job)}`
        : `rien de rentable à récolter en ${nameOfJob(job)} maintenant (zones hors de portée, ou ressources sous ${values.prixMin} kamas)`;
    } else {
      why = GATHERERS.includes(job) ? await upHarvest(zones, job) : await upCraft(zones, job);

      if (why === undefined) {
        return true;
      }
    }
  }

  if (stopping) {
    return true;
  }

  botWarn(`progression : mode ${modeName(mode)} impossible pour l'instant : ${why}. La progression continue en attendant`);
  addNotice("blocage", `Mode ${modeName(mode)}`, `${why} ; la progression continue en attendant, nouvel essai dans une heure`);
  jobModeUntil = Date.now() + SALES_CHECK;

  return false;
}

// L'XP d'une récolte : mesurée si elle a déjà été vue, sinon estimée d'après
// le niveau de la ressource (vu en jeu au Paysan 131 : Orge 14, Lin 26, Malt 34).
function harvestGain(one) {
  return harvestXp(one.item) ?? 5 + one.level / 2;
}

// Un tour pour monter un métier de récolte : la zone où il gagne le plus d'XP,
// en récoltant aussi les autres ressources du métier sur le chemin. L'XP par
// heure de chaque zone est mesurée, puis la meilleure est gardée. Rend
// pourquoi ce n'est pas possible, undefined après un tour.
async function upHarvest(zones, job, target = LAST_JOB_LEVEL, why = "mode up métier") {
  const level = jobLevel(job) ?? 0;

  if (level >= target) {
    return `${nameOfJob(job)} est déjà niveau ${level}`;
  }

  const usable = new Map(zones.filter((zone) => zone.tier <= (character().level ?? 0) && zone.area !== INCARNAM
    && !(values.zonesExclues ?? []).includes(zone.id) && !unreachable.has(zone.id)).map((zone) => [zone.id, zone]));
  const byZone = new Map();

  for (const one of await harvestables(job)) {
    if (one.level <= level && usable.has(one.zone)) {
      const list = byZone.get(one.zone) ?? [];

      if (!list.some((other) => other.item === one.item)) {
        list.push(one);
      }

      byZone.set(one.zone, list);
    }
  }

  const choices = [...byZone].map(([id, found]) => {
    const sorted = [...found].sort((a, b) => harvestGain(b) - harvestGain(a));

    return {
      key: `xp:${job}:${id}`,
      family: `xp:${job}`,
      zone: usable.get(id),
      best: sorted[0],
      resources: sorted.map((one) => one.item),
      estimate: harvestGain(sorted[0]) + 0.3 * sorted.slice(1).reduce((sum, one) => sum + harvestGain(one), 0),
    };
  }).sort((a, b) => b.estimate - a.estimate);

  let activity;

  for (let left = choices.filter((one) => !kamasAside.has(one.key)); left.length > 0 && !stopping;) {
    const found = pick(left);

    if (found === undefined) {
      break;
    }

    const maps = (await findMaps({ subArea: found.zone.id })).map(Number);
    if (await canReach(maps)) {
      activity = found;
      break;
    }

    kamasAside.add(found.key);
    addNotice("zone", found.zone.name, `${nameOfJob(job)} : ${await whyUnreachable(maps)}`);
    left = left.filter((one) => one.key !== found.key);
  }

  if (activity === undefined) {
    return choices.length === 0
      ? `aucune zone de mon niveau n'a de ressource de ${nameOfJob(job)} niveau ${level} ou moins`
      : `aucune zone utile n'est à portée (${choices.map((one) => one.zone.name).slice(0, 3).join(", ")}…)`;
  }

  const { zone, best, resources, key } = activity;
  const rate = rateOf(key);
  const measured = harvestXp(best.item) !== undefined;
  const others = resources.filter((item) => item !== best.item);

  showGoal([
    { title: `Monter ${nameOfJob(job)} au niveau ${target}`, kind: "metier", job, detail: why, read: () => ({ have: jobLevel(job) ?? 0, need: target }) },
    { title: `${nameOf(best.item)} : le plus d'XP`, kind: "recolte", item: best.item, detail: `~${Math.round(harvestGain(best))} XP par récolte${measured ? "" : " (estimé)"}` },
    {
      title: `Récolter à ${zone.name}`,
      kind: "recolte",
      job,
      detail: `${others.length > 0 ? `et ${namesOf(others)} en passant · ` : ""}${rate > 0 ? `~${Math.round(rate)} XP/h` : "à l'essai"}, ${ROUND / 60000} min`,
    },
  ]);
  showNext(choices.filter((one) => one.key !== key).slice(0, 3).map((one) => ({
    title: `${nameOfJob(job)} à ${one.zone.name}`,
    kind: "recolte",
    item: one.best.item,
    detail: rateOf(one.key) > 0 ? `autre choix, ~${Math.round(rateOf(one.key))} XP/h` : `autre choix, ${nameOf(one.best.item)}, pas encore essayé`,
  })));
  botInfo(`progression : pour monter ${nameOfJob(job)} (niveau ${level}), ${nameOf(best.item)} à ${zone.name}${rate > 0 ? ` (environ ${Math.round(rate)} XP par heure)` : " (à l'essai)"}`);

  const before = jobState(job);
  const start = Date.now();

  startRound(key);
  await collect(zone, { resources }, () => Date.now() - start >= ROUND || bagsFull()
    || (jobLevel(job) ?? 0) >= target, () => {});

  const after = jobState(job);
  const gained = after.xp > 0 && before.xp > 0 ? after.xp - before.xp : jobXp(before.level, after.level);

  if (!stopping && !modeChanged()) {
    noteRound(key, Math.max(0, gained), Date.now() - start);

    if (gained <= 0) {
      kamasAside.add(key);
      addNotice("zone", zone.name, `${nameOfJob(job)} : aucune XP gagnée en ${Math.round((Date.now() - start) / 60000)} min`);
    }
  }

  return undefined;
}

// Un tour pour monter un métier de fabrication : la recette qui donne le plus
// d'XP pour l'effort, et la recherche de ses ingrédients.
async function upCraft(zones, job) {
  const level = jobLevel(job) ?? 0;

  if (WORKSHOPS[job] === undefined) {
    return `${nameOfJob(job)} : aucun atelier connu`;
  }

  if (level === 0) {
    return `${nameOfJob(job)} n'est pas encore appris`;
  }

  if (level >= LAST_JOB_LEVEL) {
    return `${nameOfJob(job)} est déjà niveau ${level}`;
  }

  if (!values.fabriquer) {
    return "la fabrication est désactivée dans les réglages";
  }

  const incarnam = await inIncarnam();
  const find = async (item, quantity) => (itemsAside.has(item) ? undefined : findSearch(zones, item, quantity, incarnam));
  const plan = await planCrafts(await wantedGear(), craftsAside);
  const step = await trainingStep(job, LAST_JOB_LEVEL, { zones, plan, aside: craftsAside, find, buy: buyFor(zones) });

  if (step === undefined) {
    return `aucune recette de ${nameOfJob(job)} faisable maintenant (ingrédients introuvables, hors de portée ou mis de côté)`;
  }

  tellChoice(job, step);
  await setAim({ ...step, aim: [jobAim(job, LAST_JOB_LEVEL)] });
  showNext([{ title: "Recette suivante", kind: "fabrication", detail: "la plus rentable en XP pour l'effort, revue après chaque fabrication" }]);

  if (step.buy !== undefined) {
    await buyResources(step.buy);
  } else if (step.craft === undefined) {
    await runSearch(step.search, itemsAside, undefined, `monter ${nameOfJob(job)}`);
  } else {
    await craftOrPutAside(step.craft);
  }

  return undefined;
}

// L'objectif et la suite d'un tour de kamas, pour la fenêtre.
function kamasStep(step, next = []) {
  const first = farmJob !== undefined
    ? { title: `Farmer ${nameOfJob(farmJob)}`, kind: "metier", job: farmJob, detail: "mode farm métier : ce qui rapporte le plus par heure" }
    : { title: "Gagner des kamas", kind: "kamas", detail: currentMode() === "kamas" ? "mode farm kamas" : "rien d'autre à faire" };

  showGoal([first, ...[step].flat()]);
  showNext(next);
}

// Un tour pour gagner des kamas au niveau 200 : sacs vidés en banque, une
// activité, la fabrication s'il y en a une, puis la vente. Rend true s'il a été
// fait, "full" si l'hôtel de vente est plein, false si rien n'est possible.
async function makeKamas(zones, job = undefined) {
  farmJob = job;

  try {
    return await kamasRound(zones, job);
  } finally {
    farmJob = undefined;
  }
}

async function kamasRound(zones, job) {
  if (stopping || !(job !== undefined || currentMode() === "kamas" || values.gererKamas && values.kamasFin) || await inIncarnam()) {
    return false;
  }

  if (isFull(MARKETS[0]) || Date.now() < salesUntil) {
    return "full";
  }

  const banking = job !== undefined && values.butinMetier === "banque";
  const endStep = banking
    ? { title: "Stocker le butin en banque", kind: "banque", detail: `quand les sacs sont pleins (${values.sacsMax} %)` }
    : { title: "Vendre le butin", kind: "vente", detail: `à l'hôtel de vente, quand les sacs sont pleins (${values.sacsMax} %)` };
  const round = [{ title: "Choisir l'activité la plus rentable", kind: "recherche" }, endStep];

  // L'hôtel de vente et la banque attendent des sacs pleins : ce qui a déjà
  // été gagné reste dans les sacs et partira avec le reste.
  if (bagsFull()) {
    if (toSell().some((item) => (itemCount(item) ?? 0) > 0)) {
      kamasStep({ title: "Vendre le butin", kind: "vente", detail: "les sacs sont pleins" }, [{ title: "Vider les sacs en banque", kind: "banque" }, ...round]);
      await sellGathered();
    }

    kamasStep({ title: "Vider les sacs en banque", kind: "banque" }, round);

    if (stopping || !await goToBank()) {
      return false;
    }

    await depositBags(true);
  }

  if (stopping || !await pricesKnown()) {
    return false;
  }

  const keep = new Set([...await kept(), ...await neededItems()]);
  const usable = zones.filter((zone) => zone.tier <= (character().level ?? 0) && zone.area !== INCARNAM
    && !(values.zonesExclues ?? []).includes(zone.id));
  kamasStep({ title: "Choisir l'activité la plus rentable", kind: "recherche", detail: "prix moyens et zones de mon niveau" }, [endStep]);

  const choices = (await kamasActivities(usable, new Set([...keep, ...saturated()]), job)).filter((one) => !kamasAside.has(one.key));
  const activity = pick(choices);

  if (stopping) {
    return true;
  }

  if (activity === undefined) {
    const waiting = saturated().length;

    if (waiting === 0) {
      return false;
    }

    botInfo("progression : assez d'exemplaires de chaque objet sont en vente, je vais voir ce qui est parti");
    kamasStep({ title: "Revoir les objets en vente", kind: "vente", detail: "assez d'exemplaires de chaque objet sont en vente" },
      [{ title: "Nouveau tour", kind: "kamas", detail: "dès que des objets sont partis" }]);

    for (const market of usedMarkets()) {
      if (!stopping) {
        await sellAt(market, []);
      }
    }

    if (saturated().length < waiting) {
      return true;
    }

    salesUntil = Date.now() + SALES_CHECK;

    return "full";
  }

  const rate = rateOf(activity.key);

  const others = choices.filter((one) => one.key !== activity.key)
    .sort((a, b) => (rateOf(b.key) ?? b.estimate ?? 0) - (rateOf(a.key) ?? a.estimate ?? 0)).slice(0, 2);

  const chain = activity.why?.() ?? [{ title: activity.name, kind: "recherche" }];
  const last = chain[chain.length - 1];

  chain[chain.length - 1] = {
    ...last,
    detail: `${last.detail ? `${last.detail} · ` : ""}${rate > 0 ? `~${Math.round(rate)} kamas/h` : "à l'essai"}, jusqu'aux sacs pleins (activité revue toutes les ${ROUND / 60000} min)`,
  };

  kamasStep(chain, [
    endStep,
    ...others.map((one) => ({ title: one.name, kind: "recherche", detail: rateOf(one.key) > 0 ? `autre choix, environ ${Math.round(rateOf(one.key))} kamas par heure` : "autre choix, pas encore essayé" })),
  ]);
  botInfo(`progression : pour les kamas, ${activity.name}${rate > 0 ? ` (environ ${Math.round(rate)} kamas par heure)` : " (à l'essai)"}`);

  // Seul ce qui n'était pas dans les sacs avant le tour est vendu, en plus du
  // butin des tours d'avant qui attend des sacs pleins. Un tour s'arrête aux
  // sacs pleins, ou au bout de ROUND pour revoir l'activité.
  const waiting = new Set(toSell());
  const before = new Set((items() ?? []).filter((stack) => !waiting.has(stack.itemId)).map((stack) => stack.itemId));
  const start = Date.now();
  const enough = () => bagsFull() || Date.now() - start >= ROUND;
  const found = (all) => [...new Set((items() ?? []).filter((stack) => stack.position === 63 && !before.has(stack.itemId)
    && (all || !keep.has(stack.itemId)) && (identical(stack.itemId) || craftedGear().has(stack.itemId)))
    .map((stack) => stack.itemId))];
  const gained = () => found(false);
  const note = () => (banking ? undefined : addToSell(gained()));

  waitTold = false;
  startRound(activity.key);
  await activity.run(enough, note);

  // Arrêt, ou réglages du mode changés : le tour est refait avec les nouveaux.
  if (stopping || modeChanged()) {
    note();

    return true;
  }

  const result = gained();
  // Un métier choisi : ce qu'il a récolté compte, même ce qui sert au stuff.
  const total = (job !== undefined ? found(true) : result).reduce((sum, item) => sum + worth(item) * (itemCount(item) ?? 0), 0);

  noteRound(activity.key, total, Date.now() - start);

  if (total === 0) {
    kamasAside.add(activity.key);
    botWarn(`progression : ${activity.name} n'a rien donné, je passe à autre chose`);

    return true;
  }

  botInfo(`progression : environ ${Math.round(total)} kamas d'objets en ${Math.round((Date.now() - start) / 60000)} min`);

  if (banking) {
    if (!bagsFull() || stopping) {
      return true;
    }

    kamasStep({ title: "Stocker le butin en banque", kind: "banque", detail: `environ ${Math.round(total)} kamas d'objets` },
      [{ title: "Nouveau tour", kind: "metier", detail: "la zone la plus rentable" }]);

    if (await goToBank()) {
      await depositBags();
    }

    return true;
  }

  addToSell(result);

  // Pas encore plein : la vente attend, l'activité est revue.
  if (!bagsFull() || stopping) {
    return true;
  }

  kamasStep({ title: "Vendre le butin", kind: "vente", detail: `environ ${Math.round(total)} kamas d'objets` },
    [{ title: "Nouveau tour", kind: "kamas", detail: "banque, puis l'activité la plus rentable" }]);

  const { listed, full } = await sellGathered();

  // Par exemple sans kamas pour la taxe : recommencer ne servirait à rien.
  if (listed === 0 && !full && !stopping) {
    botWarn("progression : rien n'a pu être mis en vente, je réessaierai dans une heure");
    salesUntil = Date.now() + SALES_CHECK;
  }

  return true;
}

// Un tour du mode kamas. Dit s'il a été fait : sinon, la progression continue.
async function kamasMode(zones) {
  // Avant de quitter Incarnam : sinon, le personnage ferait des allers-retours.
  if (stopping || isFull(MARKETS[0]) || Date.now() < salesUntil) {
    return false;
  }

  if (await inIncarnam() && (!values.portail || !await toAstrub())) {
    if (!stopping && !kamasTold) {
      kamasTold = true;
      botWarn("progression : le mode kamas ne marche pas à Incarnam, je continue la progression jusqu'à Astrub");
    }

    return false;
  }

  await takeGear();
  await equipHunting();
  await wearGear();

  const round = await makeKamas(zones);

  if (round === true || stopping) {
    kamasTold = false;

    return true;
  }

  if (!kamasTold) {
    kamasTold = true;
    botInfo(round === "full"
      ? "progression : mode kamas : tout est en vente ou en attente, je continue la progression"
      : "progression : mode kamas : rien de rentable à faire pour l'instant, je continue la progression");
  }

  // Les prix et les zones changent : nouvel essai dans une heure.
  if (round === false) {
    salesUntil = Date.now() + SALES_CHECK;
  }

  return false;
}

// Ce qui peut rapporter : récolter, battre des monstres, ou fabriquer avec ce
// que le tour donne. La banque, commune au compte, ne sert pas.
async function kamasActivities(usable, keep, only = undefined) {
  const activities = [];

  const targets = only === undefined ? [] : chosenResources();

  if (targets.length > 0) {
    const level = jobLevel(only) ?? 0;
    const open = new Map(usable.map((zone) => [zone.id, zone]));
    const byZone = new Map();

    for (const one of await harvestables(only)) {
      if (targets.includes(one.item) && one.level <= level && open.has(one.zone)) {
        byZone.set(one.zone, [...new Set([...(byZone.get(one.zone) ?? []), one.item])]);
      }
    }

    for (const [id, resources] of byZone) {
      const zone = open.get(id);

      activities.push({
        key: `cible:${only}:${id}:${[...resources].sort((a, b) => a - b).join("-")}`,
        family: `cible:${only}`,
        // Les zones qui ont le plus des ressources choisies d'abord.
        estimate: resources.length * 1000 + resources.reduce((sum, item) => sum + worth(item), 0),
        items: resources,
        name: `${nameOfJob(only)} à ${zone.name}`,
        why: () => [
          { title: `Ressources choisies : ${namesOf(resources)}`, kind: "recolte", item: resources[0], detail: `${resources.length} sur ${targets.length} ici · ${resources.map((item) => `${nameOf(item)} ~${Math.round(worth(item))} k`).join(", ")}` },
          { title: `${nameOfJob(only)} à ${zone.name}`, kind: "recolte", job: only, detail: "la zone où elles rapportent le plus par heure, mesuré au fil des tours" },
        ],
        run: (enough, note) => collect(zone, { resources }, enough, note),
      });
    }

    return activities;
  }

  for (const job of GATHERERS.filter((one) => only === undefined || one === only)) {
    for (const { zone, resources, score } of (await profitable(job, usable, keep, values.prixMin)).slice(0, only === undefined ? ZONES_TRIED : JOB_ZONES)) {
      activities.push({
        key: `recolte:${job}:${zone.id}`,
        family: `recolte:${job}`,
        estimate: score,
        items: resources,
        name: `${nameOfJob(job)} à ${zone.name}`,
        why: () => [worthAim(resources, "recolte"), { title: `${nameOfJob(job)} à ${zone.name}`, kind: "recolte", job, detail: `récolter ${namesOf(resources)}` }],
        run: (enough, note) => collect(zone, { resources }, enough, note),
      });
    }
  }

  for (const { zone, estimate, items: drops } of only !== undefined ? [] : (await dropChoices(usable, keep, values.prixMin)).slice(0, ZONES_TRIED)) {
    activities.push({
      key: `drop:${zone.id}`,
      family: "drop",
      estimate,
      items: drops,
      name: `les monstres de ${zone.name}`,
      why: () => [worthAim(drops, "combat"), { title: `Drop sur les monstres de ${zone.name}`, kind: "combat", detail: `pour ${namesOf(drops)}` }],
      run: (enough, note) => collect(zone, { monsters: [] }, enough, note),
    });
  }

  // Un équipement déjà possédé n'est jamais fabriqué ici : le script ne
  // pourrait pas reconnaître le sien.
  const allowed = (item) => identical(item) || owned(item) === 0;

  for (const choice of values.fabriquer && only === undefined ? (await craftChoices(usable, keep, values.prixMin, allowed)).slice(0, ZONES_TRIED) : []) {
    activities.push({
      key: `craft:${choice.recipe.item}`,
      family: "craft",
      estimate: choice.estimate,
      items: [choice.recipe.item],
      name: `fabriquer ${nameOf(choice.recipe.item)}`,
      why: () => [
        worthAim([choice.recipe.item], "fabrication"),
        ...choice.sources.map(({ id, zone, monsters }) => ({
          title: `${nameOf(id)} à ${zone.name}`, kind: monsters.length > 0 ? "combat" : "recolte", item: id,
          detail: `ingrédient, ${monsters.length > 0 ? "sur les monstres" : "en récolte"}`,
        })),
        craftAim({ item: choice.recipe.item, times: choice.count }),
      ],
      run: (enough, note) => craftForSale(choice, enough, note),
    });
  }

  // Les meilleures pistes : leur historique sera lu au prochain passage.
  for (const { items: ids } of [...activities].sort((a, b) => b.estimate - a.estimate)) {
    ids.forEach(wantHistory);
  }

  return activities;
}

// Les sacs à remplir avant l'hôtel de vente ou la banque.
function bagsFull() {
  return bagsPercent() >= values.sacsMax;
}

// Les ressources visées par le mode « Farm métier » : 4 au plus, aucune pour
// « le plus rentable ».
function chosenResources() {
  return (values.ressourcesMetier ?? []).map(Number).filter((item) => item > 0).slice(0, 4);
}

// Pourquoi une activité rapporte : ses objets les plus chers, avec leur prix.
function worthAim(ids, kind) {
  const best = [...ids].sort((a, b) => worth(b) - worth(a)).slice(0, 2);
  const prices = best.map((item) => `${nameOf(item)} ~${Math.round(worth(item))} k`).join(", ");

  return { title: `${namesOf(best)} rentable${best.length > 1 ? "s" : ""}`, kind: "vente", item: best[0], detail: `prix moyen : ${prices}${ids.length > best.length ? `, et ${ids.length - best.length} autre${ids.length - best.length > 1 ? "s" : ""}` : ""}` };
}

function namesOf(ids) {
  const shown = [...ids].sort((a, b) => worth(b) - worth(a)).slice(0, 2).map(nameOf);

  return `${shown.join(" et ")}${ids.length > 2 ? "…" : ""}`;
}

async function collect(zone, { resources, monsters }, enough, note, done = () => false) {
  const reason = await farmZone(zone, {
    fight: monsters !== undefined,
    monsters: monsters ?? [],
    resources,
    done: () => enough() || done(),
    progress: () => killsIn(zone.id) + (resources ?? []).reduce((sum, item) => sum + (itemCount(item) ?? 0), 0),
    tell: note,
  });

  if (reason !== undefined && !stopping) {
    botWarn(`progression : ${zone.name} : ${reason}`);
  }
}

async function craftForSale({ recipe, sources, count }, enough, note) {
  const start = Date.now();
  const bags = bagsPercent();

  // Chaque ingrédient a sa part des sacs et du temps.
  for (const [index, { id, zone, monsters }] of sources.entries()) {
    const part = (index + 1) / sources.length;
    const wanted = recipe.ingredients.find((one) => one.id === id).quantity * count;
    const done = () => (itemCount(id) ?? 0) >= wanted || Date.now() - start >= ROUND * part
      || bagsPercent() >= bags + (values.sacsMax - FREE_BAGS - bags) * part;

    if (!stopping && !enough() && !done()) {
      await collect(zone, monsters.length > 0 ? { monsters } : { resources: [id] }, enough, note, done);
    }
  }

  // Seulement avec ce qui est dans les sacs.
  const times = Math.min(count, ...recipe.ingredients.map(({ id, quantity }) => Math.floor((itemCount(id) ?? 0) / quantity)));

  if (stopping || times < 1) {
    return;
  }

  if (!identical(recipe.item)) {
    addCrafted(recipe.item);
  }

  const problem = await craftOne({ ...recipe, times }, false, "pour vendre les objets et gagner des kamas");

  if (problem !== undefined && !stopping) {
    botWarn(`progression : ${nameOf(recipe.item)} n'a pas été fabriqué : ${problem}`);
    kamasAside.add(`craft:${recipe.item}`);
  }
}

// Prend un zaap qui rapproche d'un des buts. Dit si le personnage y est.
// Un zaap a servi : les mêmes peuvent être repris.
function zaapsUseful() {
  zaapsTaken.clear();
  zaapsFailed.clear();
  zaapsRested = false;
}

// Peut-on aller sur l'une de ces cartes, à pied ou, sans aucun chemin, depuis
// un zaap connu ? Aux mêmes conditions que byZaap(), avec de quoi revenir.
// L'entrée d'un donjon est à portée, ou sa clef s'y mange de n'importe où.
async function reachable(dungeon) {
  // Le passage se ferme sans Baguette Rikiki ; aller jusqu'à la maison de
  // Kerubim reste possible et la baguette sera préparée juste avant l'entrée.
  if (dungeon.id === 88) return await canReach([103549440]);
  return dungeon.anywhere === true || await canReach([dungeon.entrance]);
}

async function canReach(wanted) {
  const maps = wanted.map(beforePassage);

  return await closest(maps) !== undefined || await zaapReaches(maps);
}

async function zaapReaches(maps) {
  if (stopping || !values.zaaps || maps.length === 0 || zaapsTaken.size >= MAX_ZAAPS && totalKills() === zaapKills || await inIncarnam()) {
    return false;
  }

  const zaap = await zaapNear(maps, totalKills() === zaapKills ? new Set([...zaapsTaken, ...zaapsFailed]) : new Set());

  return zaap !== undefined && canPayTrip(zaap);
}

async function byZaap(maps) {
  const kills = totalKills();

  if (kills !== zaapKills) {
    zaapKills = kills;
    zaapsUseful();
  }

  if (stopping || !values.zaaps || zaapsTaken.size >= MAX_ZAAPS) {
    return false;
  }

  const zaap = await zaapNear(maps, new Set([...zaapsTaken, ...zaapsFailed]));

  if (zaap === undefined) {
    return false;
  }

  // Depuis un donjon, rien n'est demandé au jeu : findMyself() s'en occupe.
  if (!zaapAllowedHere()) {
    return false;
  }

  if (await takeZaap(zaap, context, { moveAway })) {
    zaapsTaken.add(zaap);

    return true;
  }

  zaapsFailed.add(zaap);

  return false;
}

// Le jeu refuse parfois un zaap depuis une carte : une carte voisine d'abord,
// puis la carte du zaap connu le plus proche. Dit si le personnage a bougé.
async function moveAway(attempt) {
  const here = Number(currentMap()?.mapId ?? 0);

  if (stopping) {
    return false;
  }

  if (attempt === 1) {
    const around = (await neighbours()).filter((map) => {
      const zone = record("sub_areas", record("maps_information", map)?.sub_area_id ?? -1);

      return Number(zone?.dungeon_id ?? -1) === -1 && sameSide(map);
    });

    for (const map of around.slice(0, 3)) {
      showDoing(`Change de carte pour reprendre un zaap (${map})`);

      if (await walkTo(map)) {
        return true;
      }

      if (Number(currentMap()?.mapId ?? 0) !== here || stopping) {
        return Number(currentMap()?.mapId ?? 0) !== here;
      }
    }

    return false;
  }

  const zaaps = zaapMaps(here).filter((map) => sameSide(map));

  if (zaaps.length === 0) {
    return false;
  }

  try {
    const found = await nearest(zaaps, { risky: false });

    if (found === undefined || found === null) {
      return false;
    }

    showDoing(`Va au zaap ${mapPlace(Number(found.mapId))} pour le reprendre de là`);

    return await walkTo(Number(found.mapId));
  } catch {
    return false;
  }
}

// Sur une carte que les données du jeu ne connaissent pas, va au zaap d'Astrub.
// Resté dans un donjon qui n'est pas en cours (une carte de sortie hors du
// graphe, par exemple) : un PNJ qui fait sortir, sinon le zaap d'Astrub.
async function findMyself() {
  const map = currentMap();

  if (stopping || map === undefined || character().inFight === true) {
    return;
  }

  const info = await mapInfo(map.mapId);

  if (info === undefined || info === null) {
    if (values.zaaps && !zaapsTaken.has(ASTRUB)) {
      botWarn(`progression : carte ${map.mapId} inconnue, je rejoins Astrub par zaap`);
      await byZaap([ASTRUB]);
    }

    return;
  }

  const room = await dungeonRoom(Number(map.mapId));

  if (room === undefined && info.inWorldGraph !== false) {
    return;
  }

  const zone = record("sub_areas", record("maps_information", Number(map.mapId))?.sub_area_id ?? -1);
  const name = room?.name ?? text(zone?.name_id ?? 0) ?? "une carte hors des trajets connus";

  botWarn(`progression : je suis encore dans ${name} (carte ${map.mapId}), je cherche la sortie`);
  showDoing(`Sort de ${name}`);

  const heard = [];
  if (room !== undefined && await exitByButton() && !await stillStuck()) {
    botInfo(`progression : sorti de ${name} par le bouton du donjon`);
    return;
  }
  const way = await escape(heard);

  if (way !== undefined) {
    botInfo(`progression : sorti de ${name} (${way})`);

    return;
  }

  if (values.zaaps && await takeZaap(ASTRUB, context, { fromDungeon: true }) && !await stillStuck()) {
    botInfo(`progression : sorti de ${name} par zaap`);

    return;
  }

  const why = `coincé dans ${name} (carte ${Number(currentMap()?.mapId ?? 0)}) : PNJ, portes, bords de carte et zaap essayés sans trouver de sortie${heard.length > 0 ? ` (${heard.join(" ; ")})` : ""}`;

  botWarn(`progression : ${why}`);
  raise("progression", why);
  addNotice("blocage", `Coincé dans ${name}`, why);
}

// Les compétences qui font changer de carte (portes, téléporteurs, escaliers),
// d'après le graphe des trajets.
let moveSkills;

// Essaie toutes les issues de chaque carte, de proche en proche, jusqu'à une
// carte des trajets connus hors donjon : les PNJ, les éléments qui font changer
// de carte, puis les quatre bords. Dit comment, ou undefined.
async function escape(heard) {
  if (moveSkills === undefined) {
    const { rows } = await query("SELECT DISTINCT skill_id FROM world_transitions WHERE skill_id > 0", [], { limit: 5000 });

    // 339 : « Indiquer une sortie », une sortie où marcher.
    moveSkills = new Set([...rows.map((row) => Number(row[0])), 339]);
  }

  const tried = new Set();
  const ways = [];

  for (let step = 0; step < 15 && !stopping; step += 1) {
    await ready(context);

    if (!await stillStuck()) {
      return ways.join(", puis ");
    }

    const way = await oneWayOut(tried, heard);

    if (way === undefined) {
      return undefined;
    }

    ways.push(way);
  }

  return !stopping && !await stillStuck() ? ways.join(", puis ") : undefined;
}

// Une issue pas encore essayée sur cette carte, qui en fait changer.
async function oneWayOut(tried, heard) {
  const map = currentMap();
  const here = Number(map?.mapId ?? 0);
  const moved = () => Number(currentMap()?.mapId ?? 0) !== here;

  if (!tried.has(`${here}|pnj`)) {
    tried.add(`${here}|pnj`);
    showDoing("Cherche une sortie : parle aux PNJ");

    const exit = await exitByNpc();

    heard.push(...exit.heard.map((one) => `${here} ${one}`));

    if (moved()) {
      return `PNJ sur ${here}`;
    }
  }

  for (const element of map?.elements ?? []) {
    for (const skill of element.skills ?? []) {
      const key = `${here}|${element.id}|${skill.id}`;

      if (!moveSkills.has(Number(skill.id)) || tried.has(key)) {
        continue;
      }

      tried.add(key);
      showDoing(`Cherche une sortie : élément ${element.id}`);

      try {
        await useElement(element.id, { skill: Number(skill.id) });
      } catch {
        // Refusé ou sans effet : l'issue suivante.
      }

      await ready(context);

      if (moved()) {
        return `élément ${element.id} sur ${here}`;
      }
    }
  }

  for (const side of ["top", "bottom", "left", "right"]) {
    const key = `${here}|${side}`;

    if (tried.has(key)) {
      continue;
    }

    tried.add(key);
    showDoing(`Cherche une sortie : bord ${side}`);

    try {
      await changeMap(side);
    } catch {
      // Pas de sortie de ce côté.
    }

    await ready(context);

    if (moved()) {
      return `bord ${side} de ${here}`;
    }
  }

  return undefined;
}

// Toujours dans une salle de donjon, ou hors du graphe des trajets.
async function stillStuck() {
  const here = Number(currentMap()?.mapId ?? 0);

  return await dungeonRoom(here) !== undefined || (await mapInfo(here))?.inWorldGraph === false;
}

// Le donjon dont cette carte est une salle (ni l'entrée ni la sortie).
async function dungeonRoom(map) {
  const { rows } = await query(
    `SELECT d.id, n.name FROM dungeons d
       LEFT JOIN _names n ON n.record_table = 'dungeons' AND n.record_id = d._id AND n.language = 'fr' AND n.ordinal = 0
      WHERE EXISTS (SELECT 1 FROM json_each(d.map_ids) j WHERE j.value = ?)
        AND d.entrance_map_id <> ? AND d.exit_map_id <> ? LIMIT 1`,
    [map, map, map],
  );

  return rows.length === 0 ? undefined : { id: Number(rows[0][0]), name: rows[0][1] ?? `donjon ${rows[0][0]}` };
}

// Plus rien à portée à pied : prend un zaap vers une zone à faire, du palier le
// plus bas au plus haut.
async function zaapToZone(zones, aside) {
  if (!values.zaaps || await inIncarnam()) {
    return false;
  }

  const left = zones.filter((zone) => zone.area !== INCARNAM && isLeft(zone, aside));

  for (const tier of new Set(left.map((zone) => zone.tier))) {
    const maps = [];

    for (const zone of left.filter((z) => z.tier === tier)) {
      maps.push(...(await findMaps({ subArea: zone.id })).map(Number));
    }

    if (await zaapReaches(maps) && await byZaap(maps)) {
      return true;
    }
  }

  return false;
}

// Ce qui reste à faire à Incarnam : les zones, et les donjons dont la clef est
// dans les sacs.
function incarnamWork(zones, aside) {
  return {
    zones: zones.filter((zone) => zone.area === INCARNAM && isLeft(zone, aside)),
    dungeons: !values.donjons ? [] : dungeons.filter((dungeon) => dungeon.area === INCARNAM
      && allowed(dungeon) && hasKeys(dungeon) && doneCount(dungeon.id) < values.donjonFois),
  };
}

// Retourne à Incarnam tant qu'il y reste à faire, par exemple après une mort
// qui ramène à Astrub. Dit si le personnage y est allé.
async function backToIncarnam(zones, aside) {
  if (stopping || !values.portail || await inIncarnam()) {
    return false;
  }

  const work = incarnamWork(zones, aside);

  if (work.zones.length + work.dungeons.length === 0) {
    return false;
  }

  botInfo("progression : il reste à faire à Incarnam, j'y retourne");

  if (!await go(PORTAL)) {
    putIncarnamAside(work, aside, "je n'arrive pas à y retourner");

    return false;
  }

  return true;
}

// Plus rien à faire à ce niveau, mais des zones ou des donjons en demandent un
// plus haut : refait la zone du palier le plus haut à portée pour gagner un
// niveau. Faux quand il n'y a plus de niveau à gagner, ou nulle part où le
// faire.
async function levelUp(zones, aside) {
  const level = character().level ?? 0;
  const open = (zone) => zone.area !== INCARNAM && !(values.zonesExclues ?? []).includes(zone.id) && !aside.has(zone.id);
  const locked = zones.some((zone) => open(zone) && zone.tier > level)
    || values.donjons && dungeons.some((dungeon) => usable(dungeon) && dungeonTier(dungeon) > level);

  if (stopping || level >= LAST_LEVEL || !locked || await inIncarnam()) {
    return false;
  }

  const candidates = zones.filter((zone) => open(zone) && zone.tier <= level);

  for (const tier of [...new Set(candidates.map((zone) => zone.tier))].reverse()) {
    const zoneOf = new Map();

    for (const zone of candidates.filter((z) => z.tier === tier)) {
      for (const map of await findMaps({ subArea: zone.id })) {
        zoneOf.set(Number(map), zone);
      }
    }

    const found = await closest([...zoneOf.keys()]);

    if (found === undefined) {
      continue;
    }

    current = zoneOf.get(found);
    showGoal([{ title: `Passer niveau ${level + 1}`, kind: "niveau" }]);
    botInfo(`progression : plus rien à faire au niveau ${level}, je refais ${current.name} (palier ${tier}) pour monter de niveau`);

    const reason = await farmZone(current, {
      fight: true,
      monsters: [],
      done: () => (character().level ?? 0) > level,
      progress: () => killsIn(current.id),
    });

    if (reason !== undefined) {
      botWarn(`progression : ${current.name} laissée de côté : ${reason}`);
      addNotice("zone", current.name, reason);
      aside.add(current.id);
    }

    return !stopping;
  }

  // Depuis une île sans zone à refaire : un zaap vers celles du palier le plus
  // haut. Le prochain tour y choisira une zone.
  for (const tier of [...new Set(candidates.map((zone) => zone.tier))].reverse()) {
    const maps = [];

    for (const zone of candidates.filter((one) => one.tier === tier)) {
      maps.push(...(await findMaps({ subArea: zone.id })).map(Number));
    }

    if (await zaapReaches(maps) && await byZaap(maps)) {
      return true;
    }
  }

  return false;
}

// Part pour Astrub quand il n'y a plus rien à faire à Incarnam. Dit si le
// personnage y est. Ce qui n'a pas pu être fait est laissé de côté, pour ne pas
// revenir aussitôt ; ce qui était hors de portée ne l'est peut-être plus.
async function leaveIncarnam(zones, aside, purpose) {
  if (stopping || !values.portail || !await inIncarnam()) {
    return false;
  }

  if (purpose === undefined) {
    botInfo("progression : plus rien à faire à Incarnam, direction Astrub");
  } else {
    showDoing(`Quitte Incarnam vers Astrub pour ${purpose}`);
    botInfo(`progression : direction Astrub pour ${purpose}`);
  }

  if (!await toAstrub()) {
    return false;
  }

  putIncarnamAside(incarnamWork(zones, aside), aside, "hors de portée");
  // Les fabrications refusées restent de côté : le portail peut laisser le
  // personnage dans une autre carte d'Incarnam et provoquer une boucle.
  itemsAside.clear();
  gearAside.clear();

  return true;
}

function putIncarnamAside(work, aside, reason) {
  for (const zone of work.zones) {
    if (!stopping) {
      botWarn(`progression : ${zone.name} laissée de côté : ${reason}`);
      addNotice("zone", zone.name, reason);
      aside.add(zone.id);
    }
  }

  for (const dungeon of work.dungeons) {
    putDungeonAside(dungeon, reason);
  }
}

async function toAstrub() {
  if (!await go(PORTAL) || stopping) {
    return false;
  }

  await takePortal();

  return true;
}

function isLeft(zone, aside) {
  return zone.tier <= (character().level ?? 0)
    && !aside.has(zone.id)
    && !(values.zonesExclues ?? []).includes(zone.id)
    && killsIn(zone.id) < values.monstresParZone;
}

function nextAccessArea(zones, aside) {
  if (currentMode() !== "progression") return undefined;
  return zones.find((zone) => isLeft(zone, aside) && canOpen(zone.area)
    && !verified(zone.area) && (accessRetry.get(zone.area) ?? 0) <= Date.now());
}

function accessCallbacks(zones) {
  return {
    go, withdrawWings, prepareMoon, preparePandala: () => preparePandala(zones),
    tryIslandZaap: async (area) => {
      if (!values.zaaps || !zaapAllowedHere()) return false;
      const known = zaapMaps(Number(currentMap()?.mapId ?? 0)).filter((map) => areaOfMap(map) === area);
      for (const map of known) {
        if (stopping) break;
        if (await takeZaap(map, context, { moveAway })) return true;
      }
      return false;
    },
    collectOtomai: (stage) => collectOtomai(stage, zones),
    fightOtomai,
    stopped: () => stopping,
  };
}

async function tryResourceAccess(items, zones) {
  if (await inIncarnam()) return false;
  for (const item of items) {
    if (stopping || bankSaleRequested || requestedBuyItem !== undefined) return true;
    if (buyDue(item)) continue;
    const { monsters, harvest } = await originOf(item);
    const areas = new Set([...monsters.keys(), ...harvest].map((id) => Number(record("sub_areas", id)?.area_id)));
    if (areas.size === 0 || ![...areas].every(canOpen)) continue;
    for (const area of areas) {
      if (verified(area) || (accessRetry.get(area) ?? 0) > Date.now()) continue;
      const region = text(Number(record("areas", area)?.name_id ?? 0));
      showGoal([{ title: `Débloquer l'accès pour obtenir ${nameOf(item)}`, kind: "trajet", item, detail: region }]);
      botInfo(`progression : vérification de l'accès à la zone avant d'acheter ${nameOf(item)}`);
      if (await openArea(area, accessCallbacks(zones))) return true;
      if (await prepareAccessMaterials(zones, area)) return true;
      accessRetry.set(area, Date.now() + 30 * 60 * 1000);
    }
  }
  return false;
}

async function collectOtomai(stage, zones) {
  const wanted = stage === "fournitures"
    ? [[429, 2], [2553, 1], [2551, 1], [399, 1]]
    : [[1002, 1], [8759, 1], [2618, 1], [2617, 1]];
  for (const [item, quantity] of wanted) {
    if (stopping) return false;
    if (item === 399 && (itemCount(item) ?? 0) < quantity) {
      const recipe = await craftRecipe(item);
      if (recipe === undefined) return false;
      for (const ingredient of recipe.ingredients) {
        if (!await farmQuestItem(zones, ingredient.id, ingredient.quantity)) return false;
      }
      const problem = await craftOne(recipe, true, "pour la quête d’accès à Otomaï");
      if (problem !== undefined) {
        addNotice("fabrication", nameOf(item), `quête d'Otomaï : ${problem}`);
        return false;
      }
    } else if (!await farmQuestItem(zones, item, quantity)) return false;
  }
  return true;
}

async function farmQuestItem(zones, item, quantity, quest = "quête d’Otomai", count = (id) => itemCount(id) ?? 0) {
  if (count(item) >= quantity) return true;
  const search = await findSearch(zones, item, quantity - count(item), false, { forQuest: true });
  if (search === undefined) {
    addNotice("objet", nameOf(item), `${quest} : aucune source accessible`);
    return false;
  }
  const start = killsIn(search.zone.id);
  const until = Date.now() + NO_DROP_TIME;
  showGoal([{ title: `${quest} : obtenir ${quantity} ${nameOf(item)}`, kind: "recherche",
    item, detail: `${count(item)}/${quantity} obtenus` }]);
  const reason = await farmZone(search.zone, {
    item, fight: search.monsters.length > 0, monsters: search.monsters,
    resources: search.monsters.length > 0 ? undefined : [item],
    done: () => count(item) >= quantity || killsIn(search.zone.id) - start >= NO_DROP_FIGHTS || Date.now() >= until,
    progress: () => killsIn(search.zone.id) + count(item),
    doing: `Cherche ${nameOf(item)} pour ${quest}`,
  });
  if (count(item) >= quantity) return true;
  addNotice("objet", nameOf(item), `${quest} : ${reason ?? "aucun exemplaire obtenu après 50 combats ou 45 minutes"}`);
  return false;
}

async function fightOtomai() {
  await recoverFully();
  if (stopping) return false;
  const before = lastFight();
  const result = await attack({ avoid: dummies, maxFights: 1, maxMonsters: 1,
    monsters: [], archmonsters: "avoid" }, context);
  return !result?.nothingToDo && lastFight() !== before && lastFight().alive;
}

async function withdrawWings(wings) {
  const missing = wings.filter((item) => (itemCount(item) ?? 0) < 1);
  if (missing.length === 0) return true;
  if (missing.some((item) => inBank(item) < 1) || !await goToBank()) return false;
  await withdraw({ items: missing, upTo: 1, ...bankKamas() }, context);
  return missing.every((item) => (itemCount(item) ?? 0) >= 1);
}

async function prepareMoon() {
  const gear = [1019, 1021];
  const missing = gear.filter((item) => (itemCount(item) ?? 0) < 1);
  if (missing.some((item) => inBank(item) < 1)) return false;
  if (missing.length > 0) {
    if (!await goToBank()) return false;
    await withdraw({ items: missing, upTo: 1, ...bankKamas() }, context);
  }
  if (gear.some((item) => (itemCount(item) ?? 0) < 1)) return false;
  try {
    await equip({ items: gear }, context);
    return true;
  } catch (error) {
    addNotice("objet", "Casque et Ailes en bois", `équipement nécessaire au canon de Moon : ${error?.message ?? error}`);
    return false;
  }
}

async function preparePandala(zones) {
  if (!await go(193201153)) return false;
  let accepted = false;
  let reported = false;
  const answers = [/Demander à traverser le pont/i, /S'étonner qu'ils posent problème/i,
    /Accepter d'aider Moktwa/i, /Annoncer vous être occupé des Sidoas/i,
    /Demander quand cela sera possible/i, /Demander ce qu'est la Pandrista/i,
    /En savoir plus sur ce sérum/i, /Décider de tenter votre chance à Astrub/i];
  const talkToMoktwa = () => talk(5604, answers, () => stopping, (reply) => {
    accepted ||= /Accepter d'aider Moktwa/i.test(reply);
    reported ||= /Annoncer vous être occupé des Sidoas|Décider de tenter votre chance à Astrub/i.test(reply);
  });
  const hasSerumMaterials = () => owned(23038) > 0 || owned(23039) > 0;
  if (!hasSerumMaterials()) await talkToMoktwa();

  const ids = [5228, 5229, 5230, 5231];
  let counts = { ...(load("pandalaSidoaKills") ?? {}) };
  const full = () => ids.every((id) => (counts[id] ?? 0) >= 5);
  if (!hasSerumMaterials() && !reported && (accepted || full() && !load("pandalaRecountedForQuest"))) {
    counts = {};
    store("pandalaSidoaKills", counts);
    store("pandalaRecountedForQuest", true);
    botInfo("progression : Moktwa n'a pas validé les anciens combats, je recompte les Sidoas pour la quête");
  }

  let seen = lastFight();
  const progress = () => {
    const fight = lastFight();
    if (fight !== seen) {
      seen = fight;
      if (fight.alive) {
        for (const id of fight.monsters) {
          if (ids.includes(Number(id))) counts[id] = Math.min(5, Number(counts[id] ?? 0) + 1);
        }
        store("pandalaSidoaKills", counts);
      }
    }
    return ids.reduce((sum, id) => sum + Number(counts[id] ?? 0), 0);
  };

  if (!hasSerumMaterials() && !reported && !full()) {
    const zone = { id: 96, name: "Carrière d'Astrub" };
    showGoal([{ title: "Apaiser les Sidoa pour Pandala", kind: "combat",
      read: () => ({ have: progress(), need: 20,
        detail: ids.map((id) => `${monsterName(id)} ${counts[id] ?? 0}/5`).join(" · ") }) }]);
    const problem = await farmMaps(zone, { fight: true, monsters: ids,
      doing: "Combat les Sidoa pour ouvrir Pandala", done: () => progress() >= 20, progress });
    if (problem !== undefined || progress() < 20) {
      addNotice("zone", "Accès à Pandala", problem ?? "les quatre Sidoa n'ont pas encore été vaincus cinq fois chacun");
      return false;
    }
    if (!await go(193201153)) return false;
    await talkToMoktwa();
  }

  if (owned(23039) < 1) {
    if (owned(23038) < 1) {
      const nepra = await talkNear(3, -21, 4334,
        [/Annoncer venir pour un sérum contre la Pandrista/i, /S'assurer que c'est sans danger/i,
          /Répondre que vous êtes partant/i, /cela ne vous fait pas peur et patienter/i,
          /^Demander ce qu'il se passe/i, /Demander s'il n'y a pas une solution/i,
          /Promettre de lui en toucher deux mots/i, /se préparer à aller voir Nibé Lulle/i], go, () => stopping);
      const nibe = await talkNear(3, -21, 4344,
        [/s'il lui reste une dose de sérum/i, /Nepra Lido qui vous envoie/i,
          /Demander de quoi il a besoin/i, /émettre quelques doutes sur les ingrédients/i, /partir chercher les ingrédients/i], go, () => stopping);
      botInfo(`progression : Pandala, dialogue du sérum : Nepra ${nepra ? "confirmé" : "indisponible"}, Nibé ${nibe ? "confirmé" : "indisponible"}`);
      await talkNear(6, -18, 4319,
        [/prélever un peu de son sang/i, /absolument besoin d'un Pandawa/i, /c'est urgent et le rassurer/i, /Approcher la seringue/i,
          /Le remercier pour son don/i], go, () => stopping);
      if (owned(23038) < 1) {
        addNotice("zone", "Accès à Pandala", "l’échantillon sanguin de Sel Dawa n’a pas été obtenu");
        return false;
      }
    }

    const recipe = await craftRecipe(23039);
    if (recipe === undefined) return false;
    for (const { id, quantity } of recipe.ingredients) {
      const remaining = quantity - owned(id);
      if (remaining <= 0) continue;
      if (id === 885 && (await buyBlock(id)) === undefined) {
        showGoal([{ title: `Acheter ${remaining} ${nameOf(id)}`, kind: "achat", item: id,
          detail: "pour fabriquer le sérum contre la Pandrista" }]);
        await buyResources(new Map([[id, remaining]]));
      }
      if (owned(id) < quantity && !await farmQuestItem(zones, id, quantity, "Le réveil de Pandala", owned)) return false;
    }
    const problem = await craftOne(recipe, true, "pour la quête Le réveil de Pandala");
    if (problem !== undefined) {
      addNotice("fabrication", "Sérum contre la Pandrista", problem);
      return false;
    }
  }

  return talkNear(3, -21, 4334,
    [/Annoncer que vous avez parlé à Nibé Lulle/i, /Regarder la seringue/i, /Tendre la seringue/i,
      /S'étonner que ça soit allé si vite/i, /La remercier et la laisser travailler/i], go, () => stopping);
}

// La zone à faire : la plus proche du palier le plus bas qui en a une à
// portée, du côté où se trouve le personnage : Incarnam, ou le reste du monde.
async function nextZone(zones, aside) {
  const level = character().level;

  if (level === undefined) {
    throw new Error("le niveau du personnage n'est pas encore connu");
  }

  const incarnam = await inIncarnam();
  const left = zones.filter((zone) => (zone.area === INCARNAM) === incarnam && isLeft(zone, aside));

  for (const tier of new Set(left.map((zone) => zone.tier))) {
    const zoneOf = new Map();

    for (const zone of left.filter((z) => z.tier === tier)) {
      for (const map of await findMaps({ subArea: zone.id })) {
        zoneOf.set(Number(map), zone);
      }
    }

    const found = await closest([...zoneOf.keys()]);

    if (found !== undefined) {
      return zoneOf.get(found);
    }
  }

  return undefined;
}

// Parcourt la zone jusqu'au but : le total voulu, ou une ressource. Rend pourquoi elle est laissée de
// côté, undefined quand elle est terminée ou que le script s'arrête.
// Farme une zone avec ses limites. Rend pourquoi elle n'a pas pu l'être,
// undefined sinon.
async function farmZone(zone, goal) {
  if (goal.resources?.length > 0) {
    const eligible = [];
    const blocked = [];
    for (const resource of goal.resources) {
      const need = await harvestLevelNeeded(resource);
      if (need === undefined) eligible.push(resource);
      else blocked.push(`${nameOf(resource)} demande ${nameOfJob(need.job)} ${need.level} (actuel : ${jobLevel(need.job) ?? 0})`);
    }
    if (!goal.fight && eligible.length === 0) return blocked.join(", ");
    if (blocked.length > 0) goal = { ...goal, resources: eligible };
  }
  if (!adaptive() || !goal.fight) {
    return farmMaps(zone, goal);
  }

  const problem = await enterZone(zone.id, {
    elements: chosenElements(),
    ready: elementReady,
    change: (element) => switchTo(element, context),
    active: activeElement,
    canSwitch: canSwitch(),
  });

  if (problem !== undefined) {
    return problem;
  }

  try {
    return await farmMaps(zone, goal);
  } finally {
    leaveZone();
  }
}

async function harvestMapFilter(resources) {
  const { rows } = await query(
    `SELECT 1 FROM skills WHERE parent_job_id IN (24, 26)
       AND gathered_ressource_item IN (SELECT value FROM json_each(?)) LIMIT 1`,
    [JSON.stringify(resources)], { limit: 1 },
  );
  const allowMines = rows.length > 0;
  return (map) => {
    const info = record("maps_information", map);
    if (Number(info?.world_map ?? -1) > 0) return true;
    if (!allowMines || info?.sub_area_id === undefined) return false;
    const subarea = record("sub_areas", Number(info.sub_area_id));
    return /^Mines?\b/i.test(text(subarea?.name_id ?? 0) ?? "");
  };
}

async function farmMaps(zone, goal) {
  const known = (await findMaps({ subArea: zone.id })).map(Number);
  const surface = known.filter((map) => Number(record("maps_information", map)?.world_map ?? -1) > 0);
  const allowedMap = !goal.fight && goal.resources?.length > 0 ? await harvestMapFilter(goal.resources) : undefined;
  const eligible = allowedMap ? known.filter(allowedMap)
    : goal.item !== undefined && goal.fight && surface.length > 0 ? surface : known;
  const indicated = allowedMap
    ? new Set((await Promise.all(goal.resources.map(indicatedHarvestMaps))).flatMap((one) => [...one.keys()]))
    : new Set();
  const observed = allowedMap ? new Set(goal.resources.flatMap((item) => Object.keys(harvestMaps(item)).map(Number))) : new Set();
  const charted = eligible.filter((map) => indicated.has(map) || observed.has(map));
  const maps = charted.length > 0 ? charted : eligible;
  const refused = new Set();
  let emptyLaps = 0;
  if (goal.exploration) goal.exploration.total = maps.length;
  let failedTrips = 0;

  // Pour des monstres précis : d'abord un tour de la zone pour leurs groupes.
  // S'il n'y en a aucun, un autre groupe par carte, pour que de nouveaux
  // apparaissent, jusqu'au premier qui convient.
  const hunt = goal.fight && goal.monsters.length > 0
    ? goal.hunt = { item: goal.item, dropTargets: goal.dropTargets, names: goal.monsters.map(monsterName).join(", "), found: 0, others: 0, kills: 0, tooBig: new Set(), any: false, told: new Set() }
    : undefined;

  for (;;) {
    const before = goal.progress();
    const found = hunt?.found;
    const others = hunt?.others;

    hunt?.tooBig.clear();
    let left = maps.filter((map) => !refused.has(map));
    let visited = 0;

    while (left.length > 0) {
      if (over(goal)) {
        return undefined;
      }

      const knownSpots = allowedMap ? new Set(goal.resources.flatMap((item) => Object.keys(harvestMaps(item)).map(Number))) : undefined;
      const priority = knownSpots ? left.filter((map) => knownSpots.has(map)) : [];
      const suggested = left.filter((map) => indicated.has(map));
      const preferred = priority.length > 0 ? await closest(priority) : undefined;
      const map = preferred ?? (suggested.length > 0 ? await closest(suggested) : undefined) ?? await closest(left);

      if (map === undefined) {
        // Aucune carte de la zone à pied, pas seulement les dernières du tour.
        if (visited === 0 && failedTrips === 0 && await zaapReaches(left) && await byZaap(left)) {
          continue;
        }

        break;
      }

      left = left.filter((other) => other !== map);

      // À chaque carte : la banque a pu changer cela entre-temps.
      showDoing(goal.doing ?? (goal.fight ? `Combat à ${zone.name}` : `Récolte à ${zone.name}`));

      if (!await go(map, { surfaceOnly: activeSearch?.surfaceOnly === true, allowedMap })) {
        if (stopping) {
          return undefined;
        }

        refused.add(map);
        failedTrips += 1;

        if (!allowedMap && failedTrips >= FAILED_TRIPS) {
          return `${FAILED_TRIPS} trajets ratés de suite${tripDetail([...refused])}`;
        }

        continue;
      }

      failedTrips = 0;
      visited += 1;
      const progress = goal.progress();
      if (goal.exploration) {
        goal.exploration.visited.add(map);
        for (const element of currentMap()?.elements ?? []) {
          if (element.skills?.some((skill) => goal.exploration.skills.has(Number(skill.id)))) {
            goal.exploration.spots.add(`${map}/${element.id}`);
          }
        }
      }

      await playMap(zone, goal, hunt);

      if (goal.progress() > progress) zaapsUseful();

      await claimAchievements(context);
      await placePoints(context, activeStat());
      await openContainers(context);
      await goal.tell?.();
      await emptyBags();
    }

    if (over(goal)) {
      return undefined;
    }

    if (visited === 0) {
      return "aucune carte accessible";
    }

    if (hunt !== undefined) {
      if (hunt.found > found) {
        emptyLaps = 0;
        continue;
      }

      emptyLaps += 1;

      const fought = hunt.others > others;
      const big = hunt.tooBig.size > 0 ? ` (${hunt.tooBig.size} vu(s), mais hors des limites${adaptive() ? " de la zone" : " des réglages"})` : "";

      if (emptyLaps >= (fought ? HUNT_LAPS : EMPTY_LAPS)) {
        return `aucun groupe à ma portée avec ${hunt.names} en ${emptyLaps} tours${big}`;
      }

      if (!hunt.any) {
        hunt.any = true;
        tellHunt(hunt, "none", `progression : aucun groupe à ma portée avec ${hunt.names} dans ${zone.name}${big}, je bats d'autres groupes pour en faire apparaître`);
      } else if (!fought) {
        await pause(RESPAWN);
      }

      continue;
    }

    if (goal.progress() > before) {
      emptyLaps = 0;
      continue;
    }

    emptyLaps += 1;

    if (goal.item !== undefined && !goal.fight && await isHarvestable(goal.item)) {
      if (goal.rotateHarvest) return "tour de récolte sans nouvel exemplaire";
      if (emptyLaps === EMPTY_LAPS) {
        botInfo(`progression : ${nameOf(goal.item)} n'est pas réapparu, je continue la récolte après une pause`);
      }
      await pause(RESPAWN);
      continue;
    }

    if (emptyLaps >= EMPTY_LAPS) {
      return `aucun groupe à ma portée en ${EMPTY_LAPS} tours`;
    }

    await pause(RESPAWN);
  }
}

// Les combats de la carte un par un, avec un repos avant chacun, puis la
// récolte. Les sacs trop pleins arrêtent les deux.
async function playMap(zone, goal, hunt) {
  let others = 0;

  while (goal.fight && !over(goal) && !bagsAbove({ percent: values.sacsMax })) {
    await recover();

    if (stopping) {
      return;
    }

    let trial = await speedTrial(zone, goal);
    if (trial !== undefined) {
      const candidate = trial.winner ?? trial.elements[trial.samples.length];
      if (candidate !== activeElement() && !await switchTo(candidate, context)) {
        trial.disabled = true;
        trial = undefined;
      }
    }

    const level = character().level;
    const { monsters, percent } = limitsOf(zone.id);
    const limits = {
      avoid: dummies,
      maxMonsters: monsters,
      maxMonsterLevel: level + values.margeMonstre,
      maxLevel: Math.floor(level * percent / 100),
      archmonsters: "avoid",
      maxFights: 1,
    };
    const previous = lastFight();
    let result;

    try {
      result = await attack({ ...limits, monsters: goal.monsters }, context);
    } catch (error) {
      if (trial !== undefined) trial.disabled = true;
      if (hunt !== undefined) noteHunt(hunt, goal.monsters, previous, true);
      throw error;
    }

    const trialFight = lastFight();
    if (hunt !== undefined && !result?.nothingToDo) {
      noteHunt(hunt, goal.monsters, previous, true);
    } else if (hunt !== undefined) {
      for (const actor of currentMap()?.actors ?? []) {
        if (actor.monsters?.some((monster) => goal.monsters.includes(monster.id))) {
          hunt.tooBig.add(actor.id);
        }
      }

      // Un seul autre groupe par carte : ensuite, ceux qui conviennent sont
      // cherchés de nouveau ici, puis sur les autres cartes.
      if (hunt.any && others === 0 && !over(goal)) {
        others += 1;
        try {
          result = await attack({ ...limits, monsters: [] }, context);
        } catch (error) {
          noteHunt(hunt, goal.monsters, previous, false);
          throw error;
        }

        if (!result?.nothingToDo) {
          hunt.others += 1;
          noteHunt(hunt, goal.monsters, previous, false);
        }
      }
    }

    if (result?.nothingToDo) {
      break;
    }

    if (trial !== undefined && trialFight !== previous && lastFight() === trialFight) {
      const fight = lastFight();
      const relevant = !goal.monsters?.length || fight.monsters.some((monster) => goal.monsters.includes(monster));
      if (!fight.alive) {
        trial.disabled = true;
      } else if (trial.winner === undefined && fight.durationMs > 0 && fight.monsters.length > 0 && relevant) {
        const restAt = Date.now();
        await recover();
        const recoveryMs = Date.now() - restAt;
        const score = Math.round((fight.durationMs + recoveryMs) / fight.monsters.length);
        trial.samples.push({ element: activeElement(), score, durationMs: fight.durationMs, recoveryMs });
        botInfo(`progression : essai stuff ${activeElement()} à ${zone.name} : ${Math.round(fight.durationMs / 1000)} s de combat, ${Math.round(recoveryMs / 1000)} s de récupération pour ${fight.monsters.length} monstre(s)`);
        if (trial.samples.length === trial.elements.length) {
          trial.winner = [...trial.samples].sort((a, b) => a.score - b.score)[0].element;
          botInfo(`progression : je garde le stuff ${trial.winner} pour farmer ${zone.name} (combat et récupération par monstre les plus rapides)`);
        }
      }
    }

    await goal.tell?.();
  }

  if ((values.recolter || goal.resources !== undefined) && !stopping && !bagsAbove({ percent: values.sacsMax })) {
    await recover();
    const what = goal.resources === undefined ? { jobs: GATHERING } : { resources: goal.resources };
    rememberHarvestSpots();

    await harvest({ ...what, myLevel: true, order: "nearest", bagsAbove: values.sacsMax }, context);
  }
}

async function speedTrial(zone, goal) {
  if (!goal.fight || !canSwitch()) return undefined;
  const ready = [];
  for (const element of chosenElements()) {
    if (await elementReady(element)) ready.push(element);
  }
  if (ready.length < 2) return undefined;

  const key = `${zone.id}/${goal.item ?? "zone"}/${(goal.monsters ?? []).join(",")}`;
  let trial = speedTrials.get(key);
  if (trial === undefined || trial.elements.join(",") !== ready.slice(0, 2).join(",")) {
    trial = { elements: ready.slice(0, 2), samples: [], winner: undefined, disabled: false };
    speedTrials.set(key, trial);
  }
  return trial.disabled ? undefined : trial;
}

// Une seule fois par recherche : avec un monstre rare, cela change souvent.
function tellHunt(hunt, what, message) {
  if (!hunt.told.has(what)) {
    hunt.told.add(what);
    botInfo(message);
  }
}

// Un combat compte pour la recherche si un monstre recherché y était vraiment :
// un autre groupe a pu attaquer le personnage entre-temps.
function noteHunt(hunt, monsters, previous, expected) {
  const fight = lastFight();

  if (fight === previous) {
    return;
  }

  if (hunt.dropTargets !== undefined) {
    if (fight.alive) {
      for (const { item, goal, monsters: targets } of hunt.dropTargets) {
        if (owned(item) < goal && fight.monsters.some((monster) => targets.includes(monster))) {
          dropFights(item, true);
          searchElapsed(item, true);
        }
      }
    }
  } else if (hunt.item !== undefined) {
    dropFights(hunt.item, true);
  }

  if (fight.monsters.some((monster) => monsters.includes(monster))) {
    hunt.found += 1;

    if (hunt.any && !stopping) {
      hunt.any = false;
      tellHunt(hunt, "found", `progression : groupe avec ${hunt.names} trouvé, je ne cherche plus que ceux-là`);
    }
  } else if (!expected) {
    hunt.kills += fight.alive ? fight.monsters.length : 0;
  } else {
    botWarn(`progression : combat sans ${hunt.names}, contre ${fight.monsters.map(monsterName).join(", ")} : le personnage a été attaqué, ou le groupe n'était pas celui affiché`);
  }
}

// Dans un donjon, toute la vie avant chaque combat : le 01/12/2026, le boss du
// Château Ensablé a battu le personnage, parti avec 72 % de sa vie.
async function recoverFully() {
  if (!stopping && lifeBelow({ percent: 100 })) {
    await restUp(100, "Se repose avant le prochain combat");
  }
}

async function recover() {
  if (!stopping && lifeBelow({ percent: values.vieMin })) {
    await restUp(100, revivedRest ? "Récupère sa vie après une mort" : "Se repose");
  }
}

// Assis jusqu'à upTo % de la vie. La fenêtre montre la vie qui remonte, et le
// temps qu'il reste au rythme vu depuis le début.
async function restUp(upTo, why) {
  const before = currentDoing();
  const start = { at: Date.now(), life: Number(character().life ?? 0) };

  showDoing(() => restText(why, upTo, start));

  try {
    await rest({ upTo }, context);
  } finally {
    showDoing(before);
  }
}

function restText(why, upTo, start) {
  const life = Number(character().life ?? 0);
  const goal = Math.ceil(Number(character().maxLife ?? 0) * upTo / 100);
  const seconds = (Date.now() - start.at) / 1000;
  const rate = seconds >= 10 ? (life - start.life) / seconds : 0;
  const minutes = rate > 0 ? Math.ceil((goal - life) / rate / 60) : 0;

  return `${why} : ${life} / ${goal} PV${minutes > 0 ? `, encore ${minutes} min environ` : ""}`;
}

// Va en banque quand les sacs sont trop pleins. Un trajet refusé ne doit pas
// arrêter le bot : Astrub sert de recours, puis le dépôt est réessayé.
async function emptyBags() {
  if (stopping || !bagsAbove({ percent: values.sacsMax })) {
    return;
  }

  const fromIncarnam = values.portail && await inIncarnam();

  if (fromIncarnam) {
    botInfo("progression : sacs pleins, je passe par Astrub");

    if (!await toAstrub()) {
      if (stopping) {
        return;
      }

      throw new FinalError("les sacs sont pleins et le portail vers Astrub n'a pas pu être rejoint");
    }
  }

  await sellHarvest();

  if (stopping) {
    return;
  }

  botInfo("progression : sacs pleins, direction la banque");

  while (!stopping && !await goToBank()) {
    addNotice("blocage", "Banque", "sacs pleins : aucune salle bancaire atteinte, nouvelle tentative via Astrub dans 30 secondes");
    showDoing("Réessaie la banque d'Astrub");
    await sleep(30000);
  }

  if (stopping) return;

  await depositBags();

  if (!stopping && bagsAbove({ percent: values.sacsMax })) {
    throw new FinalError("les sacs sont encore trop pleins après la banque");
  }

  if (fromIncarnam && !stopping && !await go(PORTAL) && !stopping) {
    throw new Error("je n'arrive pas à revenir à Incarnam après la banque");
  }
}

// Met les sacs en banque, et retient ce qu'elle n'a pas voulu : le redemander à
// chaque visite prend du temps.
async function depositBags(look = false) {
  for (const item of await depositAll(await kept(), context, { look, takeKamas: handlesKamas() })) {
    bankRefuses.add(item);
  }
}

// Ce qui reste toujours dans les sacs : les objets choisis, l'arme de chasse,
// le trousseau, les clefs, les pièces de stuff et ce que la banque refuse.
async function kept() {
  return [KEYRING, ...bankRefuses, ...await allGear(keptElements()), ...(values.garder ?? []), ...(values.armeChasse > 0 ? [values.armeChasse] : []), ...dungeons.flatMap((dungeon) => dungeon.keys.map((key) => key.id))];
}

// Va à la banque la plus proche et dit si le personnage est devant un banquier.
// Essaie la suivante quand un trajet échoue ou qu'une salle n'a pas de PNJ.
async function goToBank() {
  if (stopping) return false;
  await dismissInterface();
  showDoing("Va à la banque");

  const missed = new Set();

  for (let i = 0; i < BANK_TRIES && !stopping; i += 1) {
    const banks = (await bankMaps()).filter((map) => !missed.has(map));
    const bank = await closest(banks);

    if (bank === undefined) {
      if (await byZaap(banks)) {
        continue;
      }
      break;
    }

    missed.add(bank);

    if (await go(bank) && await bankerHere()) {
      return !stopping;
    }
  }

  // Les choix « banque la plus proche » peuvent tourner entre plusieurs
  // zaaps et épuiser les essais. Revenir au point connu d'Astrub, puis entrer
  // dans sa banque, sans demander un quatrième trajet approximatif.
  if (stopping) return false;
  botInfo("progression : banques proches inaccessibles, je passe par le zaap et la banque d'Astrub");
  if (Number(currentMap()?.mapId ?? 0) !== ASTRUB) {
    if (values.zaaps) await takeZaap(ASTRUB, context, { fromDungeon: true, moveAway });
    if (Number(currentMap()?.mapId ?? 0) !== ASTRUB && !await go(ASTRUB)) return false;
  }
  for (let attempt = 0; attempt < 3 && !stopping; attempt += 1) {
    if (await go(ASTRUB_BANK) && await bankerHere()) return true;
    await ready(context);
    await sleep(2000);
  }
  return false;
}

// Passe une fois par la banque hors d'Incarnam, pour savoir ce qu'elle
// contient avant de chercher ce qui manque.
async function discoverBank() {
  const known = bankKnown();

  if (stopping || Date.now() - bankTried < BANK_RETRY || known && !bankOld()
    || !(values.refarm || values.donjons || values.equipement) || await inIncarnam()) {
    return;
  }

  bankTried = Date.now();

  if (!await goToBank()) {
    return;
  }

  botInfo(known
    ? "progression : la banque n'a pas été vue depuis longtemps, je regarde si elle contient des pièces utiles"
    : "progression : première visite à la banque, pour savoir ce qu'elle contient");
  await depositBags(true);
}

// Ce qu'il manque : le stuff de la tranche, les clefs des donjons à faire, et
// celles des donjons dont un boss donne une ressource manquante. Hors
// d'Incarnam, rien tant que la banque n'est pas connue.
async function missingItems() {
  if (!bankKnown() && !await inIncarnam()) {
    return new Map();
  }

  const gear = await wantedGear();
  const keysOf = (some) => some.flatMap((dungeon) => dungeon.keys.flatMap((key) => Array(key.quantity).fill(key.id)));
  const planned = values.donjons ? dungeons.filter((dungeon) => allowed(dungeon) && !canResume(dungeon) && doneCount(dungeon.id) < values.donjonFois) : [];
  const first = await missingFor([...gear, ...keysOf(planned)]);

  if (!values.donjons) {
    return first;
  }

  const again = [];

  for (const dungeon of dungeons) {
    if (allowed(dungeon) && !planned.includes(dungeon) && await givesMissing(dungeon, first)) {
      again.push(dungeon);
    }
  }

  return again.length === 0 ? first : missingFor([...gear, ...keysOf([...planned, ...again])]);
}

// L'arme de chasse s'il en faut une, puis le stuff à porter.
async function wantedGear() {
  const gear = (await bothGear()).filter((item) => !isBought(item));

  return [...(await needsHunting() ? [values.armeChasse] : []), ...gear, ...(needRikiki() ? [15990] : [])];
}

function needRikiki() {
  return values.donjons && dungeons.some((dungeon) => dungeon.id === 88 && allowed(dungeon)
    && doneCount(dungeon.id) < values.donjonFois) && owned(15990) === 0;
}

// Préparation des quêtes d'accès quand les objectifs habituels sont épuisés.
// Les objets de quête donnés par les PNJ ne s'achètent pas.
const ACCESS_MATERIALS = [
  { area: 1, name: "Intrusion chez les wabbits", items: [[1455, 1], [1456, 1], [1457, 1], [1458, 1]] },
  { area: 2, name: "Partir un jour sans retour", items: [[641, 1, 1019], [16487, 1, 1019], [643, 1, 1021], [2539, 2, 1021]], crafts: [1019, 1021] },
  { area: 78, name: "Le réveil de Pandala", items: [[885, 5], [421, 50]] },
];
const accessMaterialAside = new Set();
const accessRetry = new Map();

async function prepareAccessMaterials(zones, onlyArea) {
  if (!bankKnown() || !values.refarm || stopping || await inIncarnam()) return false;

  for (const plan of ACCESS_MATERIALS.filter((one) => !verified(one.area) && (onlyArea === undefined || one.area === onlyArea))) {
    for (const [item, quantity, product] of plan.items) {
      if (product !== undefined && owned(product) > 0) continue;
      let missing = quantity - owned(item);
      if (missing <= 0 || accessMaterialAside.has(item)) continue;

      if (await farmQuestItem(zones, item, quantity, plan.name, owned)) return true;
      if (stopping || modeChanged()) return false;
      missing = quantity - owned(item);
      if (missing <= 0) return true;

      if ((await buyBlock(item)) === undefined) {
        showGoal([{ title: `Préparer ${plan.name}`, kind: "achat", item, detail: `acheter ${missing} ${nameOf(item)} après recherche infructueuse` }]);
        await buyResources(new Map([[item, missing]]));
        return true;
      }

      accessMaterialAside.add(item);
      addNotice("objet", `${plan.name} : ${nameOf(item)}`, `${missing} manquants : aucune zone de recherche accessible et achat indisponible`);
    }

    for (const item of plan.crafts ?? []) {
      if (owned(item) > 0 || accessMaterialAside.has(item)) continue;
      const recipe = await craftRecipe(item);
      if (recipe === undefined || (jobLevel(recipe.job) ?? 0) < recipe.level) {
        accessMaterialAside.add(item);
        addNotice("fabrication", nameOf(item), recipe === undefined
          ? "recette inconnue" : `${nameOfJob(recipe.job)} niveau ${recipe.level} requis (actuel : ${jobLevel(recipe.job) ?? 0})`);
        continue;
      }
      if (recipe.ingredients.some(({ id, quantity }) => owned(id) < quantity)) continue;
      showGoal([{ title: `Préparer ${plan.name}`, kind: "fabrication", item, detail: `fabriquer ${nameOf(item)} pour l'accès` }]);
      const problem = await craftOne(recipe);
      if (problem !== undefined) {
        accessMaterialAside.add(item);
        addNotice("fabrication", nameOf(item), `quête ${plan.name} : ${problem}`);
      }
      return true;
    }
  }

  return false;
}

// Le stuff des éléments choisis, tranche après tranche. Dans une tranche, les
// pièces dont les métiers sont assez hauts d'abord, celles qui en demandent un
// à monter à la fin ; à égalité, celles de l'élément principal d'abord.
async function bothGear() {
  const gear = [];

  for (const tier of await desiredTiers(chosenElements())) {
    const pieces = [...new Set(tier)];

    // Avant le niveau 20, la panoplie de l'Aventurier garde son ordre.
    gear.push(...(starting() ? pieces : await readyFirst(pieces)));
  }

  return [...new Set(gear)];
}

async function readyFirst(pieces) {
  const ready = [];
  const later = [];

  for (const item of pieces) {
    (isBought(item) || (await lowJobs(item)).size === 0 ? ready : later).push(item);
  }

  return [...ready, ...later];
}

// La classe et les éléments, au lancement puis quand ils changent : un élément
// choisi peut attendre son premier stuff.
function tellElements() {
  keepBreed();

  const found = breed();
  const chosen = chosenElements();
  const waiting = keptElements().filter((one) => !chosen.includes(one) && one !== found?.element);
  const key = `${found?.slug} ${chosen.join()} ${waiting.join()}`;

  if (key === elementsTold) {
    return;
  }

  elementsTold = key;

  if (found === undefined) {
    botWarn("progression : la classe du personnage n'est pas encore connue : pas de stuff à chercher avant son premier combat ou sa prochaine connexion");
    return;
  }

  botInfo(`progression : ${found.name}, ${chosen.length > 1 ? "éléments" : "élément"} : ${chosen.join(", ")}`);

  for (const element of waiting) {
    const first = firstTier(element);
    const instead = element === wantedElement() ? `, ${mainElement()} en attendant` : "";

    botWarn(`progression : ${found.name} ${element} : ${first === undefined ? "je ne connais aucun stuff" : `le premier stuff que je connais est celui du niveau ${first}`}${instead}`);
  }
}

async function needsHunting() {
  const item = values.armeChasse;

  // L'arme du stuff est déjà une arme de chasse.
  if (values.equipement && (await wearable(activeElement())).some(isWeapon)) {
    return false;
  }

  return item > 0 && !hunting() && !weaponAside && isHunting(item)
    && Number(record("items", item)?.level ?? Infinity) <= (character().level ?? 0);
}

// Équipe l'arme de chasse dès qu'elle est dans les sacs. Un refus du jeu
// n'arrête pas le script : il continue avec l'arme portée.
async function equipHunting() {
  if (stopping || !await needsHunting() || !((itemCount(values.armeChasse) ?? 0) > 0)) {
    return;
  }

  try {
    await equip({ items: [values.armeChasse] }, context);
    botInfo(`progression : ${nameOf(values.armeChasse)} équipé`);
  } catch (error) {
    weaponAside = true;
    botWarn(`progression : ${nameOf(values.armeChasse)} n'a pas pu être équipé : ${error?.message ?? error}`);
  }
}

// Fabrique le premier objet faisable, et dit s'il l'a fait. Une recette dont
// l'atelier ou les ingrédients sont hors d'atteinte, ou que le jeu refuse, est
// laissée de côté jusqu'au prochain lancement.
async function craftNext() {
  if (stopping || !values.fabriquer || !bankKnown() && !await inIncarnam()) {
    return false;
  }

  const incarnam = await inIncarnam();
  const { ready: recipes } = await planCrafts(await craftTargets(), craftsAside);

  for (const recipe of recipes) {
    if (stopping) {
      return false;
    }

    // Pas de banque à Incarnam : ce qu'elle contient attendra Astrub.
    if (incarnam && notInBags(recipe).length > 0) {
      continue;
    }

    const target = recipe.targetItem ?? recipe.item;
    const dungeon = dungeons.find((one) => allowed(one) && !canResume(one)
      && doneCount(one.id) < values.donjonFois && one.keys.some((key) => key.id === target));
    const why = dungeon ? `préparer la clé pour ${dungeon.name}`
      : target === 15990 ? "accéder au Cache de Kankreblath"
      : target === values.armeChasse ? "équiper une arme de chasse"
      : "compléter le stuff en cours";
    await setAim({ craft: recipe, why });
    if (await craftOrPutAside(recipe)) {
      return !stopping;
    }
  }

  return false;
}

// Le stuff puis les clefs : ce qui a droit aux ingrédients, dans l'ordre.
async function craftTargets() {
  const keys = values.donjons
    ? dungeons.filter((dungeon) => allowed(dungeon) && !canResume(dungeon) && doneCount(dungeon.id) < values.donjonFois)
      .flatMap((dungeon) => dungeon.keys.flatMap((key) => Array(key.quantity).fill(key.id)))
    : [];

  return [...await wantedGear(), ...keys];
}

// Les étapes de l'objectif, pour la fenêtre du Mac.
function pieceAim(item) {
  return { title: `Obtenir ${nameOf(item)}`, kind: "equipement", item };
}

function jobAim(job, target) {
  return Number.isFinite(target)
    ? { title: `Monter ${nameOfJob(job)} au niveau ${target}`, kind: "metier", job, read: () => ({ have: Math.min(jobLevel(job) ?? 0, target), need: target }) }
    : { title: `Monter ${nameOfJob(job)}`, kind: "metier", job };
}

function dungeonAim(dungeon) {
  return { title: `Faire ${dungeon.name}`, kind: "donjon" };
}

function keyAim(dungeon, { item, job, target }) {
  return [dungeonAim(dungeon), pieceAim(item), ...(job === undefined ? [] : [jobAim(job, target)])];
}

function craftAim({ item, times = 1 }) {
  return { title: `Fabriquer ${times > 1 ? `${times} x ` : ""}${nameOf(item)}`, kind: "fabrication", item };
}

// L'objectif d'une étape : pourquoi (aim), puis ce qu'il faut faire. Chaque
// étape dit pourquoi elle est là, le plus précisément possible.
async function setAim(step) {
  const steps = [];

  for (const one of step.aim ?? []) {
    steps.push(one.kind === "equipement" && one.item !== undefined ? await explainPiece(one) : one);
  }

  const piece = (step.aim ?? []).find((one) => one.kind === "equipement" && one.item !== undefined)?.item;
  const forPiece = piece === undefined ? "" : ` pour ${nameOf(piece)}`;
  const training = steps.find((one) => one.kind === "metier" && one.job !== undefined);
  const craftPurpose = training === undefined ? undefined
    : `Pour ${training.title.charAt(0).toLowerCase()}${training.title.slice(1)}`;

  if (step.made !== undefined && step.made !== step.craft?.item) {
    const times = step.count ?? 1;
    const parts = (await recipeOf(step.made)).map(([item, count]) => ({ item, need: count * times }));
    const head = "la recette qui fait monter le métier le plus vite pour l'effort";

    steps.push({
      ...craftAim({ item: step.made, times }),
      purpose: craftPurpose,
      detail: head,
      ...(parts.length === 0 ? {} : { read: () => partsRead(parts, head) }),
    });
  }

  if (step.craft !== undefined) {
    const target = step.craft.targetItem;
    const parent = target && target !== step.craft.item ? `pour fabriquer ${nameOf(target)}` : "";
    const context = step.why ?? steps.filter((one) => one.item !== step.craft.item)
      .map((one) => one.title).join(" puis ");
    const detail = [parent, !craftPurpose && context ? `pour ${context.charAt(0).toLowerCase()}${context.slice(1)}` : ""]
      .filter(Boolean).join(" · ");
    steps.push({ ...craftAim(step.craft), purpose: craftPurpose,
      detail: detail || (craftPurpose ? undefined : `tous les ingrédients sont là${forPiece}`) });
  } else if (step.search !== undefined) {
    const { item, goal, zone, monsters = [] } = step.search;
    const how = monsters.length > 0
      ? `drop sur ${[...new Set(monsters.map(monsterName))].slice(0, 3).join(", ")}`
      : "récolte";

    steps.push({
      title: `Trouver ${nameOf(item)}`,
      detail: `${how} à ${zone.name}${step.why === undefined ? forPiece : `, pour ${step.why}`}`,
      kind: "recherche",
      item,
      harvestable: await isHarvestable(item),
      ...chainOf(step.chain),
      read: () => ({ have: Math.min(owned(item), goal), need: goal }),
    });
  } else if (step.buy !== undefined) {
    for (const [item, quantity] of step.buy) {
      const chain = step.chains?.get(item);
      const blocked = (chain ?? []).filter((one) => !one.ok);

      steps.push({
        title: `Acheter ${quantity} ${nameOf(item)}`,
        kind: "achat",
        item,
        detail: blocked.length > 0 ? `${blocked.map((one) => `${one.way} : ${one.why}`).join(" · ")}${forPiece}` : `introuvable autrement à portée${forPiece}`,
        ...chainOf(chain),
      });
    }

    buyWhy = { aim: steps.filter((one) => one.kind !== "achat"), buys: steps.filter((one) => one.kind === "achat") };
  } else if (step.dungeon !== undefined) {
    const { item, goal, dungeon } = step;
    const droppers = await droppersIn(item, dungeon);
    const skip = droppers.others.length > 0 && bossLost(dungeon) ? " · boss évité (il m'a battu), je ressors avant lui" : "";

    steps.push({
      ...dungeonAim(dungeon),
      title: `Faire ${dungeon.name} pour ${nameOf(item)}`,
      detail: `ressource cherchée (pas l'équipement) : ${nameOf(item)}${forPiece}, drop sur ${droppers.text}${skip}`,
      item,
      ...chainOf(step.chain),
      read: () => ({ have: Math.min(owned(item), goal), need: goal }),
    });
  }

  aimed = step.craft !== undefined;
  showGoal(steps);
}

// Les moyens essayés pour la fenêtre, seulement quand un autre a bloqué avant.
function chainOf(chain) {
  return chain !== undefined && chain.some((one) => !one.ok)
    ? { chain: chain.map(({ way, why, ok, kind }) => ({ way, ...(why === undefined ? {} : { why }), ok, kind })) }
    : {};
}

// Une pièce d'équipement : à quel stuff elle sert, et comment elle viendra
// (fabriquée, achetée ; jamais cherchée en drop).
async function explainPiece(shown) {
  const item = shown.item;
  const recipe = await craftRecipe(item);
  const missing = recipe === undefined ? new Map() : await missingFor([item]);
  const lacking = [...missing].slice(0, 3).map(([one, count]) => `${count} ${nameOf(one)}`).join(", ");
  const how = isBought(item)
    ? "à acheter"
    : recipe === undefined
      ? "sans recette"
      : `à fabriquer (${nameOfJob(recipe.job)} ${recipe.level})${missing.size > 0 ? `, il manque ${lacking}${missing.size > 3 ? "…" : ""}` : ", tout est là"}`;

  const step = {
    ...shown,
    title: `${isBought(item) ? "Acheter" : recipe === undefined ? "Obtenir" : "Fabriquer"} ${nameOf(item)}`,
    detail: [stuffOf(item), how].filter(Boolean).join(" · "),
  };

  if (isBought(item) || recipe === undefined) {
    return step;
  }

  // La barre : les ressources de la recette, récoltées, droppées ou achetées,
  // relues à chaque écriture de la fenêtre.
  const parts = (await partsOf([item])).filter((part) => part.need > 0);
  const head = [stuffOf(item), `à fabriquer (${nameOfJob(recipe.job)} ${recipe.level})`].filter(Boolean).join(" · ");

  return { ...step, read: () => partsRead(parts, head) };
}

// La barre et la liste des ressources d'une fabrication, relues à chaque
// écriture de la fenêtre : celles qui manquent d'abord.
function partsRead(parts, head) {
  const now = parts.map((part) => ({ ...part, have: Math.min(owned(part.item), part.need) }));
  const left = now.filter((part) => part.have < part.need);
  const done = now.length - left.length;

  return {
    have: now.reduce((sum, part) => sum + part.have, 0),
    need: now.reduce((sum, part) => sum + part.need, 0),
    detail: left.length === 0
      ? `${head} · toutes les ressources sont là`
      : `${head} · ${left.length} ressource${left.length > 1 ? "s" : ""} à réunir${done > 0 ? `, ${done} complète${done > 1 ? "s" : ""}` : ""}`,
    parts: [...left, ...now.filter((part) => part.have >= part.need)]
      .map((part) => ({ name: nameOf(part.item), icon: iconOf(part.item), have: part.have, need: part.need })),
  };
}

// « stuff 60 eau », pour une pièce du parcours.
function stuffOf(item) {
  const path = lastPaths.find((one) => one.pieces?.some((piece) => piece.item === item));

  return path === undefined ? undefined : `stuff ${path.target} ${path.element}, niveau ${Number(record("items", item)?.level ?? 0)}`;
}

// Qui donne un objet dans un donjon : le boss, les autres monstres.
async function droppersIn(item, dungeon) {
  const origin = await originOf(item);
  const inside = new Set();

  for (const [zone, monsters] of origin.monsters) {
    if (Number(record("sub_areas", zone)?.dungeon_id ?? -1) === dungeon.id) {
      monsters.forEach((monster) => inside.add(monster));
    }
  }

  const bosses = dungeon.bosses.filter((boss) => inside.has(boss));
  const others = [...inside].filter((monster) => !dungeon.bosses.includes(monster));
  const names = [
    ...others.slice(0, 3).map(monsterName),
    ...bosses.map((boss) => `${monsterName(boss)} (boss)`),
  ];

  if (names.length === 0 && origin.dungeons.has(dungeon.id)) {
    names.push("le boss");
  }

  return { others, bosses, text: names.join(", ") || "les monstres du donjon" };
}

// Pourquoi ce donjon : ce qui manque et qu'il donne, sinon l'XP.
async function dungeonWhy(dungeon, missing) {
  const found = [];

  for (const item of missing.keys()) {
    if (gives(dungeon, await originOf(item))) {
      found.push(nameOf(item));
    }
  }

  return found.length > 0
    ? `pour les ressources ${found.slice(0, 3).join(", ")}${found.length > 3 ? "…" : ""}`
    : `XP et ressources : fait ${doneCount(dungeon.id)} fois sur ${values.donjonFois}, de mon niveau`;
}

// Le boss l'a battu : tant qu'il n'a pas pris « niveauxRetenter » niveaux, une
// ressource qui tombe sur les autres monstres s'y cherche sans lui.
function bossLost(dungeon) {
  const at = load("bossLost")?.[dungeon.id];

  return at !== undefined && (character().level ?? 0) < Number(at) + values.niveauxRetenter
    || retryLevel(dungeon) > (character().level ?? 0);
}

function setBossLost(dungeon) {
  store("bossLost", { ...load("bossLost") ?? {}, [dungeon.id]: character().level ?? 0 });
}

// Ce qui devrait venir ensuite. Seulement pour la fenêtre : l'ordre réel dépend
// de ce qui est possible au moment venu.
async function planView(zones) {
  if (!viewOn()) {
    return;
  }

  try {
    const level = character().level ?? 0;
    const plans = [];

    for (const piece of (await wantedGear()).filter((item) => owned(item) === 0).slice(0, NEXT_PIECES)) {
      const missing = (await missingFor([piece])).size;
      const needs = [...await lowJobs(piece)].filter(([, target]) => Number.isFinite(target))
        .map(([job, target]) => `${nameOfJob(job)} ${jobLevel(job) ?? 0}/${target}`);

      if (missing > 0) {
        needs.push(`${missing} ingrédient${missing > 1 ? "s" : ""} à trouver`);
      }

      plans.push({ ...pieceAim(piece), title: `Fabriquer ${nameOf(piece)}`, detail: [stuffOf(piece), needs.join(", ") || "tout est prêt"].filter(Boolean).join(" · ") });
    }

    for (const item of await allPiecesToBuy()) {
      plans.push({ ...pieceAim(item), detail: `à acheter${levelText(item)}${piecePoor.has(item) ? `, ${piecePoor.get(item)} kamas à avoir` : ""}` });
    }

    const dungeon = values.donjons
      ? dungeons.filter((one) => usable(one) && doneCount(one.id) < values.donjonFois).sort((a, b) => dungeonTier(a) - dungeonTier(b))[0]
      : undefined;

    if (dungeon !== undefined) {
      plans.push({ ...dungeonAim(dungeon), detail: dungeonTier(dungeon) > level ? `au niveau ${dungeonTier(dungeon)}` : "niveau atteint" });
    }

    const zone = zones.find((one) => one.tier <= level && one.area !== INCARNAM && !unreachable.has(one.id)
      && !(values.zonesExclues ?? []).includes(one.id) && killsIn(one.id) < values.monstresParZone);

    if (zone !== undefined) {
      plans.push({ title: `Farmer ${zone.name}`, kind: "combat", detail: `${killsIn(zone.id)}/${values.monstresParZone} monstres` });
    }

    showNext(plans);
    lastPaths = starting() ? [] : await Promise.all(chosenElements().map((element) => tierPath(element, chosenElements())));
    showPaths(lastPaths);
  } catch {
    // La fenêtre garde les étapes d'avant.
  }
}

async function craftOrPutAside(recipe) {
  // Une pièce ou une clef dont tout est prêt n'a pas d'autre étape.
  if (!aimed) {
    showGoal([craftAim(recipe)]);
  }

  aimed = false;

  const problem = await craftOne(recipe);

  forgetAnnounce();

  if (problem === RECOUNTED) {
    botInfo(`progression : il manque des ingrédients à la banque pour ${nameOf(recipe.item)}, je recompte`);

    return true;
  }

  if (problem !== undefined && !stopping) {
    botWarn(`progression : ${nameOf(recipe.item)} n'a pas été fabriqué : ${problem}`);
    craftsAside.add(recipe.item);
    if (problem === "atelier introuvable" || problem === "aucun atelier à portée") {
      workshopRetry.set(recipe.item, { skill: recipe.skill, after: Date.now() + 120000 });
    }
  }

  return problem === undefined;
}

// Prend à la banque les pièces utiles qui y sont, même d'un autre personnage
// du compte, plutôt que de les fabriquer : le stuff voulu, la meilleure pièce
// de chaque emplacement en attendant, et l'arme de chasse.
async function takeGear() {
  if (stopping || !values.equipement && !(values.armeChasse > 0)) {
    return;
  }

  const gear = values.equipement
    ? [...await bothGear(), ...(await Promise.all(chosenElements().map((element) => bankedGear(element)))).flat()]
    : [];
  const wanted = await needsHunting() ? [...gear, values.armeChasse] : gear;
  const banked = [...new Set(wanted)].filter((item) => !notWithdrawn.has(item) && (itemCount(item) ?? 0) === 0 && inBank(item) > 0);

  if (banked.length > 0 && !await inIncarnam()) {
    botInfo(`progression : à prendre à la banque : ${banked.map(nameOf).join(", ")}`);

    if (await goToBank()) {
      await withdraw({ items: banked, upTo: 1, ...bankKamas() }, context);
    }

    for (const item of stopping ? [] : banked.filter((id) => (itemCount(id) ?? 0) === 0)) {
      notWithdrawn.add(item);
      botWarn(`progression : ${nameOf(item)} n'a pas pu être pris à la banque`);
    }
  }
}

// Équipe les pièces à porter qui sont dans les sacs.
async function wearGear() {
  if (stopping || !values.equipement) {
    return;
  }

  const best = await wearable(activeElement());

  const count = toWear(best).length;

  if (count > 0) {
    await wear(best, context, count >= WHOLE_GEAR ? activeElement() : undefined);
  }
}

// La prochaine étape pour le stuff, avant les zones : chercher les ingrédients
// d'une pièce, monter le métier qui la fabrique s'il est trop bas, ou, quand
// rien de cela n'est possible, chercher la pièce elle-même sur les monstres.
async function gearStep(zones) {
  levelWanted = undefined;

  if (stopping || !values.equipement || !bankKnown() && !await inIncarnam()) {
    return undefined;
  }

  // Avant le niveau 20 : l'arme de chasse, puis la panoplie de l'Aventurier.
  const gear = [...(starting() && await needsHunting() ? [values.armeChasse] : []), ...(await bothGear()).filter((item) => !isBought(item)), ...(needRikiki() ? [15990] : [])];
  const pending = gear.filter((item) => owned(item) === 0);
  const ready = [];
  const collecting = [];
  // Dans la tranche en cours, débloquer d'abord la fabrication d'une pièce
  // dont les ressources sont déjà disponibles, même si son métier est trop bas.
  for (const item of pending) {
    const list = (await missingFor([item])).size === 0 ? ready : collecting;
    list.push(item);
  }
  const pieces = [...ready, ...collecting];

  const incarnam = await inIncarnam();
  const find = (item, quantity) => findSearch(zones, item, quantity, incarnam);
  const together = await missingFor(pieces);
  const plan = await planCrafts(await craftTargets(), craftsAside);
  const keys = await keyTools(zones, find, incarnam);

  let before = new Map();

  chains.clear();

  // Un donjon déjà perdu passe après les autres pièces.
  let later;

  for (const [index, piece] of pieces.entries()) {
    // Ce que cette pièce ajoute à ce qui manque : les précédentes se servent
    // d'abord. La recherche, elle, en prend assez pour toutes.
    const after = await missingFor(pieces.slice(0, index + 1));
    const missing = [...after.keys()].filter((item) => after.get(item) > (before.get(item) ?? 0));
    const jobs = await lowJobs(piece);
    const searches = [];

    before = after;

    // La panoplie de l'Aventurier vient des monstres. Elle n'est fabriquée que
    // si aucune zone ne la donne de ce côté, ou après trop de combats pour rien.
    if (isStarter(piece) && !gearAside.has(piece)) {
      const drop = await find(piece, 1);

      if (drop !== undefined) {
        return { search: drop };
      }

      if (await dropsLater(zones, piece, incarnam)) {
        continue;
      }
    }

    for (const item of missing) {
      const chain = [];

      searches.push(await chooseWay(item, together.get(item), { keys, find, zones, incarnam }, chain));
      chains.set(item, chain);
    }

    let reason = !values.fabriquer ? "la fabrication est désactivée" : "sa fabrication a échoué ou a été refusée";

    if (values.fabriquer && !craftsAside.has(piece) && searches.some((search) => search === undefined)) {
      reason = `je ne peux pas chercher maintenant ${missing.filter((item, i) => searches[i] === undefined)
        .map((item) => `${together.get(item)} ${nameOf(item)}`).join(", ")}`;
    }

    if (values.fabriquer && !craftsAside.has(piece) && searches.every((search) => search !== undefined)) {
      let blocked = false;

      for (const [job, target] of jobs) {
        const step = await trainingStep(job, target, { zones, plan, aside: craftsAside, find, buy: buyFor(zones, { fallback: true }), ...dungeonsFor(keys) });

        if (step !== undefined && !(incarnam && step.craft !== undefined && notInBags(step.craft).length > 0)) {
          botInfo(`progression : ${nameOf(piece)} demande le métier ${nameOfJob(job)} au niveau ${target} (il est niveau ${jobLevel(job) ?? 0}), je le monte`);

          return trainingResult(step, job, target, piece);
        }

        blocked = true;
        reason = `je ne peux pas monter maintenant le métier ${nameOfJob(job)}${target === Infinity ? "" : ` au niveau ${target}`}`;
      }

      if (!blocked) {
        if (searches.length > 0) {
          const wanted = pieces.slice(0, index + 1);

          // Les donjons d'abord : leurs monstres donnent souvent le reste.
          const inside = searches.find((search) => search.dungeon !== undefined);
          const start = async () => {
            const tell = await announce(nameOf(piece), `${nameOf(piece)} à fabriquer`, () => partsOf(wanted), nameOf);

            // Les achats en dernier, quand il ne manque plus rien d'autre.
            if (inside === undefined) {
              const search = searches.find((one) => one.buy !== true);
              const buy = new Map(missing.map((item) => [item, together.get(item)]));

              if (search === undefined) {
                const shared = await sharedHuntBeforeBuy(buy, together, (item, quantity) =>
                  itemsAside.has(item) ? undefined : find(item, quantity));
                if (shared !== undefined) {
                  botInfo(`progression : je termine le farm de ${nameOf(shared.item)} avant d'acheter les ingrédients manquants de ${nameOf(piece)}`);
                  return { search: { ...shared, needs: together }, tell, why: "compléter les équipements avec les drops du même farm", aim: [pieceAim(piece)] };
                }
              }

              return search === undefined
                ? { buy, aim: [pieceAim(piece)], chains: new Map(missing.map((item) => [item, chains.get(item)])) }
                : { search: { ...search, needs: together }, tell, why: `fabriquer ${nameOf(piece)}`, aim: [pieceAim(piece)], chain: chains.get(search.item) };
            }

            if (inside.key !== undefined) {
              return { ...await startKey(inside.dungeon, inside.key), aim: [pieceAim(piece), ...keyAim(inside.dungeon, inside.key)], chain: chains.get(inside.item) };
            }

            return { ...inside, tell, aim: [pieceAim(piece)], chain: chains.get(inside.item) };
          };

          if (inside !== undefined && retryLevel(inside.dungeon) > 0) {
            later ??= start;
            continue;
          }

          return start();
        }

        // Tout est là : elle sera fabriquée dès que possible.
        continue;
      }
    }

    // Un donjon demande seulement un niveau de plus : les zones le donneront.
    if (values.fabriquer && !craftsAside.has(piece)) {
      const locked = await lockedDungeon(missing.filter((item, i) => searches[i] === undefined), incarnam);

      if (locked !== undefined) {
        const level = dungeonTier(locked);

        if (level <= (levelWanted ?? Infinity)) {
          levelWhy = `${nameOf(piece)} demande ${locked.name}, faisable au niveau ${level}`;
        }

        levelWanted = Math.min(levelWanted ?? Infinity, level);

        if (!levelsTold.has(`${piece}/${locked.id}/${level}`)) {
          levelsTold.add(`${piece}/${locked.id}/${level}`);
          botInfo(`progression : ${nameOf(piece)} demande ${locked.name}, à faire au niveau ${level} : je monte d'abord de niveau`);
        }

        continue;
      }
    }

    // Une pièce d'équipement n'est jamais cherchée en drop : si elle tombe,
    // tant mieux. Elle attend de pouvoir être fabriquée ou achetée.
    if (!piecesTold.has(`${piece}/${reason}`)) {
      piecesTold.add(`${piece}/${reason}`);
      botInfo(`progression : ${nameOf(piece)} attendra : ${reason} (je ne la cherche pas en drop)`);
    }
  }

  // Les pièces achetées ou trouvées : leur métier doit suivre quand même.
  const finished = (await Promise.all(chosenElements().map((element) => finishedGear(element)))).flat().filter((item) => !isBought(item));

  for (const piece of values.fabriquer ? [...new Set([...finished, ...gear])].filter((item) => owned(item) > 0 && !isStarter(item)) : []) {
    for (const [job, target] of await lowJobs(piece)) {
      const step = await trainingStep(job, target, { zones, plan, aside: craftsAside, find, buy: buyFor(zones, { fallback: true }), ...dungeonsFor(keys) });

      if (step !== undefined && !(incarnam && step.craft !== undefined && notInBags(step.craft).length > 0)) {
        botInfo(`progression : pour savoir fabriquer ${nameOf(piece)}, je monte ${nameOfJob(job)} au niveau ${target} (il est niveau ${jobLevel(job) ?? 0})`);

        return trainingResult(step, job, target, piece);
      }
    }
  }

  return later?.();
}

// Une zone de ce côté donnera-t-elle la pièce à un niveau plus haut ?
async function dropsLater(zones, piece, incarnam) {
  const { monsters } = await originOf(piece);

  return zones.some((zone) => zone.tier > (character().level ?? 0) && (zone.area === INCARNAM) === incarnam
    && !(values.zonesExclues ?? []).includes(zone.id) && monsters.has(zone.id));
}

// Le donjon où chercher un objet qu'aucune zone ouverte ne donne : sur le boss
// ou sur les autres monstres. Sans la clef, key dit comment l'avoir : la
// fabriquer, ou chercher ses ingrédients dans les zones.
// anyway : même si une zone hors donjon la donne aussi, quand cette zone ne
// peut pas servir.
async function dungeonSearch(item, quantity, tools, { anyway = false } = {}) {
  const { incarnam } = tools;

  if (!values.donjons || gearAside.has(item)) {
    return undefined;
  }

  const origin = await originOf(item);

  if (!anyway && (origin.harvest.size > 0 || hasOpenZone(origin))) {
    return undefined;
  }

  for (const dungeon of dungeons) {
    if (!gives(dungeon, origin) || !allowedFor(dungeon, origin) || (dungeon.area === INCARNAM) !== incarnam
      || !await reachable(dungeon)) {
      continue;
    }

    const lacking = lackingKey(dungeon, incarnam);
    const key = lacking === undefined ? await ownedKeyStep(dungeon, tools) : await keyStep(lacking, tools);

    if (lacking === undefined || key !== undefined) {
      return { item, dungeon, key, goal: owned(item) + quantity };
    }
  }

  return undefined;
}

// Le boss ou un autre monstre du donjon donne-t-il l'objet ?
function gives(dungeon, origin) {
  return origin.dungeons.has(dungeon.id)
    || [...origin.monsters.keys()].some((zone) => Number(record("sub_areas", zone)?.dungeon_id ?? -1) === dungeon.id);
}

// Quand il ne manque que des niveaux pour aller chercher tous ces objets dans
// des donjons : celui qui en demande le plus. undefined si l'un d'eux manque
// pour une autre raison.
async function lockedDungeon(items, incarnam) {
  let highest;

  for (const item of values.donjons ? items : []) {
    const origin = await originOf(item);
    let lowest;

    if (gearAside.has(item) || origin.harvest.size > 0 || hasOpenZone(origin)) {
      return undefined;
    }

    for (const dungeon of dungeons) {
      if (gives(dungeon, origin) && usable(dungeon) && !allowed(dungeon) && (dungeon.area === INCARNAM) === incarnam
        && (lowest === undefined || dungeonTier(dungeon) < dungeonTier(lowest))
        && await reachable(dungeon)) {
        lowest = dungeon;
      }
    }

    if (lowest === undefined) {
      return undefined;
    }

    if (highest === undefined || dungeonTier(lowest) > dungeonTier(highest)) {
      highest = lowest;
    }
  }

  return highest;
}

// La clef qui manque pour un donjon. Aucune pour en reprendre un que le script a
// quitté : le PNJ l'y ramène sans clef.
function lackingKey(dungeon, incarnam) {
  return canResume(dungeon)
    ? undefined
    : dungeon.keys.find((key) => (incarnam ? itemCount(key.id) ?? 0 : owned(key.id)) < key.quantity);
}

function canResume(dungeon) {
  return load("left")?.[dungeon.id] === true;
}

function setLeft(dungeon, left) {
  if (canResume(dungeon) !== left) {
    const { [dungeon.id]: _, ...others } = load("left") ?? {};

    store("left", left ? { ...others, [dungeon.id]: true } : others);
  }
}

// De quoi préparer une clef. Seuls les ingrédients du stuff sont réservés :
// ceux déjà trouvés pour la clef doivent lui servir.
async function keyTools(zones, find, incarnam) {
  return { zones, find, incarnam, plan: await planCrafts(await wantedGear(), craftsAside) };
}

// Comment avoir une clef : { item, craft } ou { item, search }, en montant
// d'abord le métier s'il est trop bas. undefined si ce n'est pas possible
// maintenant.
async function keyStep({ id, quantity }, tools) {
  const { plan, find, incarnam } = tools;

  if (!values.fabriquer || craftsAside.has(id)) {
    keyWhy.set(id, !values.fabriquer ? "fabrication désactivée dans les réglages" : "sa fabrication a échoué, laissée de côté pour ce lancement");

    return undefined;
  }

  // Le métier d'abord.
  const step = await keyJobStep(id, tools);
  const low = await lowJobs(id);

  if (step !== undefined || low.size > 0) {
    if (step === undefined) {
      keyWhy.set(id, `${[...low].map(([job, level]) => (level === Infinity ? `${nameOfJob(job)} (atelier inconnu)` : `${nameOfJob(job)} niveau ${level}`)).join(", ")} demandé, et pas moyen de le monter maintenant`);
    }

    return step;
  }

  const count = quantity - owned(id);
  const craft = count > 0 ? await plan.make(id, count) : undefined;

  if (craft !== undefined) {
    if (craftsAside.has(craft.item) || incarnam && notInBags(craft).length > 0) {
      keyWhy.set(id, "les ingrédients ne sont pas dans les sacs");

      return undefined;
    }

    return { item: id, craft };
  }

  const searches = [];
  const unknown = [];

  const needs = count > 0 ? await plan.missing(id, count) : new Map();
  for (const [item, missing] of needs) {
    // Une clef à fabriquer ne bloque pas le donjon : ce qui ne se farme pas
    // s'achète.
    searches.push(await find(item, missing) ?? await buySearch(item, missing, tools.zones, { fallback: true }));

    if (searches.at(-1) === undefined) {
      unknown.push(`${missing} ${nameOf(item)}${(await buyBlock(item)) === undefined ? "" : ` (${await buyBlock(item)})`}`);
    }
  }

  // Dit une fois par lancement, tant que la liste ne change pas.
  if (unknown.length > 0 && tools.quiet !== true && !announced.has(`${id} ${unknown.join()}`)) {
    announced.add(`${id} ${unknown.join()}`);
    botWarn(`progression : pas de ${nameOf(id)} pour l'instant, car je ne peux pas chercher maintenant ${unknown.join(", ")}`);
  }

  if (searches.length === 0 || unknown.length > 0) {
    keyWhy.set(id, unknown.length > 0 ? `ni farm ni achat possible pour ${unknown.join(", ")}` : "pas de recette connue");

    return undefined;
  }

  const search = searches.find((one) => one.buy !== true);

  return search === undefined
    ? { item: id, buy: new Map(searches.map((one) => [one.item, one.quantity])) }
    : { item: id, search: { ...search, needs } };
}

// De quoi monter le métier d'une clef au niveau de sa recette, sans prendre les
// ingrédients déjà là pour elle. undefined si c'est fait, ou impossible
// maintenant.
async function keyJobStep(id, { zones, find, incarnam }) {
  const jobs = values.fabriquer ? await lowJobs(id) : new Map();

  if (jobs.size === 0) {
    return undefined;
  }

  const plan = await planCrafts([...await wantedGear(), id], craftsAside);

  for (const [job, target] of jobs) {
    const step = await trainingStep(job, target, { zones, plan, aside: craftsAside, find, buy: buyFor(zones) });

    if (step !== undefined && !(incarnam && step.craft !== undefined && notInBags(step.craft).length > 0)) {
      return { item: id, job, target, ...step };
    }
  }

  return undefined;
}

// Même pour une clef qu'il a déjà, le métier doit pouvoir la fabriquer. Si ce
// n'est pas possible maintenant, le donjon n'attend pas.
async function ownedKeyStep(dungeon, tools) {
  for (const { id } of dungeon.keys) {
    const step = await keyJobStep(id, tools);

    if (step !== undefined) {
      return step;
    }
  }

  return undefined;
}

// Annonce la préparation d'une clef, et rend l'étape à faire.
async function startKey(dungeon, key) {
  const { item, job, target } = key;

  if (job !== undefined) {
    botInfo(`progression : pour savoir fabriquer ${nameOf(item)} (${dungeon.name}), je monte ${nameOfJob(job)} au niveau ${target} (il est niveau ${jobLevel(job) ?? 0})`);

    return key.craft === undefined ? { ...key, tell: await tellTraining(job, key), why: trainingUse(job, key) } : key;
  }

  botInfo(`progression : il faut ${nameOf(item)} pour ${dungeon.name}, je la prépare`);

  if (key.craft !== undefined) {
    return key;
  }

  const wanted = [...await wantedGear(), item];

  return {
    ...key,
    tell: await announce(nameOf(item), `${nameOf(item)} à fabriquer`, () => partsOf(wanted), nameOf),
    why: `fabriquer ${nameOf(item)}`,
  };
}

// Fait une fois le donjon qui donne l'objet. Sans en obtenir plusieurs fois de
// suite, l'objet est laissé de côté. Une mort laisse de côté le donjon.
async function runForItem({ item, dungeon, goal, tell, aim }) {
  const before = owned(item);
  const piece = (aim ?? []).find((one) => one.kind === "equipement" && one.item !== undefined)?.item;

  // Relu à une reprise dans le donjon, pour garder l'objectif.
  store("dungeonAim", { dungeon: dungeon.id, item, goal, piece });
  const runs = runsMade.get(dungeon.id) ?? 0;
  const { others } = await droppersIn(item, dungeon);

  botInfo(`progression : ${dungeon.name} pour la ressource ${nameOf(item)} (${before}/${goal})${others.length > 0 ? `, qui tombe sur ${others.slice(0, 3).map(monsterName).join(", ")}` : ""}`);
  await runDungeon(dungeon, Math.min(KEYS_AT_ONCE, goal - before), tell, [item], { skippable: others.length > 0 });
  await tell?.();

  if (owned(item) > before) {
    dryRuns.delete(item);
  } else if ((runsMade.get(dungeon.id) ?? 0) > runs) {
    dryRuns.set(item, (dryRuns.get(item) ?? 0) + 1);
  }

  if ((dryRuns.get(item) ?? 0) >= MAX_DRY) {
    botWarn(`progression : ${nameOf(item)} laissé de côté : ${MAX_DRY} fois ${dungeon.name} sans en obtenir`);
    dryRuns.delete(item);
    gearAside.add(item);
  }
}

// Les ressources des fabrications qui montent un métier. Ce que le script a
// déjà et réserve à autre chose n'y compte pas.
// De quoi monter un métier avec des donjons. Leur clef doit être là, ou pouvoir
// être faite sans monter d'abord un métier : cela pourrait tourner en rond.
function dungeonsFor(tools) {
  return {
    inside: (item, quantity, buying) => trainingDungeon(item, quantity, tools, buying),
    keyCost: async (dungeon, times, buying) => {
      let cost = 0;

      for (const { id, quantity } of dungeon.keys) {
        const count = Math.max(0, quantity * times - owned(id));
        const wanted = [];

        for (const [item, missing] of count > 0 ? await tools.plan.missing(id, count) : []) {
          const search = await tools.find(item, missing) ?? (buying ? await buySearch(item, missing, tools.zones) : undefined);

          if (search === undefined) {
            return Infinity;
          }

          wanted.push({ item, quantity: missing, search });
        }

        if (count > 0) {
          cost += (await effortOf(wanted, () => Infinity)).cost;
        }
      }

      return cost;
    },
  };
}

async function trainingDungeon(item, quantity, tools, buying) {
  if (!values.donjons || gearAside.has(item)) {
    return undefined;
  }

  const origin = await originOf(item);

  if (origin.harvest.size > 0 || hasOpenZone(origin)) {
    return undefined;
  }

  for (const dungeon of dungeons) {
    if (!gives(dungeon, origin) || !allowedFor(dungeon, origin) || (dungeon.area === INCARNAM) !== tools.incarnam) {
      continue;
    }

    // Vu avant le reste, qui prend plus de temps.
    const low = await Promise.all(dungeon.keys.map(({ id }) => lowJobs(id)));

    if (low.some((jobs) => jobs.size > 0) || !await reachable(dungeon)) {
      continue;
    }

    const lacking = lackingKey(dungeon, tools.incarnam);
    const key = lacking === undefined ? undefined : await keyStep(lacking, { ...tools, quiet: true });

    if (lacking === undefined || key !== undefined && key.job === undefined && (key.buy === undefined || buying)) {
      return { item, dungeon, key, goal: owned(item) + quantity };
    }
  }

  return undefined;
}

// L'étape pour monter un métier, avec ce que la console et la fenêtre en disent.
async function trainingResult(step, job, target, piece) {
  const aim = [pieceAim(piece), { ...jobAim(job, target), detail: `${nameOf(piece)} demande ${nameOfJob(job)} niveau ${target}` }];

  tellChoice(job, step);

  if (step.search?.dungeon !== undefined) {
    const { dungeon, key } = step.search;

    if (key !== undefined) {
      return { ...await startKey(dungeon, key), aim: [...aim, craftAim({ item: step.made, times: step.count }), ...keyAim(dungeon, key)] };
    }

    return { ...step.search, made: step.made, count: step.count, tell: await tellTraining(job, step), aim };
  }

  return {
    ...(step.craft === undefined ? { ...step, tell: await tellTraining(job, step), why: trainingUse(job, step) } : step),
    aim,
  };
}

// Pourquoi cette recette, une fois par choix.
function tellChoice(job, { made, count, choice, craft }) {
  if (choice === undefined || craft !== undefined || choices.get(job) === made) {
    return;
  }

  choices.set(job, made);

  const { kills, harvests, buys, runs, cost } = choice.effort;
  const work = [
    ...(kills > 0 ? [`environ ${kills} monstre${kills > 1 ? "s" : ""} à battre`] : []),
    ...(harvests > 0 ? [`environ ${harvests} récolte${harvests > 1 ? "s" : ""}`] : []),
    ...(buys > 0 ? [`${buys} ressource${buys > 1 ? "s" : ""} à acheter`] : []),
    ...runs.map(({ dungeon, times }) => `${dungeon.name} environ ${times} fois`),
  ];

  const useful = Math.min(choice.total, choice.remaining);
  botInfo(`progression : pour monter ${nameOfJob(job)}, je choisis ${count} x ${nameOf(made)} : ${choice.total} XP prévues, ${choice.remaining} XP requises pour le niveau suivant${work.length > 0
    ? `, ${work.join(", ")}` : ""} (${Math.round(useful / cost)} XP utiles par point d'effort, trajets compris)`);
}

function trainingUse(job, { made, count }) {
  return `fabriquer ${count} x ${nameOf(made)} et monter ${nameOfJob(job)}`;
}

function tellTraining(job, { made, count, missing }) {
  // Comme pour la recherche : ce qui est déjà là compte, sacs et banque.
  const goals = new Map([...missing].map(([item, quantity]) => [item, owned(item) + quantity]));
  const read = () => [...goals].map(([item, need]) => ({ item, need, have: Math.min(need, owned(item)) }));
  const name = `${count} x ${nameOf(made)} à fabriquer pour monter ${nameOfJob(job)}`;

  return announce(name, `${name}. Ingrédients à trouver`, read, nameOf);
}

// Où chercher un objet maintenant : la zone la plus proche du niveau du
// personnage qui le donne, faite ou non.
const harvestRequirements = new Map();

async function harvestLevelNeeded(item) {
  if (!harvestRequirements.has(item)) {
    const { rows } = await query(
      "SELECT parent_job_id, level_min FROM skills WHERE gathered_ressource_item = ? AND parent_job_id > 0 ORDER BY level_min",
      [item],
    );
    harvestRequirements.set(item, rows.map(([job, level]) => ({ job: Number(job), level: Number(level) })));
  }
  const requirements = harvestRequirements.get(item);
  return requirements.some(({ job, level }) => (jobLevel(job) ?? 0) >= level) ? undefined : requirements[0];
}

async function findSearch(zones, item, quantity, incarnam, { forQuest = false } = {}) {
  if (await harvestLevelNeeded(item)) {
    return undefined;
  }
  const gathering = await isHarvestable(item);
  // Une collecte de quête a sa propre limite. Un ancien objectif
  // d'équipement passé à l'achat ne doit pas masquer ses zones de drop.
  if (!forQuest && (gearAside.has(item) || !gathering && buyDue(item))) {
    return undefined;
  }

  const origin = await originOf(item);
  const usable = zones.filter((zone) => zone.tier <= (character().level ?? 0)
    && (zone.area === INCARNAM) === incarnam
    && !(values.zonesExclues ?? []).includes(zone.id)
    && (origin.harvest.has(zone.id) || !gathering && origin.monsters.has(zone.id)));

  return searchIn(usable, item, quantity, origin);
}

// Rend pourquoi la recette n'a pas été fabriquée, undefined si elle l'a été.
// Les ingrédients qui sont en banque y restent : l'atelier s'en sert de là.
// S'il ne peut pas, le script va les chercher (fetch).
async function craftOne(recipe, fetch = false, why, manual = false) {
  if (why !== undefined) {
    showGoal([...currentGoals().filter((step) => step.kind !== "fabrication" || step.item !== recipe.item),
      { ...craftAim(recipe), detail: why }]);
  }
  // Un trophée porté peut être un ingrédient du trophée supérieur. Le jeu ne
  // l'ajoute pas à l'atelier tant qu'il est équipé.
  for (const { id, quantity } of recipe.ingredients) {
    let available = (items() ?? []).filter((s) => s.itemId === id && s.position === 63).reduce((n, s) => n + s.quantity, 0) + inBank(id);
    for (const stack of (items() ?? []).filter((s) => s.itemId === id && s.position !== 63)) {
      if (available >= quantity) break;
      await send("ObjectSetPositionRequest", { objectUid: stack.uid, position: 63, quantity: 1 });
      for (let i = 0; i < 20 && !(items() ?? []).some((s) => s.uid === stack.uid && s.position === 63); i += 1) await sleep(250);
      if (!(items() ?? []).some((s) => s.uid === stack.uid && s.position === 63)) return `impossible de retirer ${nameOf(id)} pour la recette`;
      available += 1;
      botInfo(`progression : ${nameOf(id)} retiré pour fabriquer ${nameOf(recipe.item)}`);
    }
  }
  const groups = await workshopMaps(recipe.job);

  if (!await canReach(groups.flat())) {
    return "aucun atelier à portée";
  }

  // Les ingrédients de toute la série, en un seul passage à la banque.
  const times = Math.min(recipe.times ?? 1, MAX_TIMES);
  const series = recipe.ingredients.map(({ id, quantity }) => ({ id, quantity: quantity * times }));
  const absent = notInBags({ ingredients: series });

  const incarnam = await inIncarnam();
  const fromBank = absent.length > 0 && !incarnam && !fetch;
  const enough = () => fromBank
    ? recipe.ingredients.every(({ id, quantity }) => owned(id) >= quantity)
    : notInBags(recipe).length === 0;

  if (absent.length > 0 && !incarnam && fetch) {
    if (!await goToBank()) {
      return "les ingrédients sont en banque et je n'arrive pas à y aller";
    }

    // Une seule ouverture de la banque par quantité voulue.
    for (const quantity of new Set(absent.map((ingredient) => ingredient.quantity))) {
      await withdraw({ items: absent.filter((i) => i.quantity === quantity).map((i) => i.id), upTo: quantity, ...bankKamas() }, context);
    }

    if (stopping) {
      return "arrêt demandé";
    }

    if (notInBags(recipe).length > 0) {
      // La banque vient d'être relue : s'il en manque vraiment, la recette
      // attendra ses ingrédients.
      return recipe.ingredients.some(({ id, quantity }) => owned(id) < quantity)
        ? RECOUNTED
        : "les ingrédients ne sont pas tous en banque";
    }
  }

  const step = currentGoals().findLast((step) => step.kind === "fabrication" && step.item === recipe.item);
  const reason = [step?.purpose, step?.detail].filter(Boolean).join(" · ");
  const purpose = reason ? ` · ${reason}` : "";
  showDoing(`Fabrique ${nameOf(recipe.item)}${purpose}`);
  botInfo(`progression : direction l'atelier pour ${nameOf(recipe.item)}${purpose}`);

  // Les intérieurs, puis les cartes du dehors : la plus proche d'abord, trois
  // essais par groupe.
  if (await closest(groups.flat()) === undefined) {
    await byZaap(groups.flat());
  }

  for (const group of groups) {
    let left = [...group];

    for (let i = 0; i < 3 && !stopping; i += 1) {
      const map = await closest(left);

      if (map === undefined) {
        break;
      }

      left = left.filter((other) => other !== map);

      if (await go(map) && workshopHere(recipe.skill) !== undefined) {
        let done = 0;
        try {
          for (; done < times && !stopping && (done === 0 || enough()); done += 1) {
            await craft(recipe, fromBank, manual);
            zaapsUseful();
          }

          return undefined;
        } catch (error) {
          if (error instanceof RecipePlacementError && !manual && !stopping) {
            botWarn(`progression : ${error.message}, je place les ingrédients à la main pour ${nameOf(recipe.item)}`);
            return craftOne({ ...recipe, times: times - done }, true, undefined, true);
          }
          if (error instanceof NoBankOption && !stopping) {
            botWarn(`progression : ${error.message}`);
            if (!fetch && !incarnam && notInBags(recipe).length > 0) {
              return craftOne({ ...recipe, times: times - done }, true, undefined, manual);
            }
            return error.message;
          }

          return String(error?.message ?? error);
        }
      }
    }
  }

  return stopping ? "arrêt demandé" : "atelier introuvable";
}

// Un boss du donjon donne-t-il une ressource manquante qu'aucune zone ne donne ?
async function givesMissing(dungeon, missing) {
  for (const item of missing.keys()) {
    const origin = await originOf(item);

    if (origin.dungeons.has(dungeon.id) && origin.harvest.size === 0 && !hasOpenZone(origin)) {
      return true;
    }
  }

  return false;
}

function hasOpenZone(origin) {
  return [...origin.monsters.keys()].some((id) => Number(record("sub_areas", id)?.dungeon_id ?? -1) === -1);
}

// Le niveau à atteindre pour un donjon : 200 au plus, sinon ceux du niveau 200
// ne se feraient jamais.
function dungeonTier(dungeon) {
  return Math.max(dungeon.level, Math.min(dungeon.level + values.margeDonjon, LAST_LEVEL), retryLevel(dungeon));
}

// Le niveau à partir duquel retenter un donjon perdu, 0 s'il ne l'a pas été.
function retryLevel(dungeon) {
  return Number(load("retry")?.[dungeon.id] ?? 0);
}

function setRetry(dungeon, level) {
  const { [dungeon.id]: _, ...others } = load("retry") ?? {};

  store("retry", level > 0 ? { ...others, [dungeon.id]: level } : others);
}

// Trop de morts : le donjon attend quelques niveaux. Au niveau 200 ou presque,
// il n'y en a plus à prendre : il attend le prochain lancement.
function postpone(dungeon, deaths) {
  const level = (character().level ?? 0) + values.niveauxRetenter;

  dungeonDeaths.delete(dungeon.id);

  if (level > LAST_LEVEL) {
    putDungeonAside(dungeon, `le personnage y est mort ${deaths} fois`);
  } else {
    setRetry(dungeon, level);
    botWarn(`progression : mort ${deaths} fois dans ${dungeon.name} : je le retenterai au niveau ${level}, après les autres pièces possibles`);
    addNotice("donjon", dungeon.name, `pas vaincu : mort ${deaths} fois, je le retenterai au niveau ${level}`);
  }
}

// Pour une ressource : un donjon perdu reste permis quand d'autres monstres que
// le boss la donnent, puisque le boss est alors évité.
function allowedFor(dungeon, origin) {
  if (allowed(dungeon)) {
    return true;
  }

  const level = character().level ?? 0;
  const base = Math.max(dungeon.level, Math.min(dungeon.level + values.margeDonjon, LAST_LEVEL));
  const others = [...origin.monsters].some(([zone, monsters]) => Number(record("sub_areas", zone)?.dungeon_id ?? -1) === dungeon.id
    && monsters.some((monster) => !dungeon.bosses.includes(monster)));

  return usable(dungeon) && base <= level && retryLevel(dungeon) > level && others;
}

function allowed(dungeon) {
  return dungeonTier(dungeon) <= (character().level ?? 0) && usable(dungeon);
}

function usable(dungeon) {
  return !dungeonsAside.has(dungeon.id) && !(values.donjonsExclus ?? []).includes(dungeon.id);
}

// Le premier donjon à faire dont l'entrée est à portée, avec sa clef ({
// dungeon }) ou de quoi l'avoir ({ dungeon, key }). Les clefs ne sont préparées
// que pour les donjons dont c'est le tour, avant la zone suivante.
async function nextDungeon(missing, zones, zone) {
  if (!values.donjons) {
    return undefined;
  }

  const incarnam = await inIncarnam();
  const find = async (item, quantity) => (itemsAside.has(item) ? undefined : findSearch(zones, item, quantity, incarnam));
  let tools;

  for (const dungeon of dungeons) {
    if (!allowed(dungeon) || (dungeon.area === INCARNAM) !== incarnam
      || zone !== undefined && dungeonTier(dungeon) > zone.tier
      || doneCount(dungeon.id) >= values.donjonFois && !await givesMissing(dungeon, missing)) {
      continue;
    }

    if (!await reachable(dungeon)) {
      // Dit une fois par lancement, pour un donjon dont il a la clef.
      if (hasKeys(dungeon) && !toldUnreachable.has(dungeon.id)) {
        toldUnreachable.add(dungeon.id);
        addNotice("donjon", dungeon.name, `entrée hors de portée (${mapPlace(dungeon.entrance)}) : ${await whyUnreachable([dungeon.entrance])}`);
      }

      continue;
    }

    const lacking = lackingKey(dungeon, incarnam);

    const prepare = values.refarm && (bankKnown() || incarnam);

    if (prepare) {
      tools ??= await keyTools(zones, find, incarnam);
    }

    if (lacking === undefined) {
      return { dungeon, key: prepare ? await ownedKeyStep(dungeon, tools) : undefined };
    }

    const key = prepare ? await keyStep(lacking, tools) : undefined;

    if (key !== undefined) {
      return { dungeon, key };
    }
  }

  return undefined;
}

// times : le nombre de fois où la clef servira sans doute, pour en prendre
// assez à la banque.
// want : les objets cherchés, pour choisir le boss quand le donjon le demande.
async function runDungeon(dungeon, times = 1, tell = undefined, want = [], extra = {}) {
  botInfo(`progression : direction ${dungeon.name} (niveau ${dungeon.level})`);

  const resuming = canResume(dungeon);

  if (!resuming && !hasKeys(dungeon)) {
    if (!await goToBank()) {
      return putDungeonAside(dungeon, "la clef est en banque et je n'arrive pas à y aller");
    }

    for (const key of dungeon.keys.filter((k) => inBank(k.id) > 0)) {
      const upTo = Math.min(key.quantity * times, owned(key.id));

      await withdraw({ items: [key.id], upTo: Math.max(upTo, key.quantity), ...bankKamas() }, context);
    }

    if (!hasKeys(dungeon)) {
      return putDungeonAside(dungeon, "la clef n'est pas en banque");
    }
  }

  const entranceGear = await prepareKankreblath(dungeon);
  if (entranceGear?.error) return putDungeonAside(dungeon, entranceGear.error);

  // Un trajet peut échouer une fois (passage refusé, position perdue un
  // instant) : deux autres essais avant de laisser le donjon de côté. Une
  // clef qui se mange fait entrer d'où il est : pas de trajet.
  let reached = dungeon.anywhere === true;

  try {
    if (!reached && dungeon.id === 88 && await go(103549440)) {
      // Capture MITM : le trou chez Kerubim est l'élément 487849, action 184
      // sur la case 242. Le graphe peut refuser ce passage conditionnel même
      // quand la Baguette Rikiki est portée : l'utiliser explicitement.
      try {
        await useElement(487849, { skill: 184 });
        await ready(context);
        reached = Number(currentMap()?.mapId ?? 0) === dungeon.entrance;
      } catch (error) {
        botWarn(`progression : passage vers Kankreblath refusé : ${error?.message ?? error}`);
      }
    }
    for (let i = 0; i < ENTRANCE_TRIES && !reached && !stopping; i += 1) {
      if (i > 0) {
        botInfo(`progression : nouvel essai pour rejoindre l'entrée de ${dungeon.name} (${i + 1}/${ENTRANCE_TRIES})`);
        await sleep(5000);
      }

      reached = await go(dungeon.entrance);
    }
  } finally {
    if (entranceGear?.weapon !== undefined && !stopping && character().inFight !== true) {
      try { await equip({ items: [entranceGear.weapon] }, context); }
      catch (error) { botWarn(`progression : impossible de rééquiper ${nameOf(entranceGear.weapon)} : ${error?.message ?? error}`); }
    }
  }

  if (stopping) {
    return undefined;
  }

  if (!reached) {
    return putDungeonAside(dungeon, `l'entrée (${mapPlace(dungeon.entrance)}) n'a pas pu être rejointe${tripReason()}`);
  }

  await recoverFully();

  if (stopping) {
    return undefined;
  }

  return playInside(dungeon, tell, resuming, want, extra);
}

async function prepareKankreblath(dungeon) {
  if (dungeon.id !== 88 || Number(currentMap()?.mapId ?? 0) === dungeon.entrance) return undefined;
  const wand = 15990;
  if ((itemCount(wand) ?? 0) < 1 && inBank(wand) > 0) {
    if (!await goToBank()) return { error: "Baguette Rikiki en banque, mais la banque est inaccessible" };
    await withdraw({ items: [wand], upTo: 1, ...bankKamas() }, context);
  }
  if ((itemCount(wand) ?? 0) < 1) {
    const recipe = await craftRecipe(wand);
    if (recipe === undefined) return { error: "aucune recette connue pour la Baguette Rikiki" };
    if ((jobLevel(recipe.job) ?? 0) < recipe.level) {
      return { error: `il faut ${nameOfJob(recipe.job)} niveau ${recipe.level} pour fabriquer la Baguette Rikiki (niveau actuel : ${jobLevel(recipe.job) ?? 0})` };
    }
    const missing = new Map(recipe.ingredients
      .map(({ id, quantity }) => [id, Math.max(0, quantity - owned(id))])
      .filter(([, quantity]) => quantity > 0));
    if (missing.size > 0 && values.gererKamas && values.acheter) await buyResources(missing);
    const stillMissing = recipe.ingredients.filter(({ id, quantity }) => owned(id) < quantity);
    if (stillMissing.length > 0) {
      return { error: `ingrédients manquants pour fabriquer la Baguette Rikiki : ${stillMissing.map(({ id, quantity }) => `${quantity - owned(id)} ${nameOf(id)}`).join(", ")}` };
    }
    const problem = await craftOne(recipe, false, "pour accéder au Cache de Kankreblath");
    if (problem !== undefined) return { error: `Baguette Rikiki non fabriquée : ${problem}` };
  }
  if ((itemCount(wand) ?? 0) < 1) {
    return { error: "la Baguette Rikiki n'est pas dans les sacs après la fabrication ; le passage chez Kerubim [3,-17] reste fermé" };
  }
  const weapon = items()?.find((stack) => stack.position === 1 && stack.itemId !== wand)?.itemId;
  if (!items()?.some((stack) => stack.position === 1 && stack.itemId === wand)) {
    try { await equip({ items: [wand] }, context); }
    catch (error) { return { error: `Baguette Rikiki impossible à équiper : ${error?.message ?? error}` }; }
  }
  if (!items()?.some((stack) => stack.position === 1 && stack.itemId === wand)) {
    return { error: "la Baguette Rikiki n'a pas été équipée ; le trou reste fermé" };
  }
  return { weapon };
}

// Le personnage est dans une salle de donjon, après une mort, une déconnexion
// ou une relance : finit le donjon, ou en sort s'il est laissé de côté. Faux
// hors d'un donjon.
async function resumeDungeon() {
  await ready(context);

  const map = Number(currentMap()?.mapId ?? 0);
  const dungeon = dungeons.find(({ rooms }) => rooms.includes(map));

  if (stopping || dungeon === undefined) {
    return false;
  }

  if (requestedBuyItem !== undefined && manualBuyItem === requestedBuyItem) {
    showDoing(`Sort de ${dungeon.name} pour aller acheter`);
    if (!await exitByButton() && (!values.zaaps || !await takeZaap(ASTRUB, context, { fromDungeon: true }))) {
      addNotice("achat", dungeon.name, "la sortie du donjon n'a pas répondu ; nouvel essai dans 30 secondes");
      await sleep(30000);
      return true;
    }
    store("inside", 0);
    setLeft(dungeon, true);
    return true;
  }

  const kamas = currentMode() !== "progression";

  if (!kamas && usable(dungeon) && retryLevel(dungeon) <= (character().level ?? 0)) {
    const aim = load("dungeonAim");
    const known = aim?.dungeon === dungeon.id && owned(aim.item) < aim.goal;

    if (known) {
      await setAim({ dungeon, item: aim.item, goal: aim.goal, aim: aim.piece === undefined ? [] : [pieceAim(aim.piece)] });
    } else {
      showGoal([{ ...dungeonAim(dungeon), detail: "reprise du donjon où il était (après une mort, une déconnexion ou une relance)" }]);
    }

    await playInside(dungeon, undefined, false, known ? [aim.item] : [], { skippable: Number(load("skipBoss") ?? 0) === dungeon.id });

    return true;
  }

  botWarn(kamas
    ? `progression : mode ${modeName(currentMode())}, je sors de ${dungeon.name}`
    : `progression : ${dungeon.name} attendra, je cherche la sortie`);
  showDoing(`Sort de ${dungeon.name}`);
  showGoal([{ title: `Sortir de ${dungeon.name}`, kind: "donjon", detail: kamas ? `mode ${modeName(currentMode())}` : "le donjon attendra" }]);
  showNext(kamas ? [{ title: `Mode ${modeName(currentMode())}`, kind: "kamas" }] : []);

  if (!await exitByButton() && (!values.zaaps || !await takeZaap(ASTRUB, context, { fromDungeon: true }))) {
    if (stopping) {
      return true;
    }

    addNotice("donjon", dungeon.name, "la sortie du donjon n'a pas répondu ; nouvel essai dans 30 secondes");
    await sleep(30000);
    return true;
  }

  store("inside", 0);
  setLeft(dungeon, true);

  return true;
}

async function playInside(dungeon, tell = undefined, resuming = false, want = [], { skippable = false } = {}) {
  showDoing(`Dans le donjon : ${dungeon.name}${want.length > 0 ? `, pour ${want.map(nameOf).join(", ")}` : ""}`);
  store("skipBoss", skippable ? dungeon.id : 0);
  fightBoss = false;

  let reason;

  // Si le PNJ ne propose pas de le reprendre, il faudra une clef.
  setLeft(dungeon, false);

  // Une autre erreur qu'une mort y est définitive.
  try {
    reason = await playDungeon(dungeon, async () => {
      await tell?.();
      await recoverFully();
    }, context, async (room, monsters) => {
      fightRoom = room;
      fightBoss = monsters.some((monster) => dungeon.bosses.includes(monster));

      const best = await bestElement(monsters, elementLosses.get(room));

      if (best !== activeElement()) {
        botInfo(`progression : ${ELEMENTS[best].name} semble mieux contre ce groupe`);
        await switchTo(best, context);
        await recoverFully();
      }
    }, {
      want,
      leave: () => (requestedBuyItem !== undefined && manualBuyItem === requestedBuyItem || currentMode() !== "progression" ? KAMAS_LEAVE : undefined),
      skipBoss: () => skippable && bossLost(dungeon),
    });

    // Un arrêt demandé en plein donjon l'y laisse, le mode kamas aussi : la
    // boucle l'en fait sortir.
    if (!stopping && reason !== KAMAS_LEAVE) {
      store("inside", 0);
    }
  } catch (error) {
    // Une mort peut le laisser dans sa salle : la boucle l'y reprendra.
    if (isDeath(error) && skippable && fightBoss) {
      // Le boss n'est pas l'objectif : les autres salles suffiront.
      setBossLost(dungeon);
      botWarn(`progression : battu par le boss de ${dungeon.name} : je referai les autres salles sans lui, pour ${want.map(nameOf).join(", ") || "la ressource cherchée"}`);
      addNotice("donjon", dungeon.name, `boss pas vaincu : je fais les autres salles sans lui (la ressource tombe sur les autres monstres), je le retenterai au niveau ${(character().level ?? 0) + values.niveauxRetenter}`);

      throw error;
    }

    if (isDeath(error)) {
      const deaths = (dungeonDeaths.get(dungeon.id) ?? 0) + 1;
      const losses = elementLosses.get(fightRoom) ?? {};

      elementLosses.set(fightRoom, { ...losses, [activeElement()]: (losses[activeElement()] ?? 0) + 1 });

      dungeonDeaths.set(dungeon.id, deaths);

      if (deaths >= MAX_DEATHS) {
        postpone(dungeon, deaths);
      } else {
        botWarn(`progression : mort dans ${dungeon.name} (${deaths}/${MAX_DEATHS})`);
      }

      throw error;
    }

    if (isFinal(error) || stopping) {
      throw error;
    }

    // Le donjon est laissé de côté : la boucle en sortira par zaap.
    await closeDialog();
    putDungeonAside(dungeon, `bloqué dedans : ${error?.message ?? error}`);

    return undefined;
  }

  if (reason === BOSS_SKIPPED) {
    runsMade.set(dungeon.id, (runsMade.get(dungeon.id) ?? 0) + 1);
    addHistory("donjon", `${dungeon.name} sans le boss`);

    return leaveWithoutBoss(dungeon);
  }

  if (reason === KAMAS_LEAVE) {
    botInfo(requestedBuyItem !== undefined
      ? `progression : achat demandé, je quitte ${dungeon.name}`
      : `progression : mode ${modeName(currentMode())} choisi, je quitte ${dungeon.name}`);

    return undefined;
  }

  if (reason === undefined) {
    runsMade.set(dungeon.id, (runsMade.get(dungeon.id) ?? 0) + 1);
    dungeonDeaths.delete(dungeon.id);

    if (!stopping && retryLevel(dungeon) > 0) {
      setRetry(dungeon, 0);
    }

    return undefined;
  }

  if (resuming && !stopping) {
    botWarn(`progression : ${dungeon.name} n'a pas pu être repris (${reason}) : il faudra une clef`);

    return undefined;
  }

  return putDungeonAside(dungeon, reason);
}

// Devant le boss qu'il ne cherche pas à battre : sortie par zaap, et le
// prochain passage repart de la première salle avec une clef.
async function leaveWithoutBoss(dungeon) {
  showDoing(`Sort de ${dungeon.name} sans affronter le boss`);

  if (!await exitByButton() && (!values.zaaps || !await takeZaap(ASTRUB, context, { fromDungeon: true }))) {
    if (stopping) {
      return undefined;
    }

    addNotice("donjon", dungeon.name, "boss évité, mais la sortie n'a pas répondu ; nouvel essai dans 30 secondes");
    await sleep(30000);
    return undefined;
  }

  store("inside", 0);
  store("skipBoss", 0);
  setLeft(dungeon, false);

  return undefined;
}

function putDungeonAside(dungeon, reason) {
  if (!stopping) {
    botWarn(`progression : ${dungeon.name} laissé de côté : ${reason}`);
    addNotice("donjon", dungeon.name, reason);
    dungeonsAside.add(dungeon.id);
  }
}

// La prochaine ressource manquante à aller chercher dans une zone déjà faite.
// Une zone pas encore faite viendra à son tour.
async function nextSearch(zones, missing, zonesLeft) {
  if (!values.refarm) {
    return undefined;
  }

  const incarnam = await inIncarnam();
  const level = character().level ?? 0;

  for (const [item, quantity] of missing) {
    if (itemsAside.has(item) || await harvestLevelNeeded(item) || !await isHarvestable(item) && buyDue(item)) {
      continue;
    }

    const origin = await originOf(item);
    const gathering = await isHarvestable(item);

    if (origin.monsters.size === 0 && origin.harvest.size === 0 && origin.dungeons.size === 0 && !announced.has(item)) {
      announced.add(item);

      if (!await mustBuy(item, zones)) {
        botInfo(`progression : il manque ${quantity} ${nameOf(item)} pour le stuff, que je ne peux pas encore chercher`);
      } else if (values.gererKamas && values.acheter) {
        botInfo(`progression : il manque ${quantity} ${nameOf(item)} pour le stuff : à acheter en hôtel de vente, quand le métier et les autres ingrédients seront prêts, si le prix est correct`);
      } else {
        botWarn(`progression : il manque ${quantity} ${nameOf(item)} pour le stuff : seulement en hôtel de vente, mais les achats sont désactivés dans les réglages`);
      }
    }

    const usable = zones.filter((zone) => zone.tier <= level
      && (zone.area === INCARNAM) === incarnam
      && !(values.zonesExclues ?? []).includes(zone.id)
      && (origin.harvest.has(zone.id) || !gathering && origin.monsters.has(zone.id)));

    // Une zone à faire la donnera peut-être : on attend de l'avoir faite, tant
    // qu'il en reste à portée.
    if (zonesLeft && usable.some((zone) => killsIn(zone.id) < values.monstresParZone && !unreachable.has(zone.id))) {
      continue;
    }

    const done = usable.filter((zone) => killsIn(zone.id) >= values.monstresParZone);
    const search = await searchIn(gathering && !zonesLeft ? usable : done, item, quantity, origin);

    if (search !== undefined) {
      return { ...search, needs: missing };
    }
  }

  return undefined;
}

// Sans zone à pied : la première, du palier le plus bas, qu'un zaap rapproche.
async function zoneByZaap(zoneOf) {
  for (const zone of [...new Set(zoneOf.values())].sort((a, b) => a.tier - b.tier)) {
    if (await zaapReaches([...zoneOf].filter(([, one]) => one === zone).map(([map]) => map))) {
      return zone;
    }
  }

  return undefined;
}

async function searchIn(usable, item, quantity, origin) {
  const zoneOf = new Map();

  for (const zone of usable) {
    for (const map of await findMaps({ subArea: zone.id })) {
      zoneOf.set(Number(map), zone);
    }
  }

  const harvestable = origin.harvest.size > 0 && await isHarvestable(item);
  const known = harvestable ? harvestMaps(item) : {};
  const allowedMap = harvestable ? await harvestMapFilter([item]) : undefined;
  const options = [...zoneOf].filter(([map]) => allowedMap?.(map) ?? true);
  const indicated = harvestable ? await indicatedHarvestMaps(item) : new Map();
  const priority = options.filter(([map]) => known[map]?.spots.length > 0 || indicated.has(map));
  const nearest = async (candidates) => {
    if (candidates.length === 0) return undefined;
    const map = await closest(candidates.map(([id]) => id));
    return map === undefined ? await zoneByZaap(new Map(candidates)) : zoneOf.get(map);
  };
  const zone = await nearest(priority) ?? await nearest(options);

  if (zone === undefined) {
    return undefined;
  }

  const harvest = origin.harvest.has(zone.id);
  return { item, zone, goal: owned(item) + quantity, monsters: harvest ? [] : origin.monsters.get(zone.id) ?? [],
    harvestZones: harvest ? usable.filter((candidate) => origin.harvest.has(candidate.id)) : [] };
}

// Cherche un objet dans une zone, en battant seulement les groupes qui
// peuvent la donner, ou en la récoltant. S'arrête après « refarmMax » monstres.
// why dit à quoi sert l'objet, pour la console.
async function runSearch({ item, zone, goal, monsters, harvestZones, needs }, aside, tell, why) {
  if (cancelledBuyItem === item) cancelledBuyItem = undefined;
  const maps = monsters.length > 0 ? await findMaps({ subArea: zone.id }) : [];
  const surfaceOnly = maps.some((map) => Number(record("maps_information", Number(map))?.world_map ?? -1) > 0);
  activeSearch = { item, goal, buy: requestedBuyItem === item && manualBuyKind === "resource", cancelForBuy: requestedBuyItem !== undefined, surfaceOnly };
  try {
    return await runSearchInside({ item, zone, goal, monsters, harvestZones, needs }, aside, tell, why);
  } finally {
    activeSearch = undefined;
  }
}

async function runSearchInside({ item, zone, goal, monsters, harvestZones = [], needs }, aside, tell, why) {
  const start = killsIn(zone.id);
  const search = {};
  const gathering = await isHarvestable(item);
  const shared = (await sharedDropTargets({ item, zone, monsters }, needs)).map((target) => ({
    ...target, goal: owned(target.item) + target.quantity,
  }));
  const dropTargets = [{ item, goal, monsters }, ...shared];
  if (!gathering) { dropFights(item); searchElapsed(item, true); }
  store("lastSearch", { item, goal });

  // Sans les autres groupes, battus seulement pour en faire apparaître.
  const tooMany = () => killsIn(zone.id) - start - (search.hunt?.kills ?? 0) >= values.refarmMax;

  const groups = monsters.length > 0 ? ` : groupes avec ${monsters.map(monsterName).join(", ")}` : "";

  const use = why === undefined ? "" : `, pour ${why}`;

  const alternatives = harvestZones.filter((candidate) => candidate.id !== zone.id);
  const rotateHarvest = alternatives.length > 0;
  const survey = new Map();
  if (gathering) {
    const { rows } = await query("SELECT _id FROM skills WHERE gathered_ressource_item = ?", [item]);
    const skills = new Set(rows.map(([id]) => Number(id)));
    for (const candidate of [zone, ...alternatives]) {
      survey.set(candidate.id, { zone: candidate.name, visited: new Set(), spots: new Set(), skills, total: undefined, status: "À explorer" });
    }
    const indicated = await indicatedHarvestMaps(item);
    const describeSurvey = () => {
      const byZone = new Map();
      const observed = harvestMaps(item);
      const maps = new Set([...Object.keys(observed).map(Number), ...indicated.keys()]);
      for (const map of maps) {
        const info = record("maps_information", map);
        const id = Number(info?.sub_area_id ?? -1);
        if (!survey.has(id)) continue;
        const where = info?.pos_x == null || info?.pos_y == null ? `Carte ${map}` : `[${info.pos_x},${info.pos_y}]`;
        const seen = observed[map]?.spots.length;
        const count = seen ?? indicated.get(map);
        const qualifier = seen === undefined ? "indiqué" : "observé";
        const line = `  ${where} · ${count} spot${count === 1 ? "" : "s"} ${qualifier}${count === 1 ? "" : "s"}`;
        if (!byZone.has(id)) byZone.set(id, []);
        byZone.get(id).push(line);
      }
      return [...survey].flatMap(([id, { zone, visited, spots, total, status }]) => [
        `${zone} · ${status}${total === undefined ? "" : ` · ${visited.size}/${total} cartes · ${spots.size} spots observés`}`,
        ...(byZone.get(id) ?? []),
      ]);
    };
    const original = currentGoals();
    const publish = (step) => {
      const read = step.read;
      return { ...step, read: () => ({
        ...read?.(),
        detail: [step.detail, ...describeSurvey()]
          .filter(Boolean).join("\n"),
      }) };
    };
    const displayed = original.some((step) => step.item === item && step.kind === "recherche")
      ? original.map((step) => step.item === item && step.kind === "recherche" ? publish(step) : step)
      : [...original, publish({ title: `Trouver ${nameOf(item)}`, item, kind: "recherche", harvestable: true,
        read: () => ({ have: Math.min(owned(item), goal), need: goal }) })];
    showGoal(displayed);
  }
  let reason;
  for (;;) {
    botInfo(`progression : direction ${zone.name} pour ${nameOf(item)} (${owned(item)}/${goal})${use}${groups}`);

    const exploration = survey.get(zone.id);
    if (exploration) exploration.status = "En cours";
    reason = await farmZone(zone, Object.assign(search, {
      item,
      fight: monsters.length > 0,
      monsters,
      dropTargets,
      resources: monsters.length > 0 ? undefined : [item],
      done: () => owned(item) >= goal || !gathering && (tooMany() || buyDue(item)) || activeSearch?.cancelForBuy === true,
      progress: () => gathering ? owned(item) : killsIn(zone.id) + owned(item),
      rotateHarvest,
      exploration,
      tell,
      doing: `Cherche ${nameOf(item)} à ${zone.name}${use}`,
    }));

    if (exploration) exploration.status = reason ?? (owned(item) >= goal ? "Objectif atteint" : "Interrompue");
    if (!rotateHarvest || reason === undefined || stopping || modeChanged() || owned(item) >= goal) break;
    const next = await searchIn(alternatives, item, goal - owned(item), await originOf(item));
    if (next === undefined) break;

    const previous = zone;
    zone = next.zone;
    alternatives.splice(alternatives.findIndex((candidate) => candidate.id === zone.id), 1);
    botInfo(`progression : ${nameOf(item)} à ${previous.name} : ${reason}, j'essaie ${zone.name}`);
  }

  await tell?.();

  if (!stopping && !modeChanged() && !gathering && manualBuyKind !== "craft" && (buyDue(item) || activeSearch?.buy === true) && owned(item) < goal) {
    const missing = goal - owned(item);
    const manual = activeSearch?.buy === true;
    if (!manual && shared.length > 0) {
      const pending = shared.filter((target) => owned(target.item) < target.goal
        && !gearAside.has(target.item) && !itemsAside.has(target.item) && !buyDue(target.item));
      botInfo(`progression : je recompte ${nameOf(item)} avant l'achat${pending.length > 0
        ? `, après le farm commun avec ${pending.map((target) => nameOf(target.item)).join(", ")}` : ", après les drops du farm commun"}`);
      return;
    }
    const block = manual ? undefined : await buyBlock(item);
    if (manual) requestedBuyItem = undefined;

    if (block === undefined) {
      botInfo(`progression : direction l'hôtel de vente pour les ${missing} ${nameOf(item)} encore manquants (${manual ? "demande depuis l'app" : dropFights(item) >= NO_DROP_FIGHTS ? `${NO_DROP_FIGHTS} combats sans drop` : "45 minutes sans nouvel exemplaire"})`);
      await buyResources(new Map([[item, missing]]), manual ? item : undefined);
      if (manualBuyItem === item) { manualBuyItem = undefined; manualBuyKind = undefined; manualBuyGoal = undefined; manualBuyPhase = undefined; }
    } else {
      addNotice("achat", nameOf(item), `recherche interrompue, mais ${block}`);
      botWarn(`progression : ${nameOf(item)} : ${block}`);
    }
  }

  if (cancelledBuyItem === item) {
    cancelledBuyItem = undefined;
    return;
  }

  if (!stopping && !modeChanged() && requestedBuyItem === undefined && owned(item) < goal) {
    botWarn(`progression : ${nameOf(item)} laissé de côté : ${reason ?? (gathering ? "récolte interrompue" : `${values.refarmMax} monstres battus sans en avoir assez`)}`);
    addNotice("objet", nameOf(item), `${zone.name} : ${reason ?? (gathering ? "récolte interrompue" : `${values.refarmMax} monstres battus sans en avoir assez`)}`);
    searchWhy.set(item, `${zone.name} : ${reason ?? (gathering ? "récolte interrompue" : `${values.refarmMax} monstres battus sans en avoir assez`)}`);
    aside.add(item);
  }
}

function monsterName(monster) {
  return text(record("monsters", monster)?.name_id ?? 0) ?? `monstre ${monster}`;
}

function nameOf(item) {
  return text(record("items", item)?.name_id ?? 0) ?? `objet ${item}`;
}

// La plus proche de plusieurs cartes, si elle est à portée. Celle où se
// trouve le personnage passe en premier.
async function closest(wanted) {
  // Sans zaaps, il ne reste que les chemins à pied.
  const maps = openMaps(wanted).filter((map) => !values.zaaps || sameSide(map));
  const here = Number(currentMap()?.mapId ?? 0);

  if (maps.includes(here)) {
    return here;
  }

  if (maps.length === 0) {
    return undefined;
  }

  const found = await nearest(maps, { risky: false });

  return found === undefined || found === null ? undefined : Number(found.mapId);
}

// Voyage jusqu'à une carte et dit si le personnage y est arrivé. Une mort en
// route est une erreur.
async function go(map, { surfaceOnly = false, allowedMap } = {}) {
  if (stopping || allowedMap && !allowedMap(map)) return false;
  const from = Number(currentMap()?.mapId ?? 0);
  if (from === map) return true;
  if (!allowedMap?.(from) && !await leaveBlockedMap(context)) {
    return false;
  }

  // Une entrée cachée : la carte d'avant, puis le passage.
  if (hasPassage(map) && Number(currentMap()?.mapId ?? 0) !== map) {
    const entered = await go(beforePassage(map), { surfaceOnly, allowedMap }) && await takePassage(map, context);

    if (died()) {
      throw new Error("le personnage est mort en route");
    }

    return entered;
  }

  // D'un côté de la mer à l'autre, le zaap d'abord.
  if (values.zaaps && !sameSide(map)) {
    return !stopping && await byZaap([map]) && await walkTo(map, surfaceOnly, allowedMap);
  }

  await shortcut(map);

  if (await walkTo(map, surfaceOnly, allowedMap)) {
    return true;
  }

  // Aucun chemin à pied, et non un simple refus : un zaap peut en rapprocher.
  return !stopping && values.zaaps && await closest([map]) === undefined
    && await byZaap([map]) && await walkTo(map, surfaceOnly, allowedMap);
}

// Un zaap connu qui raccourcit assez le chemin jusqu'à cette carte, s'il y en a
// un. Sans cela, ou si quelque chose ne va pas, le trajet se fait à pied.
async function shortcut(map) {
  if (stopping || !values.zaaps || Number(currentMap()?.mapId ?? 0) === map || character().inFight === true || await inIncarnam()) {
    return;
  }

  let found;

  try {
    const walk = (await route(map, { risky: false })).length;

    if (walk > ZAAP_GAIN) {
      found = await zaapTo([map], noShortcut);
      found = found !== undefined && walk - found.legs > ZAAP_GAIN && sameSide(found.zaap) && canPayTrip(found.zaap, true) ? found : undefined;
    }
  } catch {
    // Pas de chemin connu : la suite s'en occupe.
  }

  if (found !== undefined && !await takeZaap(found.zaap, context)) {
    noShortcut.add(found.zaap);
  }
}

async function walkTo(map, surfaceOnly = false, allowedMap) {
  if (Number(currentMap()?.mapId ?? 0) === map) {
    return true;
  }

  await ready(context);

  if (stopping) {
    return false;
  }

  const before = currentDoing();
  const reason = typeof before === "function" ? before() : before;
  showDoing(`Se déplace vers ${mapPlace(map)}${reason && !reason.startsWith("Se déplace") ? ` · ${reason}` : ""}`);
  try {
    if (await shortTrip(map, surfaceOnly, allowedMap)) {
      return true;
    }

    if (stopping) {
      return false;
    }

    const options = { risky: false, onLeg: (leg) => !stopping && (allowedMap?.(Number(leg.toMapId)) ?? true) && (!surfaceOnly
      || Number(record("maps_information", Number(leg.toMapId))?.world_map ?? -1) > 0) };
    try {
      await travel(map, options);
    } catch (error) {
      if (stopping || !/server didn't grant the walk in time|erreur 474/i.test(String(error?.message ?? error))) {
        throw error;
      }

      await dismissInterface();
      await ready(context);

      if (stopping) {
        return false;
      }

      if (Number(currentMap()?.mapId) !== map) {
        await travel(map, options);
      }
    }
  } catch (error) {
    if (!stopping) {
      botWarn(`progression : trajet vers ${map} raté : ${error?.message ?? error}`);
      lastTrip = { map, why: String(error?.message ?? error), at: Date.now() };
    }

    // La position manque un instant entre deux cartes : sans l'attendre, la
    // suite échoue aussi et tout est recalculé. Le personnage a pu arriver.
    if (positionUnknown(error) && !stopping) {
      await ready(context);

      return currentMap()?.cellId !== undefined && Number(currentMap().mapId) === map;
    }

    return false;
  } finally {
    showDoing(before);
    if (died()) {
      throw new Error("le personnage est mort en route");
    }
  }

  return true;
}

// Un trajet de quelques cartes par leurs bords et leurs portes, sans travel(), qui écrit deux
// lignes dans la console à chaque fois. Rend faux pour tout autre trajet, ou au
// premier imprévu : travel() prend alors la suite.
async function shortTrip(map, surfaceOnly = false, allowedMap) {
  try {
    const legs = await route(map, { risky: false });

    if (legs.length === 0 || legs.length > SHORT_TRIP
      || legs.some((leg) => leg.kind !== "side" && leg.kind !== "element" || leg.unsure || leg.criterion !== ""
        || (allowedMap && !allowedMap(Number(leg.toMapId)))
        || surfaceOnly && Number(record("maps_information", Number(leg.toMapId))?.world_map ?? -1) < 0)) {
      return false;
    }

    for (const leg of legs) {
      if (stopping || Number(currentMap()?.mapId ?? 0) !== Number(leg.fromMapId)) {
        return false;
      }

      if (leg.kind === "side") {
        // Certains bords mènent ailleurs selon la case : la plus proche des bonnes.
        const from = currentMap()?.cellId ?? 0;
        const cells = [...(leg.cells ?? [])].sort((a, b) => distance(from, a) - distance(from, b));

        await changeMap(leg.side, cells.length > 0 ? { cell: cells[0] } : {});
      } else {
        await useElement(leg.elementId, { skill: leg.skillId });
      }

      if (!await arrived(Number(leg.toMapId))) {
        return false;
      }
    }

    return Number(currentMap()?.mapId ?? 0) === map;
  } catch {
    // Un combat a pu commencer : il se finit avant de repartir.
    await ready(context);

    return false;
  }
}

// La nouvelle carte et ce qu'elle contient. Derrière une porte, useElement()
// ne les attend pas.
async function arrived(map) {
  for (let waited = 0; waited < DOOR; waited += 250) {
    if (Number(currentMap()?.mapId ?? 0) === map && currentMap()?.cellId !== undefined) {
      return true;
    }

    if (character().inFight === true) {
      await ready(context);

      return false;
    }

    await sleep(250);
  }

  return false;
}

function over(goal) {
  return stopping || modeChanged() || goal.done();
}

// Le mode kamas a été activé ou désactivé pendant l'étape en cours : elle
// s'arrête là, et sera reprise plus tard.
// Le mode choisi. L'ancien réglage « Mode kamas maintenant » vaut encore
// « Farm kamas ».
function currentMode() {
  const mode = ["progression", "kamas", "upMetier", "farmMetier", "astuces"].includes(values.mode) ? values.mode : "progression";

  return mode === "progression" && values.modeKamas === true ? "kamas" : mode;
}

function modeName(mode) {
  return { progression: "progression", kamas: "farm kamas", upMetier: "up métier", farmMetier: "farm métier", astuces: "astuces kamas" }[mode] ?? mode;
}

// Ce qui, dans les réglages d'un mode, change le tour en cours.
function modeSettings() {
  return JSON.stringify([currentMode(), currentMode() === "upMetier" || currentMode() === "farmMetier" ? Number(values.metierMode ?? 0) : 0,
    currentMode() === "farmMetier" ? chosenResources() : [], currentMode() === "farmMetier" ? values.butinMetier ?? "vendre" : "",
    currentMode() === "astuces" ? chosenTips().map((tip) => tip.id) : []]);
}

function modeChanged() {
  return modeSettings() !== modeSeen;
}

function followMode() {
  if (!modeChanged()) {
    return;
  }

  modeNow = currentMode();
  modeJob = Number(values.metierMode ?? 0);
  modeSeen = modeSettings();
  salesUntil = 0;
  jobModeUntil = 0;
  kamasTold = false;
  botInfo(`progression : mode ${modeName(modeNow)}${modeNow === "upMetier" || modeNow === "farmMetier" ? ` (${modeJob > 0 ? nameOfJob(modeJob) : "aucun métier choisi"})` : ""}${modeNow === "farmMetier" ? `, ${chosenResources().length > 0 ? namesOf(chosenResources()) : "le plus rentable"}, butin ${values.butinMetier === "banque" ? "en banque" : "vendu"}` : ""}`);
}

// Le but d'une zone à faire : le total de monstres.
// Le niveau attendu pour un équipement l'interrompt.
function zoneGoal(zone, level = Infinity) {
  return {
    fight: true,
    monsters: [],
    done: () => killsIn(zone.id) >= values.monstresParZone || (character().level ?? 0) >= level,
    progress: () => killsIn(zone.id),
  };
}

async function inIncarnam() {
  const map = currentMap();
  const info = map === undefined ? undefined : await mapInfo(map.mapId);

  if (info === undefined || info === null) {
    throw new Error("la région du personnage n'est pas connue");
  }

  return info.areaId === INCARNAM;
}

async function finishedHere(incarnam, aside, zones) {
  const names = zones.filter((zone) => aside.has(zone.id)).map((zone) => zone.name);
  const message = incarnam
    ? "plus rien à faire à Incarnam, et je n'arrive pas à en sortir"
    : "plus aucune zone de mon niveau à portée";

  botInfo(`progression : ${message}${names.length > 0 ? `. Laissées de côté : ${names.join(", ")}` : ""}. J'attends ${BLOCKED_WAIT / 60} min avant de tout revoir`);
  raise("progression", message);
  addNotice("blocage", incarnam ? "Sortie d'Incarnam" : "Plus rien à faire", `${message}${names.length > 0 ? ` (laissées de côté : ${names.join(", ")})` : ""}`);

  // Les zones de son niveau qu'il ne peut pas rejoindre, et pourquoi.
  for (const zone of zones.filter((one) => (one.area === INCARNAM) === incarnam && isLeft(one, new Set()) && !aside.has(one.id))) {
    if (stopping) {
      return;
    }

    addNotice("zone", zone.name, await whyUnreachable((await findMaps({ subArea: zone.id })).map(Number)));
  }
}

function placeName(map) {
  const area = record("maps_information", Number(map))?.sub_area_id;

  return `${text(record("sub_areas", Number(area ?? -1))?.name_id ?? 0) ?? "?"} (carte ${map})`;
}

// Où et pourquoi les trajets ratent : les cartes visées, celle où le
// personnage est resté, et l'erreur du dernier trajet.
function tripDetail(maps) {
  const place = (map) => {
    const info = record("maps_information", Number(map));

    return info === undefined ? `${map}` : `${map} [${info.pos_x},${info.pos_y}]`;
  };
  const here = Number(currentMap()?.mapId ?? 0);
  const last = lastTrip !== undefined && Date.now() - lastTrip.at < TRIP_FRESH ? lastTrip : undefined;
  const parts = [
    `cartes visées : ${maps.slice(-5).map(place).join(", ")}`,
    `bloqué sur ${place(here)}`,
    ...(last === undefined ? [] : [`dernière erreur : ${last.why}`]),
  ];

  return ` (${parts.join(" ; ")})`;
}

// Pourquoi aucune de ces cartes n'est à portée : à pied, puis par zaap.
async function whyUnreachable(wanted) {
  const maps = wanted.map(beforePassage);

  if (openMaps(maps).length === 0) {
    return accessHint(maps) ?? "aucun accès connu (île ou zone qui demande une quête ou un passage)";
  }

  const walk = "aucun chemin à pied";

  if (!values.zaaps) {
    return `${walk}, et les zaaps sont désactivés dans les réglages`;
  }

  if (await inIncarnam()) {
    return `${walk}, et pas de zaap depuis Incarnam`;
  }

  if (await stillStuck()) {
    return `${walk} : le personnage est encore dans un donjon ou sur une carte hors des trajets (${Number(currentMap()?.mapId ?? 0)}), il en cherche la sortie`;
  }

  const zaap = await zaapNear(maps, new Set());

  if (zaap === undefined) {
    return `${walk}, et aucun zaap connu du personnage n'y mène`;
  }

  if (!canPayTrip(zaap, true)) {
    return `${walk}, et pas assez de kamas pour le zaap ${mapPlace(zaap)} et son retour`;
  }

  if (zaapsTaken.size >= MAX_ZAAPS) {
    return `${walk}, et déjà ${MAX_ZAAPS} zaaps pris sans combat entre eux`;
  }

  if (zaapsFailed.has(zaap)) {
    return `${walk} ; le zaap ${mapPlace(zaap)} y mène mais le jeu l'a refusé, nouvel essai après le prochain combat`;
  }

  return `${walk} ; le zaap ${mapPlace(zaap)} devrait y mener`;
}

function mapPlace(map) {
  const info = record("maps_information", Number(map));
  const zone = record("sub_areas", info?.sub_area_id ?? -1);
  const coords = info?.pos_x != null && info?.pos_y != null ? `[${info.pos_x},${info.pos_y}]` : `carte ${map}`;
  return `${text(zone?.name_id ?? 0) ?? "Carte"} ${coords}`;
}

// Ce qui a fait rater le dernier trajet, s'il est récent.
function tripReason(map) {
  return lastTrip !== undefined && Date.now() - lastTrip.at < TRIP_FRESH && (map === undefined || lastTrip.map === map)
    ? ` : ${lastTrip.why}`
    : "";
}

// Attend par petits bouts, pour qu'une demande d'arrêt soit vite prise en
// compte.
async function pause(seconds) {
  for (let i = 0; i < seconds && !stopping && !modeChanged(); i += 1) {
    await sleep(1000);
  }
}
