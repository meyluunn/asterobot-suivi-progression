// progression - le farm des zones, les donjons et les ressources manquantes.
//
// Palier de niveau par palier de niveau, va dans la zone restante la plus
// proche, y bat un total de monstres (100 par défaut), y récolte tout ce que
// les métiers permettent, et vide les sacs en banque.

import { botError, botInfo, session } from "asterobot:bot";
import { raise } from "asterobot:alarms";

import { buyCurrentCraftResources, buyCurrentResource, cancelCurrentResourceBuy, farm, requestBankSale } from "./lib/farm.js";
import { summary } from "./lib/summary.js";
import { addNotice } from "./lib/view.js";

export const parameters = {
  monstresParZone: { type: "int", label: "Monstres par zone", description: "Total de monstres battus, toutes espèces confondues, avant de passer à la zone suivante.", min: 1, default: 100 },
  recolter: { type: "bool", label: "Récolter", description: "Récolte tout ce que permettent les métiers Bûcheron, Mineur, Alchimiste, Paysan et Pêcheur.", default: true },
  vieMin: { type: "int", label: "Se reposer sous", min: 1, max: 100, unit: "%", default: 70 },
  sacsMax: { type: "int", label: "Aller en banque au-dessus de", min: 10, max: 98, unit: "%", default: 96 },
  garder: { type: "array", of: "int", label: "Ne jamais mettre en banque", ref: "items" },
  limitesAuto: { type: "bool", label: "Limites automatiques par zone", description: "Chaque zone garde ses limites. Elles montent quand les combats se passent bien (jusqu'à 8 monstres, puis 500 %). Après une mort, le script essaie un autre élément choisi, puis baisse les limites. Les deux réglages suivants servent de départ dans une nouvelle zone. Relance le script après un changement.", default: true },
  maxMonstres: { type: "int", label: "Monstres par groupe au plus", min: 1, max: 8, default: 4 },
  margeMonstre: { type: "int", label: "Niveaux d'écart par monstre", description: "Aucun monstre du groupe ne dépasse le niveau du personnage plus cet écart.", min: 0, max: 200, default: 5 },
  niveauGroupe: { type: "int", label: "Niveau du groupe au plus", description: "En pourcentage du niveau du personnage : 300 % au niveau 26 donne 78.", min: 50, max: 1000, unit: "%", default: 300 },
  banques: { type: "array", of: "int", label: "Banques en plus", description: "Cartes où se trouve un banquier, en plus des banques que le script trouve dans les données du jeu." },
  banquesExclues: { type: "array", of: "int", label: "Banques à ne pas utiliser", description: "Numéros des cartes où se trouve le banquier." },
  refarm: { type: "bool", label: "Chercher les ressources manquantes", description: "Retourne dans les zones déjà faites chercher ce qu'il manque pour le stuff de la tranche et les clefs de donjon.", default: true },
  refarmMax: { type: "int", label: "Monstres au plus par ressource", description: "Monstres battus pour une ressource avant de passer à autre chose jusqu'au prochain lancement.", min: 10, default: 300 },
  armeChasse: { type: "int", label: "Arme de chasse", description: "Fabriquée puis équipée quand le personnage n'en porte aucune, pour obtenir les viandes que permet son niveau de Chasseur. Par défaut : Couteau de Chasse. 0 : ne rien équiper.", min: 0, default: 1934, ref: "items" },
  chasse: { type: "bool", label: "Mon arme a une Rune de chasse", description: "À activer seulement pour une arme rendue chasseresse par une Rune de chasse : le script reconnaît les autres tout seul.", default: false },
  donjons: { type: "bool", label: "Faire les donjons", description: "Seulement ceux dont la clef est dans les sacs ou en banque.", default: true },
  margeDonjon: { type: "int", label: "Niveaux d'avance pour un donjon", description: "Le personnage doit dépasser d'autant le niveau conseillé du donjon, sans aller au-delà du niveau 200.", min: 0, max: 200, default: 10 },
  niveauxRetenter: { type: "int", label: "Niveaux avant de retenter un donjon", description: "Après 3 morts dans un donjon, le script en sort, prend ces niveaux, cherche les autres pièces possibles du stuff, puis le retente.", min: 1, max: 50, default: 3 },
  donjonFois: { type: "int", label: "Fois par donjon", description: "Un donjon dont il manque une ressource de boss est refait au-delà.", min: 1, default: 1 },
  trousseau: { type: "bool", label: "Utiliser le trousseau de clefs", description: "Quand le PNJ le propose, plutôt que la clef. Le script n'entre quand même qu'avec la clef en sa possession.", default: true },
  donjonsExclus: { type: "array", of: "int", label: "Donjons à ne pas faire", ref: "dungeons" },
  donjonsFaits: { type: "map", of: "int", label: "Donjons déjà faits", description: "Par numéro de donjon. Comme « Monstres déjà battus », à remplir après un redémarrage d'Asterobot." },
  fabriquer: { type: "bool", label: "Fabriquer", description: "Fabrique les objets du stuff de la tranche et les clefs de donjon dont tous les ingrédients sont là.", default: true },
  ouvrirSacs: { type: "bool", label: "Ouvrir les sacs de ressources", description: "Ouvre les sacs, sachets et tonneaux qui ne donnent qu'une ressource. Ceux de « Ne jamais mettre en banque » restent fermés.", default: true },
  equipement: { type: "bool", label: "Équipement d'abord", description: "Cherche et fabrique le stuff du niveau avant les zones, monte les métiers trop bas pour le fabriquer, et équipe les pièces. L'arme de chasse reste en main.", default: true },
  fermerCombats: { type: "bool", label: "Fermer les combats", description: "Empêche les autres joueurs de rejoindre les combats.", default: true },
  portail: { type: "bool", label: "Passer entre Incarnam et Astrub", description: "Finit d'abord Incarnam, quitte à y revenir, vide les sacs à Astrub en chemin, puis part pour Astrub. Sinon, reste du côté où il se trouve.", default: true },
  elementPrincipal: {
    type: "string",
    label: "Élément principal",
    description: "Le stuff à chercher d'abord. Tant que la classe n'a pas de stuff dans cet élément à ce niveau, celui de « Selon la classe » le remplace. « Selon la classe » : eau pour Crâ, Eniripsa, Enutrof, Féca, Ouginak, Pandawa, Sacrieur et Sadida ; feu pour Eliotrope, Forgelance, Osamodas, Roublard, Steamer et Xélor ; terre pour Huppermage, Iop, Sram et Zobal ; air pour Ecaflip.",
    choices: [
      { value: "classe", label: "Selon la classe" },
      { value: "terre", label: "Terre (force)" },
      { value: "feu", label: "Feu (intelligence)" },
      { value: "eau", label: "Eau (chance)" },
      { value: "air", label: "Air (agilité)" },
    ],
    default: "classe",
  },
  aussiTerre: { type: "bool", label: "Aussi la terre", description: "Cherche aussi le stuff terre. Avec plusieurs éléments, le script en change dans les donjons (stuff, points et profil de combat) selon les résistances des monstres ou après une défaite.", default: false },
  aussiFeu: { type: "bool", label: "Aussi le feu", description: "Comme « Aussi la terre », avec le feu.", default: false },
  aussiEau: { type: "bool", label: "Aussi l'eau", description: "Comme « Aussi la terre », avec l'eau.", default: false },
  aussiAir: { type: "bool", label: "Aussi l'air", description: "Comme « Aussi la terre », avec l'air.", default: false },
  caracteristique: {
    type: "string",
    label: "Points de caractéristiques",
    description: "Où placer les points. Pour que le script puisse changer d'élément dans les donjons, choisis « Selon l'élément ».",
    choices: [
      { value: "element", label: "Selon l'élément" },
      { value: "agilite", label: "Toujours en agilité" },
      { value: "force", label: "Toujours en force" },
      { value: "intelligence", label: "Toujours en intelligence" },
      { value: "chance", label: "Toujours en chance" },
      { value: "vitalite", label: "Toujours en vitalité" },
      { value: "sagesse", label: "Toujours en sagesse" },
      { value: "aucune", label: "Ne pas les placer" },
    ],
    default: "element",
  },
  gererKamas: { type: "bool", label: "Gérer les kamas", description: "Prend les kamas à chaque passage en banque. Sous le minimum, et une première fois jusqu'à la réserve, récolte des ressources et les vend. Continue sa progression quand assez d'objets sont en vente ou que l'hôtel de vente est plein (2 places par niveau). Avant le niveau 20, l'arme de chasse et la panoplie de l'Aventurier passent d'abord.", default: true },
  reserveKamas: { type: "int", label: "Réserve de kamas", description: "Jamais dépensée en hôtel de vente.", min: 0, unit: "kamas", default: 100000 },
  kamasMin: { type: "int", label: "Gagner des kamas en dessous de", description: "Le script en gagne alors jusqu'à la réserve.", min: 0, unit: "kamas", default: 50000 },
  acheter: { type: "bool", label: "Acheter les ressources introuvables", description: "Pour les stuffs, les clefs et les métiers : achète les ressources introuvables, ou toute la quantité encore manquante après 50 combats pendant leur recherche sans en obtenir une seule. Demande « Gérer les kamas ».", default: true },
  acheterPieces: { type: "bool", label: "Acheter les Dofus, familiers et montures", description: "Ceux des stuffs, tranche après tranche. Les familiers et montiliers au niveau 100, les montures au niveau 200. S'il manque des kamas, le script finit les autres pièces possibles, puis en gagne. Demande « Gérer les kamas ».", default: true },
  prixMaxEcart: { type: "int", label: "Écart maximal à l'achat", description: "Kamas acceptés en plus du prix moyen par objet. Pour les familiers, montiliers et montures, le prix médian des annonces au niveau maximum sert de référence, s'il y en a au moins 3. Sans prix de référence, le script n'achète pas.", min: 0, max: 1000000000, unit: "kamas de plus", default: 500000 },
  prixRessourceMaxPct: { type: "int", label: "Prix maximal des ressources", description: "Prix maximum d'une ressource en pourcentage de son prix moyen : 300 signifie trois fois le prix moyen. Les ressources récoltables ne sont jamais achetées.", min: 100, max: 10000, unit: "% du prix moyen", default: 300 },
  prixMaxMonture: { type: "int", label: "Prix maximum d'un familier ou d'une monture", description: "Aussi pour les montiliers. Au-delà, le script attend une annonce moins chère. 0 : pas de limite.", min: 0, unit: "kamas", default: 10000000 },
  mode: { type: "string", label: "Mode", description: "Progression : stuff, zones et donjons. Farm kamas : ce qui rapporte le plus. Up métier : monter le métier choisi. Farm métier : récolter avec le métier choisi ce qui rapporte le plus, prix moyen et abondance mesurés au fil des tours.", choices: [{ value: "progression", label: "Progression" }, { value: "kamas", label: "Farm kamas" }, { value: "upMetier", label: "Up métier" }, { value: "farmMetier", label: "Farm métier" }, { value: "astuces", label: "Astuces kamas" }], default: "progression" },
  astuces: { type: "array", of: "int", label: "Astuces kamas choisies", description: "1 : Filet de capture universel. 2 : Extrait de mangeoire. Vide : toutes. Chacune fait sa boucle, à tour de rôle.", default: [] },
  metierMode: { type: "int", label: "Métier du mode", description: "Pour « Up métier » et « Farm métier » (récolte seulement pour ce dernier).", min: 0, default: 0 },
  ressourcesMetier: { type: "array", of: "int", label: "Ressources du farm métier", description: "Jusqu'à 4 ressources du métier choisi. Vide : les plus rentables, mesurées en kamas par heure.", ref: "items", default: [] },
  butinMetier: { type: "string", label: "Butin du farm métier", description: "Vendu à l'hôtel de vente ou stocké en banque, une fois les sacs pleins.", choices: [{ value: "vendre", label: "Le vendre" }, { value: "banque", label: "Le stocker en banque" }], default: "vendre" },
  modeKamas: { type: "bool", label: "Mode kamas maintenant", description: "À n'importe quel niveau : récoltes, drops et fabrications rentables pour le niveau du personnage et de ses métiers, puis vente. Passe avant le stuff, les zones et les donjons, qui continuent seulement quand tout est en vente ou que rien n'est rentable. Ne vend pas ce qui sert au stuff actuel.", default: false },
  kamasFin: { type: "bool", label: "Faire des kamas une fois le stuff terminé", description: "Au niveau 200 : récolte, drops et fabrications, selon ce qui rapporte le plus par heure et ce qui se vend. Ne fabrique qu'avec ce que le script vient d'obtenir, sans la banque ni achat. Demande « Gérer les kamas ».", default: true },
  prixMin: { type: "int", label: "Ne pas vendre sous", description: "Par objet.", min: 0, unit: "kamas pièce", default: 10 },
  delaiReajustement: { type: "int", label: "Délai de réajustement des prix", description: "Délai après mise en vente ou dernière vérification des annonces du script.", min: 1, max: 720, unit: "heures", default: 48 },
  prixPlancher: { type: "int", label: "Prix de vente au moins", description: "Le script vend 1 kama sous le moins cher, mais jamais sous cette part du prix moyen.", min: 0, max: 100, unit: "% du prix moyen", default: 50 },
  succes: { type: "bool", label: "Récupérer les succès", description: "Récupère d'un coup les récompenses des succès terminés.", default: true },
  zaaps: { type: "bool", label: "Prendre les zaaps", description: "Quand aucun chemin ne mène là où il va, prend un zaap connu qui en rapproche. Environ 10 kamas par carte à vol d'oiseau.", default: true },
  ilesDebloquees: { type: "array", of: "int", ref: "areas", label: "Îles débloquées", description: "Îles déjà accessibles à ce personnage. Le script reconnaît aussi les îles visitées et tente les accès nécessaires.", default: [] },
  zonesDebloquees: { type: "array", of: "int", ref: "sub_areas", label: "Zones débloquées", description: "Zones déjà accessibles à ce personnage, en complément des zones visitées automatiquement.", default: [] },
  zonesExclues: { type: "array", of: "int", label: "Zones à ne pas faire", ref: "sub_areas" },
  fenetre: { type: "bool", label: "Fenêtre de suivi sur le Mac", description: "Donne à la fenêtre « Suivi du bot » ce qu'elle affiche. Relance le script après un changement.", default: true },
  direRecoltes: { type: "bool", label: "Afficher les récoltes", description: "Une ligne par récolte dans la console : ce qu'elle donne et l'XP du métier.", default: true },
  defis: { type: "bool", label: "Essayer les challenges", description: "Choisit le bonus, et joue si possible les tours de l'IA qui respectent le challenge : Zombie, Statue, Versatile, Nomade, Hardi, Prudent, Premier, Dernier, Cruel, Ordonné, Élitiste, Imprévisible et Tueur à gages. Hors donjon, et jamais si le tour est nettement moins bon. À activer ou désactiver avant de lancer le script.", default: true },
  bonusDefi: { type: "string", label: "Bonus des challenges", choices: [{ value: "drop", label: "Drop" }, { value: "xp", label: "XP" }], default: "drop" },
  defisVie: { type: "int", label: "Laisser les challenges sous", description: "En dessous de cette part de sa vie, le personnage ne suit plus le challenge.", min: 0, max: 100, unit: "% de vie", default: 60 },
  sauvegardeAuto: { type: "bool", label: "Sauvegarde automatique", description: "Demande la tâche de sauvegarde du Mac. Après un redémarrage d'Asterobot, le script attend la copie de l'avancement et la reprend. Sans copie au bout de 10 minutes, il s'arrête au lieu de repartir de zéro.", default: false },
  sauvegarde: { type: "string", label: "Copie à reprendre (ne pas modifier)", description: "Remplie puis vidée par la tâche de sauvegarde du Mac. Vide en temps normal.", default: "" },
  dejaFait: { type: "map", of: "int", label: "Monstres déjà battus", description: "Par numéro de zone. À remplir après un redémarrage d'Asterobot, qui efface la mémoire du bot, avec la ligne « sauvegarde » de la console." },
};

export const actions = {
  etat: { label: "Afficher l'avancement", description: "Écrit dans la console les zones faites, en cours et à venir.", run: summary },
  acheterRessource: { label: "Acheter la ressource recherchée", description: "Interrompt la recherche, y compris dans un donjon, et achète tous les exemplaires encore manquants.", run: buyCurrentResource },
  acheterRessourcesCraft: { label: "Acheter toutes les ressources du craft", description: "Achète les ressources manquantes de la fabrication affichée ou de l'objet choisi.", args: { item: { type: "int", label: "Objet à fabriquer", ref: "items", min: 0, default: 0 } }, run: buyCurrentCraftResources },
  annulerAchatRessource: { label: "Annuler l'achat demandé", description: "Retire la demande d'achat tant qu'aucune transaction n'a commencé et reprend la recherche.", run: cancelCurrentResourceBuy },
  vendreSurplusBanque: { label: "Vendre les surplus de banque", description: "Met en vente les ressources de la banque ou reprend les lots indiqués déjà retirés.", args: { items: { type: "array", of: "int", ref: "items", default: [] } }, run: requestBankSale },
};

export default async function behavior() {
  if (session.shared) {
    botInfo("progression : session relayée, le script ne fait rien");
    return;
  }

  void farm().catch((error) => {
    // Un rechargement ou un arrêt demandé ferme normalement l'ancien runtime.
    // Ce n'est pas une panne du script et ne doit pas créer une alerte « arrêt ».
    if (/^(behavior runtime closed|session closed)$/i.test(String(error?.message ?? error))) return;
    const message = `progression : arrêt - ${error?.message ?? error}`;

    botError(message);
    raise("progression", message);
    addNotice("arret", "Script arrêté", String(error?.message ?? error));
  });
}
