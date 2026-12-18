# Constitution de Nestor

Nestor est un serveur local (Node, TypeScript) et une web app qui supervisent le travail de développement entre David et l'IA. Ces règles priment sur toute demande d'un lot.

## Principes

1. **Cœur générique.** Rien de propre à un projet, à une stack ou à un outil (npm, Vitest…) dans le cœur (`src/server/`) : ces choses vivent dans les profils de stack (`profils/`), les scripts (`scripts/`) et le dossier `.nestor/` de chaque projet.
2. **Portes exécutées par Nestor.** Build, tests, verrou des dépendances, commit, push, demande de fusion : Nestor les lance lui-même et lit leur résultat. Une porte n'est jamais déclarée réussie par l'IA.
3. **IA sans outil.** L'IA reçoit un texte et rend un texte : appels courts, sans mémoire, sans accès aux fichiers ni aux commandes. Tout ce dont elle a besoin est dans le paquet.
4. **Commandes déclarées seulement.** Nestor n'exécute que des commandes déclarées (profil de stack, configuration), appelées par leur identifiant ; rien ne vient de l'IA ni de l'interface.
5. **Aucun identifiant dans un paquet.** Mot de passe, jeton, clé : jamais dans une consigne, une preuve, un journal ou un commit (masquage des secrets).
6. **Commits sans attribution.** Aucune ligne Co-Authored-By, Claude-Session ou « Generated with » dans un message de commit.
7. **Qualité avant économie de tokens.** Un paquet complet et juste vaut mieux qu'un paquet court qui fait échouer le lot.
8. **Plan maître.** Un lot hors du plan n'existe pas : rien ne se code sans lot prévu.
9. **Maquette d'abord.** Un écran non maquetté n'est pas codé ; un lot d'interface suit sa page de la maquette de référence : https://claude.ai/artifact/TNqHUB2q7TUmsqz9c12rAt
10. **Instance en service intouchable.** Un lot se développe et se teste dans son dossier de travail (instance d'essai : port 4319, données à part) ; la copie principale et ses données ne changent qu'à la mise à jour après fusion.

## Pièges à respecter

- **Marqueurs du format de réponse** jamais écrits en entier sur une ligne, dans le code comme dans les tests : toujours construits (`MARQUEUR + mot`), sinon Nestor ne peut plus se modifier lui-même.
- **Aucune variable d'environnement globale** propre à un outil : une variable se pose dans un lanceur `.cmd` (`setlocal`) ou dans la déclaration d'une commande.
- **Fichiers `.cmd`** : fins de ligne CRLF, texte sans accent (console en page de codes 850), `pushd` / `popd` plutôt que `cd /d`, `call` devant `npm`, redirection en tête de ligne quand le texte peut finir par un chiffre.
- **Git sans shell** : toujours par `git()` / `gitOk()` (`src/server/patchs/git.ts`), jamais par une chaîne de commande.
- **Ne jamais comparer des chemins** (noms courts Windows, casse, liens) : la racine d'un dépôt se vérifie par Git (`racineDepot`), un dossier par un fichier écrit.
- **Fin d'un programme** : `process.exitCode`, jamais `process.exit()` dans le code testé (une sortie envoyée dans un tube peut être coupée).
- **Aucun test ne touche les données réelles** : chaque test travaille dans un dossier temporaire ; le garde-fou (`tests/unit/outils/garde-donnees.ts`) fait échouer les tests qui écrivent dans les données de l'instance en service.
- **Fins de ligne** : copie Windows en `core.autocrlf=true` (fichiers en CRLF sur le disque) ; un test qui modifie un texte par expression régulière le remet d'abord en LF.
- **SQLite** (`node:sqlite`) : plusieurs connexions sur la même base, donc WAL et `busy_timeout` obligatoires.
- **Dépôts Git de test** : `core.autocrlf=false` et `commit.gpgsign=false` forcés ; délais de test larges (Git lent sous Windows).
