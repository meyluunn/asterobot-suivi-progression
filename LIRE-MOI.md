# Suivi du bot 6.9 et Progression 0.26.88

Cette archive contient les deux projets sources à consulter ensemble.

## Application macOS

- `suivi-source-6.9/main.swift` contient le point d’entrée et le modèle qui interroge Asterobot.
- `Dashboard.swift`, `Modes.swift` et les autres vues SwiftUI gèrent le tableau de bord, les objectifs, les modes et les historiques.
- `Pilote.swift` gère les commandes du bot et le démarrage ou l’arrêt du serveur.
- `Sauvegarde.swift` gère la copie locale de la mémoire et des historiques.
- `Info.plist` et `Resources/Suivi.icns` proviennent de l’app installée. Les images du jeu utilisées par l’interface sont facultatives pour compiler et ne sont pas incluses. Le dossier peut être fourni via `SUIVI_IMAGES`.

Depuis `suivi-source-6.9`, compiler avec Xcode et la commande `swiftc -O *.swift -o Suivi`. Pour reconstituer le bundle, placer `Suivi` dans `Contents/MacOS/`, la ressource dans `Contents/Resources/` et le plist dans `Contents/`. Le plist fixe macOS 14 comme version minimale.

## Script Asterobot

- `progression-0.26.88/index.js` est le point d’entrée du paquet.
- `asterobot.json` est le manifeste de la version installée, avec la dépendance `@asterobot:base` 0.2.0.
- `lib/farm.js` orchestre la progression, les métiers, l’équipement, les combats et les échanges.
- `lib/train.js` compare le coût en effort et l’XP des recettes.
- `lib/drop-plan.js` repère les ingrédients que le même farm peut fournir avant d’acheter le reliquat.
- `lib/view.js` publie l’état affiché par l’app dans la mémoire du bot.

## Liaison

L’app SwiftUI utilise l’API HTTP locale d’Asterobot, par défaut sur le port 8080. Elle lit notamment `/api/botmanager/{nom}/memory` et les réglages, et transmet les commandes au script. Le script s’exécute dans Asterobot et utilise les modules de son SDK JavaScript.

L’archive contient les sources, le manifeste et les deux éléments du bundle listés ci-dessus. Aucun compte, jeton, journal, historique en jeu ni fichier de sauvegarde personnel n’est inclus.
