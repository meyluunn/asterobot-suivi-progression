# Suivi du bot et Progression

Projet communautaire pour [Asterobot](https://asterobot.net/). **Progression** est un paquet JavaScript qui gère les objectifs, l’équipement, les métiers et la recherche d’ingrédients. **Suivi du bot** est un tableau de bord macOS qui lit l’état du bot et transmet ses commandes à Asterobot via l’API locale sur le port 8080.

## 🎯 Objectif principal

**Progression** est conçu avant tout pour permettre une progression
autonome et cohérente du personnage, en privilégiant une approche
basée sur l'autosuffisance.

Son fonctionnement principal repose sur :

- La progression du personnage grâce au farm de zones adaptées
  à son niveau.
- La récolte des ressources nécessaires à la fabrication de
  ses propres équipements.
- La montée en niveau des métiers de récolte et de craft.
- L'évolution progressive de ses équipements en fonction de
  son niveau et de ses besoins.
- Le choix d'un ou plusieurs éléments de combat, avec un
  élément principal défini par défaut.

## 🕹️ Modes de fonctionnement

En complément de son mode de progression autonome, **Progression**
propose différents modes d'utilisation indépendants :

- Farm de zones et de ressources.
- Montée en niveau du personnage.
- Montée en niveau des métiers.
- Récolte de ressources.
- Fabrication d'équipements.

## ⚙️ Personnalisation

**Progression** dispose de nombreux paramètres permettant d'adapter
son comportement aux objectifs et aux préférences de l'utilisateur.

Chaque mode peut être configuré afin de privilégier certaines
activités, ressources, zones, professions ou orientations
élémentaires.

## Aperçu

Captures réalisées avec un personnage et des données fictifs.

### Tableau de bord

![Tableau de bord de Suivi du bot avec les objectifs et les métiers](docs/captures/tableau-de-bord.png)

### Choix du mode

![Sélecteur de modes de Suivi du bot ouvert sur Up métier](docs/captures/choix-du-mode.png)

## Utilisation

1. Installez Asterobot, configurez votre compte et vérifiez que le serveur local répond.
2. Installez le paquet `progression` dans la bibliothèque Asterobot avec sa dépendance `@asterobot:base` 0.2.0. Les sources sont dans [progression](progression/), avec `index.js`, `asterobot.json` et le dossier `lib/`. Pour une installation via l’API, créez la version avec `POST /api/library/packages`, enregistrez le manifeste avec `PUT /api/library/packages/manifest`, puis envoyez l’ensemble des modules avec `PUT /api/library/packages/sources`.
3. Connectez votre bot et lancez le paquet `progression`.
4. Sur macOS 14 ou ultérieur, téléchargez l’app dans **Releases**, décompressez-la et ouvrez-la. Le script peut aussi fonctionner seul. Les images du jeu sont facultatives et peuvent être fournies localement via `SUIVI_IMAGES`.

En cas de souci, indiquez les versions d’Asterobot, de Progression et de Suivi du bot, le comportement observé et un extrait de journal anonymisé.
