# Terra Imperium

Jeu de stratégie en temps réel pour **Windows**. Récoltez les ressources, bâtissez votre cité, formez une armée et conquérez la carte avant votre adversaire.

> Terra Imperium est un jeu original : son nom, ses personnages, ses bâtiments, ses graphismes et sa musique ont été créés pour ce projet.

## Fonctionnalités

- Cartes générées à partir d'une graine (la même graine donne toujours la même carte), trois tailles et trois niveaux de difficulté.
- Quatre ressources : nourriture, bois, or et pierre.
- Quatre types d'unités : villageois, soldats, archers et cavaliers.
- Huit bâtiments : centre-ville, maisons, fermes, entrepôt, caserne, tir à l'arc, écurie et tour.
- Passage à l'âge suivant, brouillard de guerre, mini-carte et pause.
- Rendu 3D en temps réel : ciel physique, eau animée, ombres portées, végétation et textures procédurales.
- Musique et effets sonores générés par le jeu, sans fichier audio externe.
- Mises à jour automatiques.

## Captures d'écran

![Menu principal](docs/captures/menu.jpg)

*Menu principal : taille de la carte, difficulté et graine.*

![Début de partie](docs/captures/base.jpg)

*Début de partie : le centre-ville, des villageois et une maison.*

![Vue d'ensemble de la carte](docs/captures/carte.jpg)

*Vue d'ensemble de la carte vers la cinquième minute : forêts, lac et rivage.*

Ces captures viennent de la version navigateur, rendue sans carte graphique : l'aspect peut légèrement différer dans l'application Windows.

## Installer le jeu

1. Ouvrez la page **Releases** du dépôt GitHub.
2. Téléchargez `TerraImperium-Setup-<version>.exe` (Windows 10 ou 11, 64 bits).
3. Lancez l'installateur. Il s'installe pour votre seul compte, sans droits administrateur.

Windows SmartScreen peut afficher un avertissement, car le programme n'est pas encore signé numériquement. Cliquez sur **Informations complémentaires**, puis sur **Exécuter quand même**.

## Commandes

| Action | Commande |
| --- | --- |
| Sélectionner | Clic gauche (glisser pour sélectionner plusieurs unités) |
| Donner un ordre | Clic droit : déplacer, récolter ou attaquer |
| Déplacer la caméra | WASD (ZQSD sur clavier AZERTY), ou bords de l'écran |
| Tourner la vue | Flèches gauche et droite |
| Zoomer | Molette de la souris |
| Panoramique | Maintenir le clic du milieu |
| Construire | 1 à 7 (puis clic pour placer ; Maj pour placer plusieurs bâtiments) |
| Attaque-déplacement | G |
| Arrêter | X |
| Revenir au centre-ville | H ou Espace |
| Pause | P |
| Annuler ou menu pause | Échap |
| Couper la musique | M |

## Mises à jour automatiques

L'application vérifie les nouvelles versions au démarrage, puis toutes les 4 heures, à partir des publications GitHub. Lorsqu'une mise à jour est prête, une bannière propose de redémarrer pour l'installer.

## Développement

Prérequis : Node.js 22 et npm.

```bash
npm ci                # installer les dépendances
npm run desktop:dev   # lancer l'application depuis les sources
npm test              # tests unitaires (carte, pathfinding, simulation)
npm run typecheck     # vérifier les types TypeScript
npm run build         # vérifier les types et construire le rendu dans dist/
npm run desktop:pack  # créer un dossier de test non installable dans release/
npm run desktop:dist  # créer l'installateur Windows dans release/
```

Le serveur Vite (`npm run dev`) ne sert qu'au développement du rendu. Le produit livré est l'application Windows.

En local, `build.publish.owner` vaut `OWNER` dans `package.json` : les mises à jour restent inactives tant que le workflow de publication ne l'a pas remplacé.

## Publier une version

1. Augmentez `version` dans `package.json`, par exemple `1.0.1`.
2. Poussez le commit sur `main`.
3. Le workflow **Release Windows** construit l'installateur, puis publie la release `v<version>` avec `latest.yml`, le fichier utilisé par les mises à jour.

Si la release `v<version>` existe déjà avec son installateur, le workflow ne fait rien. Si elle existe sans installateur, il échoue et demande une nouvelle version. Le propriétaire et le nom du dépôt sont renseignés automatiquement pendant la publication.

## Intégration continue

Le workflow **CI** vérifie les types, lance les tests et construit le rendu à chaque push sur `main` et à chaque pull request.

## Licence

Ce projet est distribué sous licence MIT. Voir [LICENSE](LICENSE).
