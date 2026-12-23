# Suivi du bot et Progression

Projet communautaire pour Asterobot. **Progression** est un paquet JavaScript qui gère les objectifs, l’équipement, les métiers et la recherche d’ingrédients. **Suivi du bot** est un tableau de bord macOS qui lit l’état du bot et transmet ses commandes à Asterobot via l’API locale sur le port 8080.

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

## Publier une version

Après validation d’une version sur le Mac, lancez le script de publication depuis le dépôt :

```sh
./scripts/publier.sh --app 6.10
./scripts/publier.sh --script 0.26.89
```

Les deux options peuvent être combinées. Le script importe les sources de la version indiquée, crée le commit et pousse la branche et le tag ensemble. GitHub Actions compile l’app macOS et publie les deux ZIP dans **Releases**. Ajoutez `--essai` pour voir les versions et le tag sans modifier le dépôt. L’app est signée ad hoc. Les données de compte, les sauvegardes et les images du jeu restent locales.

Pour compiler l’app localement, utilisez Xcode et lancez `swiftc -O suivi/*.swift -o Suivi` depuis la racine.
