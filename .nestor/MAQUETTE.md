# NESTOR — Maquette de l'interface (résumé)

> Maquette de référence : https://claude.ai/artifact/TNqHUB2q7TUmsqz9c12rAt — version du 18/12/2026 (`1797592619-45e4`).
> Ce fichier tient lieu d'`ecrans.yaml` pour Nestor lui-même (architecture M13) jusqu'à son import dans `.nestor/` en L1-07c1.
> Copie de référence pour les lots : `.nestor/maquettes/<page>.dc.html` du dépôt `nestor`, même version, empreintes dans `.nestor/maquettes/VERSION.md`. Toute nouvelle version validée est exportée en entier dans ce dossier, commitée, et notée ici.
> Ce résumé suffit à la supervision. Un lot qui code un écran lit **seulement** la page de cet écran : en conversation, dans `.nestor/maquettes/` du dépôt public ; mené par Nestor, jointe à son prompt système (à la main pour L1-07a, automatiquement en L5-05).
> Toute évolution de l'interface passe d'abord par la maquette, validée par David, puis par ce résumé.

## Règles communes

- PC d'abord ; téléphone = la même page, colonnes empilées, pour valider et cocher à distance.
- Style « majordome » : marine `#1E2A44`, laiton `#C9962E`, fond crème `#F7F5F0`, texte `#1C1F26` ; titres Space Grotesk, texte Inter, code JetBrains Mono ; cartes blanches arrondies (16 px).
- Mascotte : Nestor, petit robot majordome (nœud papillon, monocle). Il parle à la première personne (« je code L1-07b »).
- **Barre du haut** (toutes les pages) : mascotte + « Nestor », sélecteur de projet, recherche globale (Ctrl K), état de Nestor (« Je code L1-07b · tâche 2/3 »), bouton « À faire pour moi » avec compteur.
- **Onglets** (avec icône et compteur) : Accueil · Conception · Plan · Lot en cours · Architecture · Livraison · Documents.
- Colonne de widgets à droite selon la page.
- Bandeau « Nouvelle version prête » avec « Recharger maintenant », affiché quand une saisie retient le rechargement (ajouté en L1-07b2, non dessiné dans la maquette).
- Plan : bouton « Lancer » sur un lot à venir (demande préremplie, modifiable) et widget « Copie principale » (« Mettre à jour la copie ») ; ajoutés en L1-07d, non dessinés dans la maquette.
- Règle de la conception : on y prépare et on valide ; une fois validé, chaque élément vit dans son onglet (documents → Documents, lots → Plan).

## Pages

| Onglet | Page (fichier) | Contenu |
|---|---|---|
| Accueil | `Accueil` | Bandeau « Bonsoir David » avec la **prochaine action** (un bouton) ; cartes des projets (phase sur 4 points, avancement, lot actif) + « Nouveau projet » ; « Une demande ? » (saisie, dictée, proposition de Nestor : ajout au plan) ; journée. Widgets : À faire pour moi, Je travaille sur, Cohérence du plan, Cette nuit, Forfait Claude |
| Conception | `Cadrage` | Frise des 4 étapes (Cadrage, Skills, Écrans et maquettes, Plan ; état de chacune, cliquable). Ta description (modifiable, « Régénérer les documents ») ; documents produits (PROJET, CONSTITUTION, projet.yaml, ARCHITECTURE, modules.yaml) avec statut, Lire (→ Documents), Commenter. Widgets : capacités, architecture en bref, rôle de Conception vs Documents |
| Conception | `Conception` | Étape Skills : chiffres (sources, candidats, audités, proposés), skills par catégorie en cartes (note sur 10, source, audit, pourquoi, décision Oui / Non ou accepté / refusé / socle) ; « Il manque quelque chose ? » (relance avec remarques). Widgets : capacités, profils de stack |
| Conception | `Maquettes` | Étape Écrans et maquettes : liste des écrans avec, pour chacun, statut de la maquette (version) et état de développement (à coder, attend la validation, codé à jour, à reprendre ; lot concerné), système de design, parcours ; maquette (fil de fer / haute fidélité, versions) ; Valider l'écran, Demander une retouche, Exporter pour revue ; commentaires et retouches |
| Conception | `PlanPropose` | Étape Plan : brouillon (phases, lots), validation possible seulement quand les écrans sont validés ; une fois validé, le plan part dans l'onglet Plan |
| Plan | `Lots` | Plan maître (M14) : vues par phase / module / état ; Nouvelle demande ajoutée au plan ; phases repliables, lots (état, avancement, commit), tâches et sous-tâches cochées. Widgets : Supervision (dernier contrôle de cohérence, chiffres), Écarts (accepter / refuser), Relais de conversation |
| Plan | `Fiche` | Fiche d'un lot : Reprendre, Expliquer, Annuler (revert) ; objectif, ce qui a été fait, décisions, limites ; contrôles et tests ; liens (branche, PR/MR, commits, patch, preuves) ; documents au moment du lot ; lots liés ; coût |
| Lot en cours | `Main` | Frise du lot (Plan, Patch, Contrôles, Commit et MR, Test, Tes tests, Fiche, Supervision, Validé) ; « À toi de jouer » : tests en 3 colonnes (préparation, manipulation, attendu), OK / KO + commentaire ; avant / après en image ; contrôles en cases chiffrées ; ce qui s'est passé. Widgets : le lot, documents mis à jour, décision (Valider grisé tant que les tests ne sont pas OK, Annuler) |
| Architecture | `Graphe` | Graphe des modules (état, avancement), clic sur un module ou une flèche → explication à droite ; « Expliquer » |
| Livraison | `Pipeline` | Chemin d'un lot jusqu'à la prod, étape par étape (automatique, sur bouton, manuel) ; réglage de l'étape choisie ; mise en prod (« Livrer ») |
| Documents | `Documents` | Arborescence de `.nestor/` (projet, modules, lots, conception, livraison) ; lecture d'un document ; versions par lot ; rapport de projet (export) |

## Exemples de la maquette

Projets tests seulement : jeu de voiture Phaser (exemple principal : lot JV-04), appli décors (exemple de conception), Nestor (exemple de plan), bac à sable. Noms, commits et chiffres sont des exemples.

## Écrans encore à maquetter

- Banc d'essai (avant L2-03).
- Release (avant L7-03).
