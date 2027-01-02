import { genererPlanMd } from '../../src/server/projets/plan-maitre.js';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { schemaConfig } from '../../src/server/config.js';
import { FICHIERS_BAC_A_SABLE } from '../../src/server/projets/bac-a-sable.js';
import { ecrireOrigineLot } from '../../src/server/lots/travail.js';
import { controlerIgnores, ErreurFormatNestor, lireFicheLot, lireModules, lirePlanMaitre, lireProjet, raisonNonLancable, trouverLot, verifierNestor } from '../../src/server/projets/formats.js';
import { chargerProfil, declarationsProfil, declencheursTouches, finsDeLigneNeufs, lireProfil, motifsExclus } from '../../src/server/projets/profils.js';

const temporaires: string[] = [];
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Problèmes signalés (liste vide si valide). */
const problemes = (f: () => unknown): string[] => {
  try {
    f();
    return [];
  } catch (e) {
    if (e instanceof ErreurFormatNestor) return e.problemes;
    throw e;
  }
};

const PROJET = FICHIERS_BAC_A_SABLE['.nestor/projet.yaml'];
const MODULES = FICHIERS_BAC_A_SABLE['.nestor/modules.yaml'];
const PLAN = FICHIERS_BAC_A_SABLE['.nestor/plan.yaml'];
const LOT = FICHIERS_BAC_A_SABLE['.nestor/lots/BAS-01.md'];

describe('formats .nestor/', { timeout: 30_000 }, () => {
  it('projet.yaml : valide ; champ inconnu, profil absent, fournisseur inconnu refusés', () => {
    expect(lireProjet(PROJET).ia.code).toEqual({ fournisseur: 'claude-cli', modele: 'sonnet' });
    expect(problemes(() => lireProjet(PROJET + 'inconnu: 1\n')).join()).toMatch(/inconnu/);
    expect(problemes(() => lireProjet(PROJET.replace('profils: [typescript]', 'profils: []'))).join()).toMatch(/profils/);
    expect(problemes(() => lireProjet(PROJET.replace('fournisseur: claude-cli, modele: sonnet', 'fournisseur: Autre !, modele: sonnet'))).join()).toMatch(/ia\.plan\.fournisseur/);
    expect(problemes(() => lireProjet('nom: [')).join()).toMatch(/YAML illisible/);
  });

  it('modules.yaml : valide ; lots, doublon, dépendance inconnue et cycle refusés', () => {
    expect(lireModules(MODULES).modules[0].id).toBe('BAS');
    expect(problemes(() => lireModules(MODULES.replace('dependances: []', 'lots: []'))).join()).toMatch(/lots/);
    expect(problemes(() => lireModules(MODULES + '  - { id: BAS, titre: x }\n')).join()).toMatch(/BAS en double/);
    expect(problemes(() => lireModules(MODULES.replace('dependances: []', 'dependances: [XYZ]'))).join()).toMatch(/dépendance inconnue : XYZ/);
    const cycle = 'modules:\n  - { id: A, titre: a, dependances: [B] }\n  - { id: B, titre: b, dependances: [A] }\n';
    expect(problemes(() => lireModules(cycle)).join()).toMatch(/cycle : A → B → A/);
  });

  it('plan.yaml : valide ; état, doublon, identifiant et commit refusés ; lot non lançable', () => {
    const plan = lirePlanMaitre(PLAN);
    expect(plan.phases[0].lots.map((l) => l.id)).toEqual(['BAS-01', 'BAS-02']);
    expect(problemes(() => lirePlanMaitre(PLAN.replace('etat: a-venir', 'etat: fini'))).join()).toMatch(/etat/);
    expect(problemes(() => lirePlanMaitre(PLAN.replace('id: BAS-02', 'id: BAS-01'))).join()).toMatch(/BAS-01 en double/);
    expect(problemes(() => lirePlanMaitre(PLAN.replace('id: BAS-01', 'id: ../x'))).join()).toMatch(/identifiant attendu/);
    expect(problemes(() => lirePlanMaitre(PLAN.replace('etat: a-venir', 'etat: a-venir, commit: abc'))).join()).toMatch(/hash de commit/);
    expect(raisonNonLancable('BAS-09', trouverLot(plan, 'BAS-09'))).toMatch(/hors du plan/);
    expect(raisonNonLancable('BAS-01', trouverLot(plan, 'BAS-01'))).toBeUndefined();
    expect(raisonNonLancable('L1-06.1', { ...trouverLot(plan, 'BAS-01')!, id: 'L1-06.1' })).toMatch(/point interdit/);
    expect(raisonNonLancable('BAS-01', { ...trouverLot(plan, 'BAS-01')!, module: undefined })).toMatch(/sans module/);
    expect(genererPlanMd(plan, 'Essai')).toContain('| [ ] | BAS-02 | Lanceur Windows |');
  });

  it("origine d'une reprise dans plan.yaml : écrite avec la fiche, concordance contrôlée", async () => {
    const reprise = (o: string) => PLAN.replace('type: reprise, etat: a-venir', `type: reprise, etat: a-venir, origine: ${o}`);
    expect(trouverLot(lirePlanMaitre(reprise('BAS-02')), 'BAS-01')?.origine).toBe('BAS-02');
    expect(problemes(() => lirePlanMaitre(reprise('BAS-09'))).join()).toMatch(/origine BAS-09 inconnue/);
    expect(problemes(() => lirePlanMaitre(PLAN.replace('type: nouveau, etat: a-venir', 'type: nouveau, etat: a-venir, origine: BAS-01'))).join()).toMatch(/origine sans objet/);

    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-origine-'));
    temporaires.push(d);
    for (const [chemin, contenu] of Object.entries(FICHIERS_BAC_A_SABLE)) {
      fs.mkdirSync(path.dirname(path.join(d, chemin)), { recursive: true });
      fs.writeFileSync(path.join(d, chemin), contenu.replace(/\n/g, '\r\n')); // copie Windows (CRLF)
    }
    ecrireOrigineLot(d, 'BAS-01', 'BAS-02');
    const r = verifierNestor(d);
    expect(r.ok && trouverLot(r.nestor.plan, 'BAS-01')?.origine).toBe('BAS-02');
    expect(r.ok && r.nestor.lots.find((f) => f.entete.id === 'BAS-01')?.entete.origine).toBe('BAS-02');
    const texte = fs.readFileSync(path.join(d, '.nestor', 'plan.yaml'), 'utf8');
    expect(texte).toContain('{ id: BAS-02, titre: Lanceur Windows, module: BAS, type: nouveau, etat: a-venir }'); // forme gardée
    expect(texte.split('\n').slice(0, -1).every((l) => l.endsWith('\r'))).toBe(true); // fins de ligne gardées

    const fiche = path.join(d, '.nestor', 'lots', 'BAS-01.md');
    fs.writeFileSync(fiche, fs.readFileSync(fiche, 'utf8').replace('origine: BAS-02', 'origine: BAS-01'));
    const r2 = verifierNestor(d);
    expect(r2.ok ? [] : r2.problemes.join()).toMatch(/origine « BAS-01 », plan\.yaml dit « BAS-02 »/);
  });

  it('fiche de lot : valide (CRLF aussi) ; en-tête, chemin et rubriques contrôlés', () => {
    const f = lireFicheLot(LOT.replace(/\n/g, '\r\n'));
    expect(f.entete).toMatchObject({ id: 'BAS-01', module: 'BAS', fichiers: ['src/salut.ts'], tests: ['tests/salut.test.ts'] });
    expect(f.rubriques.Plan).toBe('Modifier src/salut.ts.');
    expect(problemes(() => lireFicheLot(LOT.replace(/^---\n/, ''))).join()).toMatch(/commencer par une ligne/);
    expect(problemes(() => lireFicheLot(LOT.replace('fichiers: [src/salut.ts]', 'fichiers: [../hors.ts]'))).join()).toMatch(/fichiers\.0 : chemin refusé/);
    expect(problemes(() => lireFicheLot(LOT.replace('## Plan', '## Idées'))).join()).toMatch(/rubriques attendues/);
    expect(problemes(() => lireFicheLot(LOT.replace('## Tâches', '## Checklist fonctionnelle'))).join()).toMatch(/rubriques attendues/);
  });

  it('dossier .nestor/ du bac à sable : valide ; CONSTITUTION absente et fiche incohérente signalées ; règles Git', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-formats-'));
    temporaires.push(d);
    for (const [chemin, contenu] of Object.entries(FICHIERS_BAC_A_SABLE)) {
      fs.mkdirSync(path.dirname(path.join(d, chemin)), { recursive: true });
      fs.writeFileSync(path.join(d, chemin), contenu);
    }
    execFileSync('git', ['init', '-q'], { cwd: d });
    const r = verifierNestor(d);
    expect(r.ok).toBe(true);
    expect(await controlerIgnores(d)).toEqual([]);

    fs.rmSync(path.join(d, '.nestor', 'CONSTITUTION.md'));
    fs.writeFileSync(path.join(d, '.nestor', 'lots', 'BAS-02.md'), FICHIERS_BAC_A_SABLE['.nestor/lots/BAS-02.md'].replace('etat: a-venir', 'etat: en-cours'));
    const r2 = verifierNestor(d);
    expect(r2.ok).toBe(false);
    expect(r2.ok ? [] : r2.problemes).toEqual([
      '.nestor/CONSTITUTION.md : absent',
      '.nestor/lots/BAS-02.md : etat « en-cours », plan.yaml dit « a-venir »',
    ]);
    fs.writeFileSync(path.join(d, '.gitignore'), 'node_modules/\n');
    expect(await controlerIgnores(d)).toHaveLength(2);
  });

  it('config.yaml : projets suivis, doublon refusé', () => {
    const c = schemaConfig.parse({ projets: [{ id: 'bac-a-sable', dossier: 'D:\\dev\\nestor\\projets\\bac-a-sable' }] });
    expect(c.projets[0].forge).toBe('github');
    expect(schemaConfig.parse({}).projets).toEqual([]);
    const p = { id: 'a', dossier: 'x' };
    expect(schemaConfig.safeParse({ projets: [p, p] }).success).toBe(false);
  });
});

describe('profil de stack TypeScript', () => {
  const profil = chargerProfil('typescript');

  it('commandes Windows converties en commandes déclarées, dans le dossier du lot', () => {
    const d = declarationsProfil(profil, 'D:\\lot', { plateforme: 'windows', fichiersCibles: ['tests/a.test.ts', 'tests/b.test.ts'] });
    expect(Object.keys(d)).toEqual(['prerequis-node', 'prerequis-npm', 'installation', 'build', 'tests', 'tests-cibles', 'lancement', 'verrou']);
    expect(d.installation).toMatchObject({ executable: 'npm', args: ['ci', '--no-audit', '--no-fund'], dossier: 'D:\\lot' });
    expect(d['tests-cibles'].args).toEqual(['--no', '--', 'vitest', 'run', 'tests/a.test.ts', 'tests/b.test.ts']);
    expect(Object.keys(declarationsProfil(profil, 'D:\\lot', { plateforme: 'windows' }))).not.toContain('tests-cibles');
    expect(problemes(() => declarationsProfil(profil, 'D:\\lot', { plateforme: 'windows', fichiersCibles: ['..\\x'] })).join()).toMatch(/refusé/);
  });

  it('exclusions ajoutées à celles de L1-03, fins de ligne des fichiers neufs', () => {
    expect(motifsExclus([profil])).toEqual(expect.arrayContaining(['.env*', 'id_rsa', '.npmrc', 'package-lock.json']));
    expect(declarationsProfil(profil, 'D:\\lot', { plateforme: 'windows' }).verrou).toMatchObject({
      executable: 'npm', args: ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], dossier: 'D:\\lot',
    });
    expect(declencheursTouches(profil, ['src/a.ts', 'package.json'])).toEqual(['package.json']);
    expect(profil.verrou?.fichiers).toEqual(['package-lock.json']);
    expect(finsDeLigneNeufs([profil])).toEqual({ '.cmd': 'crlf', '.bat': 'crlf', '.ps1': 'crlf' });
  });

  it('profil invalide : Windows obligatoire, un seul {fichiers} dans tests-cibles', () => {
    // Copie Windows (core.autocrlf=true) : CRLF, que les remplacements ci-dessous ne verraient pas.
    const texte = fs.readFileSync(path.join('profils', 'typescript.yaml'), 'utf8').replace(/\r\n/g, '\n');
    expect(problemes(() => lireProfil(texte.replace(/^ {4}windows: \{ executable: npm, args: \[run, build\].*\n/m, ''))).join()).toMatch(/commandes\.build\.windows/);
    expect(problemes(() => lireProfil(texte.replace("vitest, run, '{fichiers}'], delaiSecondes: 600", 'vitest, run], delaiSecondes: 600'))).join()).toMatch(/tests-cibles/);
  });
});
