# Nestor — Plan des lots

> Généré par Nestor depuis `plan.yaml` : ne pas modifier à la main.
> États : `[x]` validé · `[~]` en cours · `[ ]` à venir · `[-]` abandonné.

## Vue d’ensemble

| Phase | Objectif | Lots validés |
|---|---|---|
| 1 — Socle | Socle : serveur, IA, patchs, moteur, Git, premier lot de bout en bout, plan maître et supervision, interface v1 | 14 / 14 |
| 2 — IA locale | IA locale : fournisseur local, verrou GPU, banc d'essai | 2 / 4 |
| 3 — Suivi et qualité | Suivi et qualité : toutes les portes, documentation, architecture, documents, recherche, nuit, notifications | 0 / 14 |
| 4 — Skills et conception | Skills et conception (Conception : Cadrage, Skills, Plan) | 0 / 6 |
| 5 — Prototypage et design | Prototypage et design (Conception, étape Écrans et maquettes ; P7) | 0 / 6 |
| 6 — Preuve de généricité | Preuve de généricité : projets A et B | 0 / 4 |
| 7 — Livraison | Livraison (onglet Livraison, releases, déploiement) | 0 / 7 |
| 8 — Suite | Rapport exportable, bascule locale, contrôle d'écran local | 0 / 4 |

## Phase 1 — Socle

| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |
|---|---|---|---|---|---|---|---|
| [x] | L1-01 | Dépôt, serveur et web app | Dépôt, serveur Node + page, lancement à l'ouverture de session, Tailscale HTTPS, connexion, web app sur le téléphone | — | Page en 4G, injoignable hors Tailscale | conversation | — |
| [x] | L1-02 | Fournisseur claude-cli | Fournisseur `claude-cli` sans outil, sortie JSON, tokens, surcoût mesuré | — | Appel réel, aucun fichier lu | conversation | — |
| [x] | L1-03 | Extraction et patchs | Extraction, format de réponse, `git apply`, refus de Git renvoyé, hors plan, fins de ligne | — | Tests des 6 cas | conversation | — |
| [x] | L1-04 | Moteur et commandes | Moteur (file, machines en données, reprise), exécuteur de commandes déclarées | — | Redémarrage en pleine file | conversation | — |
| [x] | L1-05 | Formats .nestor et Git du lot | Formats minimaux `.nestor/`, profil TypeScript, Git du lot (worktree, commit, push, MR, retour arrière) | — | MR créée puis annulée | conversation | `4eb793b` |
| [x] | L1-06 | Machine de lot | Machine de lot complète (plan → patch → P0 / P1 → checklist → fiche → commit → push → MR), CLI `lot` | — | Lot réel BAS-02, MR #2 | conversation | `b50eb63` |
| [x] | L1-06.1 | Dépôt nestor et instance d’essai | Dépôt `nestor` reconnu comme projet ; instance d'essai (4319, données d'essai, Tailscale 8443) ; garde-fou données réelles ; verrou des dépendances dans le profil ; `mettre-a-jour-nestor.cmd` ; mesure du cache et paquet rangé ; BAS-01 rattaché | — | Dépôt reconnu ; essai sur le téléphone, base réelle inchangée ; verrou commité (vrai npm) ; mise à jour réelle et échec simulé ; relevé du cache | conversation | `7b96bd4` |
| [x] | L1-07a | Squelette de l'interface | API des lots et attentes (lecture), SSE ; squelette de l'interface de la maquette : barre du haut (projet, recherche inactive, état de Nestor, « À faire »), barre d'onglets (onglets non construits grisés), colonne de widgets, mise en page PC et téléphone, mascotte ; `essai-projet.cmd` (projet et lot dans l'instance d'essai) | tous (cadre, page `Accueil` v`1797592619-45e4`) | Checklist 7/7 sur l'instance d'essai, PC puis téléphone (ligne 6 : défaut connu, voir écarts) | nestor | `e9954fe` |
| [x] | L1-07b1 | Lot en cours et décisions | Correctifs de L1-07a (annulation qui termine la tâche en attente, arguments entre guillemets de `essai-projet.cmd`, nouvelle version de la web app prise sans effacer les données du site) ; API des lots et des décisions (valider / commenter un plan, checklist OK / KO avec commentaire, hors plan, valider le lot, débloquer, annuler) ; écran « Lot en cours » (frise, à toi de jouer, contrôles, ce qui s'est passé, décision) | Lot en cours (`Main` v`1797592619-45e4`) | BAS-01 mené dans l'instance d'essai depuis le PC (MR #3) puis le téléphone (MR #4, fusionnée) ; tests ciblés 25 / 25 | conversation | `c0bfb0c` |
| [x] | L1-07b2 | Accueil | Accueil : bandeau et prochaine action, cartes des projets, « Aujourd'hui », widgets « À faire pour moi », « Je travaille sur », « Cohérence du plan » (état vide jusqu'à L1-07c) ; correctif : une nouvelle version de la web app garde l'onglet et n'interrompt pas une saisie ; `ia.plan` en `sonnet` ; test e2e `accueil.spec.ts` lancé. **Lot test de la règle 11** | Accueil (`Accueil`) | Accueil à jour en direct pendant BAS-03 (bac à sable), PC puis téléphone ; e2e OK | conversation | `7970be0` |
| [x] | L1-07c1 | Plan maître | Plan maître (M14) : format `plan.yaml` (phases, lots, tâches, sous-tâches), `PLAN.md` généré ; import de ce document et de `MAQUETTE.md` (tient lieu d'`ecrans.yaml`) ; lots sortis de `modules.yaml` (dépôts `nestor` et bac à sable) ; états et commits écrits par Nestor dans le plan ; CLI `plan` ; phase et avancement de l'Accueil lus dans le plan ; correctif : `relancer-nestor.cmd` fiable | Accueil (cartes) | Plan de Nestor importé et identique à ce document (lots, états, commits) ; lot du bac à sable dont l'état et le commit s'écrivent dans son plan ; relance réussie à la clôture | conversation | `75f291d` |
| [x] | L1-07e | Robustesse des lots | Robustesse des lots menés par Nestor (constats de L1-07a) : patch d'un fichier déjà modifié dans le lot (refus de Git), paquet limité aux fichiers de la tâche, écritures en cache par appel mesurées et réduites, checklist contrôlée contre les commandes réelles | — | Lot du bac à sable qui modifie un fichier déjà touché par une tâche précédente : aucun patch refusé ; coût par appel relevé et comparé à L1-07a ; même petit lot du bac à sable mené par Nestor et en conversation, % de forfait relevé avant et après chacun | conversation | `3bb551b` |
| [x] | L1-07c2 | Supervision | Supervision (M14) : étape après chaque lot (contrôles déterministes, appel de cohérence, mises à jour du plan proposées, acceptées ou refusées) ; registre des écarts ; « Préparer un relais » ; en ligne de commande ; étape Supervision dans la frise de « Lot en cours » et dernier contrôle dans « Cohérence du plan » | Lot en cours (frise), Accueil (widget) | Écart planté détecté sur un lot du bac à sable ; plan mis à jour après validation | conversation | `9c981a9` |
| [x] | L1-07d | Onglet Plan et fiche de lot | Onglet Plan (phases, lots, tâches ; Nouvelle demande ajoutée au plan ; panneau Supervision), bloc « Une demande ? » de l'Accueil et fiche de lot (liens dont l'adresse de la MR, patch en vue diff, Reprendre) ; saisie gardée au changement d'onglet ; nom du bandeau lu dans `config.yaml` | Plan, Fiche, Accueil | Un lot du bac à sable piloté de bout en bout depuis l'interface | conversation | `758eb47` |

## Phase 2 — IA locale

| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |
|---|---|---|---|---|---|---|---|
| [x] | L2-01 | Tout modèle, local ou propriétaire | Tout modèle, local ou propriétaire : fournisseur API compatible OpenAI (serveur local ou distant), autant de fournisseurs déclarés que voulu ; un modèle dont l'API n'est pas compatible reçoit son adaptateur (ajouté ici au besoin) ; dans la config de Nestor : adresse du serveur, référence de la clé (clé dans le coffre de Windows, jamais dans un fichier versionné), contexte effectif ; fournisseur et modèle choisis par projet et par type de tâche dans `projet.yaml` ; serveur local (Magnitude) joint par son adresse, lancé par commande déclarée si besoin ; Qwen4-35B-A3B en EQ2 (2-bit) | — | Appel réel à un modèle local par API compatible OpenAI et à un modèle propriétaire (Claude par `claude-cli`, forfait Pro), tokens comptés, même format de réponse ; changement de fournisseur d'un projet par `projet.yaml` seul ; clé absente des logs et des preuves | conversation | `41b0e49` |
| [x] | L2-02 | Verrou GPU | Verrou GPU : appel local et commandes « GPU » jamais en même temps ; mémoire vidéo libre lue par `nvidia-smi`, attente signalée | widget « Je travaille sur » | Deux tâches GPU sérialisées ; attente affichée | conversation | `39cbe5c` |
| [ ] | L2-03 | Banc d'essai | Banc d'essai : même lot mené par deux fournisseurs dans deux espaces isolés ; tableau comparatif (portes, essais, patchs refusés, durée, tokens/s, mémoire) dans les preuves | à maquetter d'abord | Comparaison sur 2 lots du bac à sable | conversation | — |
| [ ] | L2-04 | Mesures et choix par tâche | Mesures EQ2 / EQ3 sous Magnitude et décision par type de tâche (réglage `projet.yaml`), consignée dans l'architecture | — | Décision écrite, chiffres à l'appui | supervision | — |

## Phase 3 — Suivi et qualité

| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |
|---|---|---|---|---|---|---|---|
| [ ] | L3-01 | Formats complets de .nestor | Formats complets de `.nestor/` (M1) : `SUIVI.md`, `docs/<module>.md`, `environnements.yaml`, `ecrans.yaml` (résumé texte des écrans, version validée, lots liés), `skills.lock.yaml`, `archive/` ; contrôles zod | — | Projet complet reconnu | — | — |
| [ ] | L3-02 | Porte P4 : sécurité | Porte P4 (secrets, audit des dépendances, analyse statique, déclarés par le profil) avant tout code exécuté ; commandes en environnement réduit (aucun jeton ni clé) | Lot en cours (Contrôles) | Secret planté bloqué ; jeton absent de l'environnement | — | — |
| [ ] | L3-03 | Portes P3 et P5 | Porte P3 (revue de sécurité par l'IA, fichier de menaces) et P5 (simplification acceptée seulement si les portes restent vertes) | Lot en cours | Faille plantée signalée ; simplification annulée si elle casse | — | — |
| [ ] | L3-04 | Porte P2 automatique | Porte P2 automatique : pilotes ligne de commande et web (Playwright) ; instantané texte → test écrit par l'IA, rejoué sans IA ; enregistrement d'un parcours par David | Lot en cours (tests) | Test écrit puis rejoué sans IA sur le bac à sable | — | — |
| [ ] | L3-05 | Porte P6 : fiche et documentation | Porte P6 : fiche complète, documentation de module avec diagrammes Mermaid, `SUIVI.md` écrit par l'IA et contrôlé ; widget « Documents mis à jour » de « Lot en cours » | Fiche, Lot en cours | Fiche incomplète bloquée | — | — |
| [ ] | L3-06 | Carte du dépôt | Carte du dépôt (commande du profil, JSON commun ; TypeScript : API du compilateur + dependency-cruiser) ; diagrammes mesurés | — | Carte du dépôt `nestor` produite | — | — |
| [ ] | L3-07 | Onglet Architecture | Onglet Architecture : graphe React Flow + ELK depuis `modules.yaml`, avancement par module, clic module ou flèche, « Expliquer » | Architecture | Clic sur un module affiche rôle, lots, liens | — | — |
| [ ] | L3-08 | Onglet Documents | Onglet Documents : arborescence de `.nestor/`, lecture Markdown et Mermaid, versions par lot, « Lot de conception » | Documents | Version d'un document au moment d'un lot affichée | — | — |
| [ ] | L3-09 | Recherche globale | Recherche globale (index SQLite plein texte : lots, fiches, décisions, documents, commits) | barre du haut | Une décision retrouvée par mot-clé | — | — |
| [ ] | L3-10 | Avant / après en image | Avant / après en image pour un lot qui touche un écran ou un document produit | Lot en cours | Captures avant / après d'un lot web | — | — |
| [ ] | L3-11 | Dérive et budget | Dérive et budget (M7) : contrôles de taille, budget tokens et durée par lot (durées estimées affichées à l'Accueil), découpage d'un plan trop gros, widget du forfait avec alertes 75 / 90 % | Accueil, Lot en cours | Lot trop gros découpé ; alerte affichée | — | — |
| [ ] | L3-12 | Tâches de nuit | Tâches de nuit (suites complètes, audits), widget « Cette nuit », plans validés d'avance exécutés la nuit | Accueil | Échec de nuit visible le matin avec lot correctif proposé | — | — |
| [ ] | L3-13 | Notifications | Notifications Web Push (par projet et par type, regroupées) | — | Notification reçue sur le téléphone | — | — |
| [ ] | L3-14 | Annulation et lots groupés | Lots : annuler un lot validé (revert, lots dépendants signalés), lots de conception, petites demandes groupées | Fiche, Lots | Annulation d'un lot ancien du bac à sable | — | — |

## Phase 4 — Skills et conception

| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |
|---|---|---|---|---|---|---|---|
| [ ] | L4-01 | Collecte des skills | Étude de l'existant (principe 12) ; adaptateurs de collecte des 4 sources ; tâche de fond reprise après redémarrage | — | Rapport d'étude ; candidats collectés | — | — |
| [ ] | L4-02 | Préfiltre et audit des skills | Préfiltre (audit de la source, fraîcheur, 30 meilleurs par catégorie) et audit statique sans IA | — | Skill piégé écarté | — | — |
| [ ] | L4-03 | Notation des skills | Notation IA sur 10 (grille §8), shortlist ≥ 7, validation, gel (copie, hash, `skills.lock.yaml`) | Conception (Skills) | Shortlist validée, copie figée | — | — |
| [ ] | L4-04 | Sélection et injection des skills | Sélection par projet (socle + spécifiques, sans plafond), contrôle de conflits, injection en entier par étape, alerte si le contexte effectif est dépassé | — | Skill présent en entier dans le paquet | — | — |
| [ ] | L4-05 | Onglet Conception : cadrage et skills | Onglet Conception (frise des 4 étapes), étapes Cadrage (description, documents générés et validés un par un) et Skills (oui / non, relance avec remarques) ; carte « Nouveau projet » de l'accueil | Conception, Accueil | Projet neuf créé depuis l'interface jusqu'aux skills | — | — |
| [ ] | L4-06 | Étape Plan et projet existant | Étape Plan (brouillon, puis validation versée dans `plan.yaml`) et démarrage d'un projet existant (cartographie, `BESOIN:`, mode lecture en option) | Conception | Projet existant cartographié | — | — |

## Phase 5 — Prototypage et design

| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |
|---|---|---|---|---|---|---|---|
| [ ] | L5-01 | Étude de l'existant design | Étude de l'existant (Open Design, Frameground, Nimbalyst, Style Dictionary) et décision | — | Rapport d'étude validé | — | — |
| [ ] | L5-02 | Écrans et système de design | `ecrans.yaml`, parcours en graphe, système de design (pistes, choix de David), converti au format de la stack | Conception (Écrans) | Système de design validé | — | — |
| [ ] | L5-03 | Maquettes par écran | Maquettes HTML par écran, fil de fer et haute fidélité, versions, commentaires et retouches | Conception (Écrans) | Écran passé de brouillon à validé | — | — |
| [ ] | L5-04 | Prototype et export | Prototype cliquable et export pour revue (HTML autonome, PDF) | Conception (Écrans) | Export ouvert hors de Nestor | — | — |
| [ ] | L5-05 | Règle stricte des lots d'écran | Règle stricte (lot d'écran bloqué sans maquette validée ou d'après une version périmée), maquette dans le paquet, traçabilité écran ↔ lots et état de développement par écran (aussi sur les cartes de l'Accueil), P7 (jetons de design + comparaison visuelle), reprises proposées si une maquette change | Lot en cours | Lot d'écran bloqué puis débloqué | — | — |
| [ ] | L5-06 | Maquettes des projets A et B | Maquettes validées des projets A (jeu) et B (décors) | Conception (Écrans) | Écrans validés des deux projets | — | — |

## Phase 6 — Preuve de généricité

| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |
|---|---|---|---|---|---|---|---|
| [ ] | L6-01 | Profil Python et Blender | Profil Python + Blender 5.2 et pilote « application hôte scriptable » (mode script, vérification de scène, image comparée) | — | Test sans interface rejoué sur le projet B | — | — |
| [ ] | L6-02 | Web mobile et canvas | Pilote web en émulation mobile et accès de test au canvas (Phaser) | — | Test du jeu rejoué sans IA | — | — |
| [ ] | L6-03 | Checklist sur appareil | Checklist sur appareil physique, cochable au téléphone | — | Test du jeu sur Android et iPhone | — | — |
| [ ] | L6-04 | Revue de généricité | Revue de généricité : projets A et B menés sans changer le cœur | — | Aucun code propre à A ou B dans le cœur | — | — |

## Phase 7 — Livraison

| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |
|---|---|---|---|---|---|---|---|
| [ ] | L7-01 | Pipeline de livraison | Modes de livraison, `pipeline.yaml`, onglet Livraison (étapes, réglage de l'étape choisie) | Livraison | Pipeline réglé depuis l'interface | — | — |
| [ ] | L7-02 | Adaptateurs de livraison | Contrat d'adaptateur ; adaptateurs v1 : Commande, Manuel, Gestion de version | Livraison | Étapes exécutées avec contrôles avant / après | — | — |
| [ ] | L7-03 | Page Release | Consignes de mise en prod accumulées par lot ; page Release (lots, données, étapes manuelles, contrôles, rétrospective) | à maquetter d'abord | Release préparée à partir de 3 lots | — | — |
| [ ] | L7-04 | Déploiement sans IA | Moteur de déploiement sans IA (« Livrer », pauses manuelles, arrêt, retour arrière des étapes sûres, analyse des logs masqués, coffre de Windows) | Livraison, Accueil | Échec simulé arrêté et analysé | — | — |
| [ ] | L7-05 | Évolution des données | Évolution des données (unités versionnées, suivi par environnement, outil de la stack ou mini-gestionnaire) | — | Unités appliquées dans l'ordre, une seule fois | — | — |
| [ ] | L7-06 | Répétition | Répétition sur un environnement dédié | — | Répétition complète | — | — |
| [ ] | L7-07 | Livraison d’un projet test | Livraison complète d'un projet test | — | Release livrée et tracée | — | — |

## Phase 8 — Suite

| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |
|---|---|---|---|---|---|---|---|
| [ ] | L8-01 | Rapport exportable | Rapport de projet exportable (PDF, Word, diaporama) depuis l'onglet Documents | — | — | — | — |
| [ ] | L8-02 | Bascule vers le modèle local | Bascule progressive vers le modèle local, type de tâche par type de tâche, selon le banc | — | — | — | — |
| [ ] | L8-03 | Contrôle d'écran local | Pilote optionnel « contrôle d'écran local » (modèle local avec vision, dans une machine virtuelle) | — | — | — | — |
| [ ] | L8-04 | Nouveaux profils et pilotes | Nouveaux profils, pilotes et adaptateurs au fil des projets réels (lots ajoutés ici au besoin) | — | — | — | — |
