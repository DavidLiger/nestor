import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { schemaConfig } from '../../src/server/config.js';
import { appliquerReponse, type OptionsApplication, type ResultatApplication } from '../../src/server/patchs/application.js';
import { extraire } from '../../src/server/patchs/extraction.js';
import { MARQUEUR } from '../../src/server/patchs/format.js';

// Marqueurs construits : aucune ligne de ce fichier n'est elle-même un marqueur.
const M = (mot: string) => `${MARQUEUR}${mot}>>>`;
const FIN = M('FIN');

const temporaires: string[] = [];
const temp = (prefixe: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefixe));
  temporaires.push(d);
  return d;
};
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const g = (d: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@nestor', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], {
    cwd: d,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/** Dépôt temporaire avec un commit. core.autocrlf=false sauf demande (la config globale de Windows ne compte pas). */
function depot(fichiers: Record<string, string | Buffer>, config: Record<string, string> = {}): string {
  const d = temp('nestor-depot-');
  g(d, 'init', '-q');
  for (const [cle, valeur] of Object.entries({ 'core.autocrlf': 'false', ...config })) g(d, 'config', cle, valeur);
  for (const [chemin, contenu] of Object.entries(fichiers)) {
    fs.mkdirSync(path.dirname(path.join(d, chemin)), { recursive: true });
    fs.writeFileSync(path.join(d, chemin), contenu);
  }
  g(d, 'add', '-A');
  g(d, 'commit', '-q', '-m', 'base');
  return d;
}

const lire = (d: string, chemin: string) => fs.readFileSync(path.join(d, chemin), 'utf8');
const preuves = temp('nestor-preuves-');
let essai = 0;
const appliquer = (dossier: string, plan: string[], reponse: string, extra: Partial<OptionsApplication> = {}) =>
  appliquerReponse({ dossier, plan, reponse, dossierPreuves: preuves, nom: `essai-${++essai}`, ...extra });
const statut = <S extends ResultatApplication['statut']>(r: ResultatApplication, s: S) => {
  expect(r.statut).toBe(s);
  return r as Extract<ResultatApplication, { statut: S }>;
};

const A = 'un\ndeux\ntrois\n';
const patchA = (entete = '@@ -1,3 +1,3 @@', moins = 'deux') =>
  [M('PATCH'), '--- a/src/a.ts', '+++ b/src/a.ts', entete, ' un', `-${moins}`, '+DEUX', ' trois', FIN].join('\n');

describe('extraction et patchs', { timeout: 30_000 }, () => {
  it('config : seuil 300 lignes et 256 Ko par défaut', () => {
    expect(schemaConfig.parse({}).patchs).toEqual({ seuilFichierEntier: 300, tailleMaxExtractionKo: 256 });
  });

  it('extraction : contenu numéroté au commit, à créer, exclusions (secret, binaire, taille)', async () => {
    const d = depot({ 'src/a.ts': A, '.env.local': 'MOT=SECRET\n', 'logo.png': Buffer.from([0x89, 0x50, 0, 1, 2]), 'gros.txt': 'x'.repeat(2000) });
    fs.writeFileSync(path.join(d, 'src/a.ts'), 'modifié non commité\n');
    const ex = await extraire({ dossier: d, fichiers: ['src/a.ts', 'src/neuf.ts', '.env.local', 'logo.png', 'gros.txt'], tailleMaxOctets: 1024 });
    expect(ex.fichiers.map((f) => (f.etat === 'exclu' ? f.raison : f.etat))).toEqual(['present', 'a-creer', 'secret', 'binaire', 'taille']);
    expect(ex.texte).toContain('### src/a.ts : 3 lignes, FICHIER permis\n1| un\n2| deux\n3| trois');
    expect(ex.texte).toContain('### src/neuf.ts : à créer');
    expect(ex.texte).not.toContain('SECRET');
    expect(ex.texte).not.toContain('modifié');
  });

  it('patch valide : appliqué, fichier LF resté LF, patch enregistré', async () => {
    const d = depot({ 'src/a.ts': A });
    const r = statut(await appliquer(d, ['src/a.ts'], patchA()), 'applique');
    expect(lire(d, 'src/a.ts')).toBe('un\nDEUX\ntrois\n');
    expect(r).toMatchObject({ fichiers: ['src/a.ts'], comptesCorriges: false });
    expect(fs.readFileSync(r.patch, 'utf8')).toContain('+DEUX');
  });

  it('contexte faux : erreur exacte de Git et texte de correction avec l\'extraction à jour', async () => {
    const d = depot({ 'src/a.ts': A });
    const r = statut(await appliquer(d, ['src/a.ts'], patchA(undefined, 'deuxx')), 'refus-git');
    expect(r.erreurGit).toContain('error: patch failed: src/a.ts:1');
    expect(r.erreurGit).toContain('error: src/a.ts: patch does not apply');
    expect(r.correction).toContain(r.erreurGit);
    expect(r.correction).toContain('2| deux');
    expect(lire(d, 'src/a.ts')).toBe(A);
    expect(fs.existsSync(r.patch)).toBe(true);
  });

  it('compteurs faux seuls : recalculés par Nestor, appliqué, patch enregistré avec les vrais compteurs', async () => {
    const d = depot({ 'src/a.ts': A });
    const r = statut(await appliquer(d, ['src/a.ts'], patchA('@@ -1,5 +1,5 @@')), 'applique');
    expect(r.comptesCorriges).toBe(true);
    expect(lire(d, 'src/a.ts')).toBe('un\nDEUX\ntrois\n');
    expect(fs.readFileSync(r.patch, 'utf8')).toContain('@@ -1,3 +1,3 @@');
  });

  it('compteurs faux et contexte faux : refus, erreur de Git sans --recount', async () => {
    const d = depot({ 'src/a.ts': A });
    const r = statut(await appliquer(d, ['src/a.ts'], patchA('@@ -1,5 +1,5 @@', 'deuxx')), 'refus-git');
    expect(r.erreurGit).toContain('git apply --whitespace=nowarn --check :\nerror: patch failed');
    expect(r.erreurGit).not.toContain('--recount');
    expect(r.correction).toContain('recalculés par Nestor');
  });

  it('L1-07e : patch de plusieurs fichiers aux compteurs faux, dont un fichier déjà modifié dans le lot : appliqué', async () => {
    // Cas des refus de L1-07a (0039-code) : git apply --recount lisait « --- a/src/b.ts » comme une ligne retirée du bloc précédent.
    const d = depot({ 'src/a.ts': A, 'src/b.ts': 'alpha\nbeta\ngamma\n' });
    statut(await appliquer(d, ['src/a.ts', 'src/b.ts'], patchA()), 'applique'); // tâche 1 : src/a.ts modifié, non commité
    const reponse = [
      M('PATCH'),
      '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,3 +1,6 @@', ' un', ' DEUX', '+deux bis', ' trois',
      '--- a/src/b.ts', '+++ b/src/b.ts', '@@ -1,3 +1,5 @@', ' alpha', '-beta', '+BETA', ' gamma',
      FIN,
    ].join('\n');
    const r = statut(await appliquer(d, ['src/a.ts', 'src/b.ts'], reponse), 'applique');
    expect(r.comptesCorriges).toBe(true);
    expect(lire(d, 'src/a.ts')).toBe('un\nDEUX\ndeux bis\ntrois\n');
    expect(lire(d, 'src/b.ts')).toBe('alpha\nBETA\ngamma\n');
    expect(fs.readFileSync(r.patch, 'utf8')).toContain('@@ -1,3 +1,4 @@');
    // Le patch enregistré se réapplique tel quel (sans --recount) sur l'état d'avant.
    g(d, 'checkout', '--', 'src/b.ts');
    fs.writeFileSync(path.join(d, 'src/a.ts'), 'un\nDEUX\ntrois\n');
    g(d, 'apply', '--check', r.patch);
  });

  it('fichier créé', async () => {
    const d = depot({ 'src/a.ts': A });
    const r = statut(await appliquer(d, ['src/neuf.ts'], [M('FICHIER src/neuf.ts'), 'export const x = 1;', '', 'fin', FIN].join('\n')), 'applique');
    expect(lire(d, 'src/neuf.ts')).toBe('export const x = 1;\n\nfin\n');
    expect(fs.readFileSync(r.patch, 'utf8')).toContain('new file mode 100644');
  });

  it('fichier supprimé', async () => {
    const d = depot({ 'src/a.ts': A, 'src/b.ts': 'b\n' });
    const r = statut(await appliquer(d, ['src/b.ts'], M('SUPPRIMER src/b.ts')), 'applique');
    expect(fs.existsSync(path.join(d, 'src/b.ts'))).toBe(false);
    expect(fs.readFileSync(r.patch, 'utf8')).toContain('deleted file mode 100644');
  });

  it('fichier entier sous le seuil : patch fabriqué par Git ; au-dessus du seuil : refusé', async () => {
    const d = depot({ 'src/a.ts': A });
    const reponse = [M('FICHIER src/a.ts'), 'un', '2', 'trois', FIN].join('\n');
    const refus = statut(await appliquer(d, ['src/a.ts'], reponse, { seuilFichierEntier: 2 }), 'format');
    expect(refus.message).toContain('3 lignes, plus que le seuil de 2');
    expect(lire(d, 'src/a.ts')).toBe(A);
    const r = statut(await appliquer(d, ['src/a.ts'], reponse), 'applique');
    expect(lire(d, 'src/a.ts')).toBe('un\n2\ntrois\n');
    expect(fs.readFileSync(r.patch, 'utf8')).toMatch(/^diff --git a\/src\/a.ts b\/src\/a.ts\n[^]*-deux\n\+2\n/);
  });

  it('fichier hors plan : refusé avec le patch enregistré, puis appliqué après accord', async () => {
    const d = depot({ 'src/a.ts': A, 'src/b.ts': 'b\n' });
    const reponse = [patchA(), M('SUPPRIMER src/b.ts')].join('\n');
    const r = statut(await appliquer(d, ['src/a.ts'], reponse), 'hors-plan');
    expect(r.chemins).toEqual(['src/b.ts']);
    expect(fs.readFileSync(r.patch, 'utf8')).toContain('deleted file mode');
    expect(lire(d, 'src/a.ts')).toBe(A);
    statut(await appliquer(d, ['src/a.ts'], reponse, { horsPlanAutorises: ['src/b.ts'] }), 'applique');
    expect(fs.existsSync(path.join(d, 'src/b.ts'))).toBe(false);
  });

  it('chemin hors dossier : refus absolu (.., absolu, .git), même accordé hors plan', async () => {
    const d = depot({ 'src/a.ts': A });
    const cas: [string, string][] = [
      [[M('FICHIER ../evade.txt'), 'x', FIN].join('\n'), '../evade.txt'],
      [[M('FICHIER /tmp/evade.txt'), 'x', FIN].join('\n'), '/tmp/evade.txt'],
      [[M('FICHIER C:/evade.txt'), 'x', FIN].join('\n'), 'C:/evade.txt'],
      [[M('PATCH'), '--- a/.git/config', '+++ b/.git/config', '@@ -1 +1 @@', '-a', '+b', FIN].join('\n'), '.git/config'],
      [[M('PATCH'), '--- a/src/../../x', '+++ b/src/../../x', '@@ -1 +1 @@', '-a', '+b', FIN].join('\n'), 'src/../../x'],
      ['BESOIN: ../secret.txt', '../secret.txt'],
    ];
    for (const [reponse, chemin] of cas) {
      const r = statut(await appliquer(d, ['src/a.ts'], reponse), 'chemin-interdit');
      expect(r.chemins.map((c) => c.chemin)).toEqual([chemin]);
    }
    await expect(verifierPlanDe(d, ['.git/hooks/pre-commit'])).rejects.toThrow('Chemin du plan refusé');
    expect(fs.existsSync(path.join(path.dirname(d), 'evade.txt'))).toBe(false);
    expect(g(d, 'status', '--porcelain')).toBe('');
  });

  it('fichiers CRLF (sans conversion de Git) : restent CRLF, en patch comme en fichier entier', async () => {
    const d = depot({ '.gitattributes': '*.cmd -text\n', 'lanceur.cmd': '@echo off\r\necho un\r\necho deux\r\n', 'notes.txt': 'a\r\nb\r\n' });
    const reponse = [
      M('PATCH'), '--- a/lanceur.cmd', '+++ b/lanceur.cmd', '@@ -1,3 +1,3 @@', ' @echo off', '-echo un', '+echo UN', ' echo deux', FIN,
      M('FICHIER notes.txt'), 'a', 'B', 'c', FIN,
    ].join('\n');
    statut(await appliquer(d, ['lanceur.cmd', 'notes.txt'], reponse), 'applique');
    expect(lire(d, 'lanceur.cmd')).toBe('@echo off\r\necho UN\r\necho deux\r\n');
    expect(lire(d, 'notes.txt')).toBe('a\r\nB\r\nc\r\n');
  });

  it('fichiers neufs : fin de ligne du profil par extension (.cmd en CRLF), LF sinon, en FICHIER comme en PATCH', async () => {
    const d = depot({ '.gitattributes': '*.cmd -text\n*.ps1 -text\n', 'a.txt': 'a\n' });
    const reponse = [
      M('FICHIER scripts/lancer.cmd'), '@echo off', 'echo un', FIN,
      M('FICHIER scripts/neuf.ts'), 'export const x = 1;', FIN,
      M('PATCH'), '--- /dev/null', '+++ b/scripts/outil.PS1', '@@ -0,0 +1,2 @@', '+Write-Host un', '+Write-Host deux', FIN,
    ].join('\n');
    const plan = ['scripts/lancer.cmd', 'scripts/neuf.ts', 'scripts/outil.PS1'];
    statut(await appliquer(d, plan, reponse, { finsDeLigneNeufs: { '.cmd': 'crlf', '.ps1': 'crlf' } }), 'applique');
    expect(lire(d, 'scripts/lancer.cmd')).toBe('@echo off\r\necho un\r\n');
    expect(lire(d, 'scripts/neuf.ts')).toBe('export const x = 1;\n');
    expect(lire(d, 'scripts/outil.PS1')).toBe('Write-Host un\r\nWrite-Host deux\r\n');
    // Sans profil : LF (comportement de L1-03).
    const d2 = depot({ 'a.txt': 'a\n' });
    statut(await appliquer(d2, ['lancer.cmd'], [M('FICHIER lancer.cmd'), '@echo off', FIN].join('\n')), 'applique');
    expect(lire(d2, 'lancer.cmd')).toBe('@echo off\n');
  });

  it('fichiers CRLF avec core.autocrlf=true (cas Windows) : restent CRLF', async () => {
    const d = depot({ 'src/a.ts': A, 'src/b.ts': 'b\n' }, { 'core.autocrlf': 'true' });
    fs.rmSync(path.join(d, 'src'), { recursive: true });
    g(d, 'checkout', '--', 'src'); // extraction par Git : CRLF sur le disque, LF dans le dépôt
    expect(lire(d, 'src/a.ts')).toBe('un\r\ndeux\r\ntrois\r\n');
    statut(await appliquer(d, ['src/a.ts', 'src/b.ts'], [patchA(), M('FICHIER src/b.ts'), 'b', 'c', FIN].join('\n')), 'applique');
    expect(lire(d, 'src/a.ts')).toBe('un\r\nDEUX\r\ntrois\r\n');
    expect(lire(d, 'src/b.ts')).toBe('b\r\nc\r\n');
  });

  it('format strict : texte hors bloc, BESOIN mêlé, numéros recopiés, bloc non fermé ; BESOIN seul', async () => {
    const d = depot({ 'src/a.ts': A });
    const refus: [string, string][] = [
      [`Voici le patch :\n${patchA()}`, 'ligne 1 : texte hors bloc « Voici le patch : »'],
      [`${patchA()}\nBESOIN: src/b.ts`, 'BESOIN mélangé'],
      [[M('FICHIER src/a.ts'), '1| un', '2| deux', FIN].join('\n'), "numéros de ligne de l'extraction"],
      [[M('FICHIER src/a.ts'), 'un'].join('\n'), 'bloc non fermé'],
      [[M('PATCH'), 'src/a.ts', '@@ -1 +1 @@', '-un', '+UN', FIN].join('\n'), 'texte avant le premier fichier'],
    ];
    for (const [reponse, message] of refus) {
      const r = statut(await appliquer(d, ['src/a.ts'], reponse), 'format');
      expect(r.message).toContain(message);
      expect(r.correction).toContain('1| un');
    }
    const b = statut(await appliquer(d, ['src/a.ts'], 'BESOIN: src/b.ts\n\nBESOIN: src/c.ts\n'), 'besoin');
    expect(b.chemins).toEqual(['src/b.ts', 'src/c.ts']);
    expect(lire(d, 'src/a.ts')).toBe(A);
  });
});

const verifierPlanDe = (d: string, plan: string[]) => extraire({ dossier: d, fichiers: plan });
