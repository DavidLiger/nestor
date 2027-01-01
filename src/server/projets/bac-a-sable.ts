/**
 * Projet bac à sable (L1-05) : petit outil en ligne de commande TypeScript (une commande + tests Vitest),
 * avec son .nestor/ minimal, dépôt GitHub privé créé par gh. Rejouable : chaque étape déjà faite est sautée,
 * aucun fichier existant n'est réécrit.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ecrireCleConfig, lireConfig } from '../config.js';
import { Executeur } from '../moteur/commandes.js';
import { git, racineDepot } from '../patchs/git.js';
import { depotDuRemote, ErreurForge, gh } from './forge.js';
import { commiterLot, ErreurLot, shaBrancheDistante } from './git-lot.js';
import { plateformeCourante } from './profils.js';

export const ID_BAC_A_SABLE = 'bac-a-sable';
export const MESSAGE_CREATION = 'Creation du bac a sable de Nestor\n';

const json = (o: unknown) => JSON.stringify(o, null, 2) + '\n';

/** Fichiers du bac à sable (LF ; le .gitattributes garde les .cmd tels quels). */
export const FICHIERS_BAC_A_SABLE: Record<string, string> = {
  'package.json': json({
    name: 'bac-a-sable',
    version: '0.1.0',
    private: true,
    description: 'Projet bac à sable de Nestor : un petit outil en ligne de commande.',
    type: 'module',
    scripts: { build: 'tsc -p tsconfig.json', start: 'node dist/index.js Nestor', test: 'vitest run' },
    devDependencies: { '@types/node': '^26.6.12', typescript: '^7.0.2', vitest: '^5.1.2' },
  }),
  'tsconfig.json': json({
    compilerOptions: {
      target: 'ES2023',
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      strict: true,
      skipLibCheck: true,
      rootDir: 'src',
      outDir: 'dist',
      types: ['node'],
    },
    include: ['src'],
  }),
  '.gitignore': ['node_modules/', 'dist/', '.nestor/cache/', '.nestor/preuves/**/*.sortie.log', ''].join('\n'),
  '.gitattributes': ['# Fichiers Windows : CRLF conservés tels quels', '*.cmd -text', '*.bat -text', '*.ps1 -text', ''].join('\n'),
  'README.md': '# bac-a-sable\n\nProjet bac à sable de Nestor. `npm run build` puis `node dist/index.js <nom>` affiche une salutation.\n',
  'src/salut.ts': [
    '/** Salutation : « Bonjour, <nom> ! », ou « Bonjour ! » sans nom. */',
    'export function saluer(nom: string): string {',
    '  const n = nom.trim();',
    "  return n ? `Bonjour, ${n} !` : 'Bonjour !';",
    '}',
    '',
  ].join('\n'),
  'src/mots.ts': [
    '/** Nombre de mots (séparés par des blancs). */',
    'export function compterMots(texte: string): number {',
    '  const t = texte.trim();',
    '  return t ? t.split(/\\s+/).length : 0;',
    '}',
    '',
  ].join('\n'),
  'src/index.ts': [
    "import { compterMots } from './mots.js';",
    "import { saluer } from './salut.js';",
    '',
    "const nom = process.argv.slice(2).join(' ');",
    'console.log(saluer(nom));',
    'console.log(`(${compterMots(nom)} mot(s))`);',
    '',
  ].join('\n'),
  'tests/salut.test.ts': [
    "import { describe, expect, it } from 'vitest';",
    "import { saluer } from '../src/salut.js';",
    '',
    "describe('saluer', () => {",
    "  it('salue par le nom', () => expect(saluer('David')).toBe('Bonjour, David !'));",
    "  it('sans nom', () => expect(saluer('  ')).toBe('Bonjour !'));",
    '});',
    '',
  ].join('\n'),
  'tests/mots.test.ts': [
    "import { describe, expect, it } from 'vitest';",
    "import { compterMots } from '../src/mots.js';",
    '',
    "describe('compterMots', () => {",
    "  it('compte les mots', () => expect(compterMots(' un  deux trois ')).toBe(3));",
    "  it('texte vide', () => expect(compterMots('')).toBe(0));",
    '});',
    '',
  ].join('\n'),
  '.nestor/projet.yaml': [
    'nom: Bac à sable',
    'capacites:',
    '  interface: ligne de commande',
    '  donnees: aucune',
    '  plateformes: [windows]',
    '  livraison: aucune',
    '  cibles: [node]',
    '  taille: petite',
    'profils: [typescript]',
    'ia:',
    '  plan: { fournisseur: claude-cli, modele: sonnet }',
    '  code: { fournisseur: claude-cli, modele: sonnet }',
    '  fiche: { fournisseur: claude-cli, modele: sonnet }',
    '',
  ].join('\n'),
  '.nestor/modules.yaml': [
    'modules:',
    '  - id: BAS',
    '    titre: Outil de salutation',
    '    dependances: []',
    '',
  ].join('\n'),
  '.nestor/plan.yaml': [
    'phases:',
    "  - id: '1'",
    '    titre: Lots',
    '    lots:',
    '      - { id: BAS-01, titre: Commentaire de la salutation, module: BAS, type: reprise, etat: a-venir }',
    '      - { id: BAS-02, titre: Lanceur Windows, module: BAS, type: nouveau, etat: a-venir }',
    '',
  ].join('\n'),
  '.nestor/CONSTITUTION.md': [
    '# Constitution du bac à sable',
    '',
    "- Projet d'essai de Nestor : rien n'y est précieux.",
    '- Code TypeScript strict, tests Vitest pour chaque fonction.',
    '',
  ].join('\n'),
  '.nestor/lots/BAS-01.md': [
    '---',
    'id: BAS-01',
    'module: BAS',
    'type: reprise',
    'etat: a-venir',
    'fichiers: [src/salut.ts]',
    'tests: [tests/salut.test.ts]',
    '---',
    '',
    '## Spécification',
    '',
    'Compléter le commentaire de la fonction saluer.',
    '',
    '## Plan',
    '',
    'Modifier src/salut.ts.',
    '',
    '## Tâches',
    '',
    '- [ ] Commentaire',
    '',
    '## Checklist fonctionnelle',
    '',
    '- [ ] `node dist/index.js David` affiche « Bonjour, David ! »',
    '',
  ].join('\n'),
  '.nestor/lots/BAS-02.md': [
    '---',
    'id: BAS-02',
    'module: BAS',
    'type: nouveau',
    'etat: a-venir',
    'fichiers: [scripts/lancer.cmd]',
    'tests: []',
    '---',
    '',
    '## Spécification',
    '',
    "Lanceur Windows de l'outil.",
    '',
    '## Plan',
    '',
    'Créer scripts/lancer.cmd (CRLF).',
    '',
    '## Tâches',
    '',
    '- [ ] Lanceur',
    '',
    '## Checklist fonctionnelle',
    '',
    '- [ ] Double-clic sur scripts/lancer.cmd : la salutation s\'affiche',
    '',
  ].join('\n'),
};

export interface OptionsBacASable {
  donnees: string;
  /** Racine du projet, ex. D:\dev\nestor\projets\bac-a-sable. */
  dossier: string;
  /** Dépôt GitHub « propriétaire/nom », ex. DavidLiger/bac-a-sable. */
  depotGithub: string;
  /** Écrit chaque étape (fait / déjà fait). */
  log: (ligne: string) => void;
}

/** Crée (ou complète) le bac à sable, son dépôt GitHub privé, et l'ajoute aux projets suivis. */
export async function creerBacASable(o: OptionsBacASable): Promise<void> {
  const dossier = path.resolve(o.dossier);
  if (!/^[\w.-]+\/[\w.-]+$/.test(o.depotGithub)) throw new ErreurForge(`Dépôt GitHub invalide : ${o.depotGithub}`);
  fs.mkdirSync(dossier, { recursive: true });

  // 1. Fichiers : seulement les absents.
  const ecrits: string[] = [];
  for (const [chemin, contenu] of Object.entries(FICHIERS_BAC_A_SABLE)) {
    const f = path.join(dossier, ...chemin.split('/'));
    if (fs.existsSync(f)) continue;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, contenu, 'utf8');
    ecrits.push(chemin);
  }
  o.log(ecrits.length ? `fichiers écrits : ${ecrits.join(', ')}` : 'fichiers : déjà présents');

  // 2. Dépôt Git, branche main.
  let estDepot = true;
  try {
    await racineDepot(dossier);
  } catch {
    estDepot = false;
  }
  if (!estDepot) {
    const r = await git(dossier, ['init', '-q', '-b', 'main']);
    if (r.code !== 0) throw new ErreurLot('git', `git init : ${r.erreur}`);
    o.log('dépôt Git créé (branche main)');
  } else o.log('dépôt Git : déjà présent');

  // 3. Premier commit, après l'installation (package-lock.json versionné).
  const head = await git(dossier, ['rev-parse', '--verify', '-q', 'HEAD']);
  if (head.code !== 0) {
    const plateforme = plateformeCourante();
    const executeur = new Executeur({
      'installation-initiale': {
        executable: 'npm',
        args: ['install', '--no-audit', '--no-fund'],
        dossier,
        delaiSecondes: 900,
        env: { NO_COLOR: '1' },
      },
    });
    const preuves = path.join(o.donnees, 'preuves', 'projets', ID_BAC_A_SABLE, 'creation');
    const r = await executeur.executer('installation-initiale', preuves);
    o.log(`npm install (${plateforme}) : ${r.statut}, ${Math.round(r.dureeMs / 1000)} s (sortie : ${r.fichierSortie})`);
    if (r.statut !== 'ok') throw new ErreurLot('git', `Installation initiale en échec :\n${r.finSortie}`);
    const c = await commiterLot(dossier, () => MESSAGE_CREATION);
    o.log(`premier commit ${c.commit.slice(0, 7)} (${c.fichiers.length} fichiers)`);
  } else o.log(`premier commit : déjà fait (HEAD ${head.sortie.toString('utf8').trim().slice(0, 7)})`);

  // 4. Dépôt GitHub privé.
  const vue = await gh(dossier, ['repo', 'view', o.depotGithub, '--json', 'visibility']);
  if (vue.code === 0) {
    o.log(`dépôt GitHub ${o.depotGithub} : déjà présent (${JSON.parse(vue.sortie).visibility})`);
  } else if (/could not resolve to a repository/i.test(vue.erreur)) {
    const r = await gh(dossier, ['repo', 'create', o.depotGithub, '--private', '--description', 'Projet bac à sable de Nestor']);
    if (r.code !== 0) throw new ErreurForge(`gh repo create : ${r.erreur}`);
    o.log(`dépôt GitHub ${o.depotGithub} créé (privé)`);
  } else throw new ErreurForge(`gh repo view : ${vue.erreur}`);

  // 5. Remote origin.
  const url = await git(dossier, ['remote', 'get-url', 'origin']);
  if (url.code !== 0) {
    const r = await git(dossier, ['remote', 'add', 'origin', `https://github.com/${o.depotGithub}.git`]);
    if (r.code !== 0) throw new ErreurLot('git', `git remote add : ${r.erreur}`);
    o.log('remote origin ajouté');
  } else {
    const slug = await depotDuRemote(dossier);
    if (slug.toLowerCase() !== o.depotGithub.toLowerCase()) throw new ErreurForge(`remote origin pointe sur ${slug}, attendu ${o.depotGithub}`);
    o.log('remote origin : déjà présent');
  }

  // 6. Push de main.
  const local = (await git(dossier, ['rev-parse', 'refs/heads/main'])).sortie.toString('utf8').trim();
  const distant = await shaBrancheDistante(dossier, 'main');
  if (distant === local) o.log(`origin/main : déjà à jour (${local.slice(0, 7)})`);
  else {
    const r = await git(dossier, ['push', '-q', '-u', 'origin', 'main']);
    if (r.code !== 0) throw new ErreurLot('git', `git push origin main : ${r.erreur}`);
    if ((await shaBrancheDistante(dossier, 'main')) !== local) throw new ErreurLot('git', 'origin/main non confirmé après le push');
    o.log(`main poussée (${local.slice(0, 7)})`);
  }
  // origin/HEAD connu : la branche principale des lots en découle.
  await git(dossier, ['remote', 'set-head', 'origin', 'main']);

  // 7. Projet suivi par Nestor.
  const config = lireConfig(o.donnees);
  const existant = config.projets.find((p) => p.id === ID_BAC_A_SABLE);
  if (!existant) {
    ecrireCleConfig(o.donnees, 'projets', [...config.projets, { id: ID_BAC_A_SABLE, dossier, forge: 'github' }]);
    o.log(`projet ${ID_BAC_A_SABLE} ajouté à config.yaml (projets)`);
  } else o.log(`projet ${ID_BAC_A_SABLE} : déjà dans config.yaml (${existant.dossier})`);
}
