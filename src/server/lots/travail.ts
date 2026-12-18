/**
 * Dossier de travail d'un lot en cours (L1-06) : instantané Git (arbre) de son contenu, restauration après
 * une étape interrompue, diff du lot, carte du dépôt, écriture des fichiers .nestor/ tenus par Nestor.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finsDeLigne, git, gitOk } from '../patchs/git.js';
import { changerEtatModules, changerOrigineModules, ecrireFicheLot, ETATS_LOT, lireFicheLot, verifierNestor, ErreurFormatNestor } from '../projets/formats.js';

export type EtatLot = (typeof ETATS_LOT)[number];

/** Fichiers .nestor/ écrits par Nestor pendant le lot : hors de l'instantané, toujours permis au commit. */
export const fichiersNestorDuLot = (lot: string) => ({
  preuves: `.nestor/preuves/${lot}`,
  fiche: `.nestor/lots/${lot}.md`,
  modules: '.nestor/modules.yaml',
});

export function estFichierNestorDuLot(lot: string, chemin: string): boolean {
  const n = fichiersNestorDuLot(lot);
  return chemin.startsWith(`${n.preuves}/`) || chemin === n.fiche || chemin === n.modules;
}

async function avecIndexTemporaire<T>(f: (env: Record<string, string>, fichier: string) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-arbre-'));
  try {
    const fichier = path.join(tmp, 'index');
    return await f({ GIT_INDEX_FILE: fichier }, fichier);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/**
 * Instantané du dossier de travail (fichiers suivis et non ignorés), sans les fichiers .nestor/ du lot :
 * identifiant d'arbre Git. Index réel copié (dates gardées : rien n'est relu inutilement), jamais modifié.
 */
export async function arbreTravail(dossier: string, lot: string): Promise<string> {
  const n = fichiersNestorDuLot(lot);
  const indexReel = path.resolve(dossier, (await gitOk(dossier, ['rev-parse', '--git-path', 'index'])).toString('utf8').trim());
  return avecIndexTemporaire(async (env, fichier) => {
    if (fs.existsSync(indexReel)) fs.copyFileSync(indexReel, fichier);
    else await gitOk(dossier, ['read-tree', 'HEAD'], { env });
    await gitOk(dossier, ['add', '-A', '--', '.', ...Object.values(n).map((e) => `:(exclude)${e}`)], { env });
    return (await gitOk(dossier, ['write-tree'], { env })).toString('utf8').trim();
  });
}

/** Chemins qui diffèrent entre deux arbres. */
export async function differences(dossier: string, a: string, b: string): Promise<string[]> {
  const r = await gitOk(dossier, ['diff', '--name-only', '-z', '--no-renames', a, b]);
  return r.toString('utf8').split('\0').filter(Boolean);
}

/**
 * Remet les chemins donnés dans l'état de l'arbre (présents : réécrits avec les conversions de Git ;
 * absents de l'arbre : supprimés). Sert après une étape interrompue entre git apply et la fin du passage.
 */
export async function restaurerTravail(dossier: string, arbre: string, chemins: readonly string[]): Promise<void> {
  await avecIndexTemporaire(async (env) => {
    await gitOk(dossier, ['read-tree', arbre], { env });
    const presents: string[] = [];
    for (const c of new Set(chemins)) {
      const r = await git(dossier, ['ls-tree', '--name-only', arbre, '--', c]);
      if (r.code === 0 && r.sortie.toString('utf8').trim() === c) presents.push(c);
      else fs.rmSync(path.join(dossier, ...c.split('/')), { force: true });
    }
    if (presents.length) await gitOk(dossier, ['checkout-index', '-f', '-q', '--', ...presents], { env });
  });
}

/** Diff du lot (HEAD = base du lot → arbre), limité en caractères ; sansDiff : chemins comptés dans la stat seulement (verrou). */
export async function diffDuLot(
  dossier: string,
  arbre: string,
  maxCaracteres = 20_000,
  sansDiff: readonly string[] = [],
): Promise<{ stat: string; diff: string; coupe: boolean }> {
  const stat = (await gitOk(dossier, ['diff', '--stat=100', '--no-color', 'HEAD', arbre])).toString('utf8').trimEnd();
  const exclus = sansDiff.length ? ['--', '.', ...sansDiff.map((c) => `:(exclude)${c}`)] : [];
  const brut = (await gitOk(dossier, ['diff', '--no-color', '--no-renames', 'HEAD', arbre, ...exclus])).toString('utf8');
  const coupe = brut.length > maxCaracteres;
  return { stat, diff: coupe ? brut.slice(0, maxCaracteres) : brut, coupe };
}

/** Carte simple du dépôt au commit du lot : chemin et taille, sans les preuves. */
export async function carteDepot(dossier: string, maxEntrees = 400): Promise<string> {
  const r = await gitOk(dossier, ['ls-tree', '-r', '-l', '-z', 'HEAD']);
  const lignes: string[] = [];
  for (const e of r.toString('utf8').split('\0')) {
    const m = /^\d+ (\w+) [0-9a-f]+ +(\S+)\t(.*)$/s.exec(e);
    if (!m || m[3].startsWith('.nestor/preuves/')) continue;
    lignes.push(m[1] === 'blob' ? `${m[3]} (${m[2]} o)` : `${m[3]} (${m[1]})`);
  }
  const reste = lignes.length - maxEntrees;
  return (reste > 0 ? [...lignes.slice(0, maxEntrees), `… (${reste} fichier(s) de plus)`] : lignes).join('\n');
}

/** Écrit un texte (LF) en gardant les fins de ligne du fichier existant (CRLF sur une copie Windows autocrlf). */
export function ecrireEnGardantFins(fichier: string, texteLF: string): void {
  const crlf = fs.existsSync(fichier) && finsDeLigne(fs.readFileSync(fichier)) === 'crlf';
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  fs.writeFileSync(fichier, crlf ? texteLF.replace(/\r?\n/g, '\r\n') : texteLF, 'utf8');
}

const lireLF = (f: string) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');

/** État du lot dans modules.yaml et dans sa fiche (si elle existe) ; contrôle du dossier .nestor/ après coup. */
export function ecrireEtatLot(dossier: string, lot: string, etat: EtatLot): void {
  const n = fichiersNestorDuLot(lot);
  const modules = path.join(dossier, ...n.modules.split('/'));
  ecrireEnGardantFins(modules, changerEtatModules(lireLF(modules), lot, etat, n.modules));
  const fiche = path.join(dossier, ...n.fiche.split('/'));
  if (fs.existsSync(fiche)) {
    const f = lireFicheLot(lireLF(fiche), n.fiche);
    ecrireEnGardantFins(fiche, ecrireFicheLot({ ...f, entete: { ...f.entete, etat } }));
  }
  const r = verifierNestor(dossier);
  if (!r.ok) throw new ErreurFormatNestor(r.problemes);
}

/** Origine du lot (reprise, correctif) dans modules.yaml et dans sa fiche (si elle existe) ; contrôle après coup. */
export function ecrireOrigineLot(dossier: string, lot: string, origine: string): void {
  const n = fichiersNestorDuLot(lot);
  const modules = path.join(dossier, ...n.modules.split('/'));
  ecrireEnGardantFins(modules, changerOrigineModules(lireLF(modules), lot, origine, n.modules));
  const fiche = path.join(dossier, ...n.fiche.split('/'));
  if (fs.existsSync(fiche)) {
    const f = lireFicheLot(lireLF(fiche), n.fiche);
    ecrireEnGardantFins(fiche, ecrireFicheLot({ ...f, entete: { ...f.entete, origine } }));
  }
  const r = verifierNestor(dossier);
  if (!r.ok) throw new ErreurFormatNestor(r.problemes);
}
