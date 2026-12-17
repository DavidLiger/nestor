/**
 * Travail Git d'un lot, fait par Nestor (git sans shell, comme les patchs) :
 * dossier de travail <donnees>/worktrees/<projet>/<lot> sur la branche nestor/<lot>, commit sans attribution,
 * push, demande de fusion, retour arrière (a) rien de poussé, (b) poussé et demande non fusionnée.
 * Le cas « déjà fusionné » (git revert + nouvelle demande) est reporté.
 */
import fs from 'node:fs';
import path from 'node:path';
import { git, racineDepot } from '../patchs/git.js';
import { ID } from './formats.js';
import type { DemandeFusion, Forge } from './forge.js';
import { masquerSecrets } from './secrets.js';

export type CodeErreurLot = 'lot' | 'worktree' | 'rien' | 'attribution' | 'git' | 'fusionnee' | 'derive';

export class ErreurLot extends Error {
  constructor(
    readonly code: CodeErreurLot,
    message: string,
  ) {
    super(masquerSecrets(message));
    this.name = 'ErreurLot';
  }
}

export interface ContexteLot {
  /** Copie principale du dépôt du projet. */
  depot: string;
  donnees: string;
  projet: string;
  lot: string;
}

const REMOTE = 'origin';

export const brancheLot = (lot: string) => `nestor/${lot}`;
export const dossierLot = (c: Pick<ContexteLot, 'donnees' | 'projet' | 'lot'>) => path.join(c.donnees, 'worktrees', c.projet, c.lot);

function verifierIds(c: ContexteLot): void {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(c.projet)) throw new ErreurLot('lot', `Identifiant de projet invalide : ${c.projet}`);
  if (!ID.test(c.lot)) throw new ErreurLot('lot', `Identifiant de lot invalide : ${c.lot}`);
}

async function gitLot(dossier: string, args: string[], entree?: string): Promise<string> {
  const r = await git(dossier, args, { entree });
  if (r.code !== 0) throw new ErreurLot('git', `git ${args.join(' ')} : ${r.erreur || `code ${r.code}`}`);
  return r.sortie.toString('utf8').trim();
}

/** Lignes d'attribution interdites dans un message de commit (Co-Authored-By, Claude-Session, « Generated with »…). */
export function lignesAttribution(message: string): string[] {
  const motifs = [
    /^\s*co-authored-by\s*:/i,
    /^\s*claude[\w-]*\s*:/i,
    /^\s*(?:generated|written|created)[-\s]+(?:with|by)\b/i,
    /generated\s+(?:with|by)\s+.*\b(?:claude|anthropic|ai)\b/i,
    /noreply@anthropic\.com/i,
    /^\s*🤖/u,
  ];
  return message
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => motifs.some((m) => m.test(l)));
}

/** Branche principale : celle d'origin/HEAD si connue, sinon la branche de la copie principale. */
export async function branchePrincipale(depot: string): Promise<string> {
  const distante = await git(depot, ['symbolic-ref', '--quiet', '--short', `refs/remotes/${REMOTE}/HEAD`]);
  if (distante.code === 0) return distante.sortie.toString('utf8').trim().replace(new RegExp(`^${REMOTE}/`), '');
  const locale = await git(depot, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (locale.code !== 0) throw new ErreurLot('git', `Branche principale introuvable (HEAD détaché ?) : ${depot}`);
  return locale.sortie.toString('utf8').trim();
}

async function shaBrancheLocale(depot: string, branche: string): Promise<string | null> {
  const r = await git(depot, ['rev-parse', '--verify', '-q', `refs/heads/${branche}`]);
  return r.code === 0 ? r.sortie.toString('utf8').trim() : null;
}

/** Commit de la branche sur origin, ou null si elle n'y est pas. */
export async function shaBrancheDistante(depot: string, branche: string): Promise<string | null> {
  const r = await git(depot, ['ls-remote', '--heads', REMOTE, `refs/heads/${branche}`]);
  if (r.code !== 0) throw new ErreurLot('git', `git ls-remote ${REMOTE} : ${r.erreur}`);
  const ligne = r.sortie.toString('utf8').trim();
  return ligne ? ligne.split(/\s+/)[0] : null;
}

/** Le dossier est-il le dossier de travail du lot (racine Git, sur nestor/<lot>) ? Sans comparer de chemins. */
async function estDossierDuLot(chemin: string, branche: string): Promise<boolean> {
  if (!fs.existsSync(chemin)) return false;
  try {
    await racineDepot(chemin);
  } catch {
    return false;
  }
  const r = await git(chemin, ['symbolic-ref', '--quiet', 'HEAD']);
  return r.code === 0 && r.sortie.toString('utf8').trim() === `refs/heads/${branche}`;
}

export interface LotOuvert {
  chemin: string;
  branche: string;
  base: string;
  /** false : le dossier de travail existait déjà. */
  cree: boolean;
}

/** Crée le dossier de travail du lot (hors du dépôt) sur nestor/<lot>, depuis la branche principale. Rejouable. */
export async function ouvrirLot(c: ContexteLot): Promise<LotOuvert> {
  verifierIds(c);
  const depot = await racineDepot(c.depot);
  const branche = brancheLot(c.lot);
  const chemin = dossierLot(c);
  const base = await branchePrincipale(depot);
  if (await estDossierDuLot(chemin, branche)) return { chemin, branche, base, cree: false };
  if (fs.existsSync(chemin)) throw new ErreurLot('worktree', `Dossier occupé par autre chose que le lot ${c.lot} : ${chemin}`);
  fs.mkdirSync(path.dirname(chemin), { recursive: true });
  await gitLot(depot, ['worktree', 'prune']);
  if (await shaBrancheLocale(depot, branche)) await gitLot(depot, ['worktree', 'add', chemin, branche]);
  else await gitLot(depot, ['worktree', 'add', '-b', branche, chemin, base]);
  if (!(await estDossierDuLot(chemin, branche))) throw new ErreurLot('worktree', `Dossier de travail non créé : ${chemin}`);
  return { chemin, branche, base, cree: true };
}

/** Dossier de travail du lot, qui doit exister. */
export async function dossierDuLot(c: ContexteLot): Promise<string> {
  verifierIds(c);
  const chemin = dossierLot(c);
  if (!(await estDossierDuLot(chemin, brancheLot(c.lot)))) throw new ErreurLot('worktree', `Lot ${c.lot} non ouvert (${chemin})`);
  return chemin;
}

/** Message de commit écrit par Nestor : titre du lot, fichiers du projet, nombre de preuves. */
export function messageCommit(lot: string, titre: string, fichiers: readonly string[]): string {
  const preuves = fichiers.filter((f) => f.startsWith('.nestor/preuves/'));
  const autres = fichiers.filter((f) => !f.startsWith('.nestor/preuves/'));
  const liste = autres.length > 12 ? [...autres.slice(0, 12), `… (${autres.length - 12} de plus)`] : autres;
  const lignes = [`${lot} : ${titre}`, ''];
  if (liste.length) lignes.push('Fichiers :', ...liste.map((f) => `- ${f}`));
  if (preuves.length) lignes.push(`Preuves : ${preuves.length} fichier(s) dans .nestor/preuves/`);
  return lignes.join('\n') + '\n';
}

export interface CommitLot {
  commit: string;
  fichiers: string[];
  message: string;
}

/** Fichiers changés du dossier de travail (git status, chemins tels que Git les donne). */
export async function fichiersChanges(dossier: string): Promise<string[]> {
  const r = await git(dossier, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (r.code !== 0) throw new ErreurLot('git', `git status : ${r.erreur}`);
  const parties = r.sortie.toString('utf8').split('\0');
  const fichiers: string[] = [];
  for (let i = 0; i < parties.length; i++) {
    if (!parties[i]) continue;
    const etat = parties[i].slice(0, 2);
    fichiers.push(parties[i].slice(3));
    if (/[RC]/.test(etat)) i++; // renommage : l'ancien chemin suit
  }
  return fichiers.sort();
}

export interface OptionsCommit {
  /**
   * Fichiers que le commit peut prendre (machine de lot : fichiers du plan touchés par les patchs, preuves).
   * Un autre fichier changé dans le dossier de travail : dérive, rien n'est commité. Absent : tout (git add -A).
   */
  permis?: (chemin: string) => boolean;
}

/**
 * Commit du dossier de travail du lot, message fabriqué par messageCommit.
 * Le message est contrôlé avant, puis le commit réel après (un hook peut ajouter des lignes) :
 * attribution trouvée → commit défait (reset --soft) et erreur.
 */
export async function commiterLot(dossier: string, faireMessage: (fichiers: string[]) => string, o: OptionsCommit = {}): Promise<CommitLot> {
  const fichiers = await fichiersChanges(dossier);
  if (!fichiers.length) throw new ErreurLot('rien', 'Rien à commiter');
  const hors = o.permis ? fichiers.filter((f) => !o.permis!(f)) : [];
  if (hors.length) throw new ErreurLot('derive', `Dérive : fichiers changés hors du lot, rien n'est commité : ${hors.join(', ')}`);
  const message = faireMessage(fichiers);
  const avant = lignesAttribution(message);
  if (avant.length) throw new ErreurLot('attribution', `Message refusé, lignes d'attribution : ${avant.join(' | ')}`);
  if (o.permis) await gitLot(dossier, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], fichiers.join('\0'));
  else await gitLot(dossier, ['add', '-A']);
  await gitLot(dossier, ['commit', '-q', '-F', '-'], message);
  const commit = await gitLot(dossier, ['rev-parse', 'HEAD']);
  const reel = await gitLot(dossier, ['log', '-1', '--format=%B', commit]);
  const apres = lignesAttribution(reel);
  if (apres.length) {
    await gitLot(dossier, ['reset', '-q', '--soft', 'HEAD~1']);
    throw new ErreurLot('attribution', `Commit ${commit.slice(0, 7)} défait, lignes d'attribution ajoutées : ${apres.join(' | ')}`);
  }
  return { commit, fichiers, message: reel };
}

/** Pousse nestor/<lot> sur origin et vérifie que la branche distante pointe sur le commit local. */
export async function pousserLot(c: ContexteLot): Promise<string> {
  const dossier = await dossierDuLot(c);
  const branche = brancheLot(c.lot);
  const local = await gitLot(dossier, ['rev-parse', 'HEAD']);
  await gitLot(dossier, ['push', '-q', '-u', REMOTE, `${branche}:refs/heads/${branche}`]);
  const distant = await shaBrancheDistante(dossier, branche);
  if (distant !== local) throw new ErreurLot('git', `Push non confirmé : origin/${branche} = ${distant ?? 'absente'}, local = ${local}`);
  return local;
}

export interface EtatLot {
  dossier: string | null;
  brancheLocale: string | null;
  brancheDistante: string | null;
  demande: DemandeFusion | null;
}

export async function etatLot(c: ContexteLot, forge: Forge | null): Promise<EtatLot> {
  verifierIds(c);
  const depot = await racineDepot(c.depot);
  const branche = brancheLot(c.lot);
  const chemin = dossierLot(c);
  return {
    dossier: (await estDossierDuLot(chemin, branche)) ? chemin : fs.existsSync(chemin) ? `${chemin} (pas le dossier du lot)` : null,
    brancheLocale: await shaBrancheLocale(depot, branche),
    brancheDistante: await shaBrancheDistante(depot, branche),
    demande: forge ? await forge.demandeDeBranche(depot, branche) : null,
  };
}

/**
 * Retour arrière d'un lot non fusionné :
 * (b) demande ouverte → fermée ; branche distante → supprimée ; puis
 * (a) dossier de travail retiré, branche locale supprimée.
 * Rend les étapes faites ; contrôle final : plus rien du lot, ni local ni distant.
 */
export async function annulerLot(c: ContexteLot, forge: Forge | null): Promise<string[]> {
  verifierIds(c);
  const depot = await racineDepot(c.depot);
  const branche = brancheLot(c.lot);
  const chemin = dossierLot(c);
  const etapes: string[] = [];

  const demande = forge ? await forge.demandeDeBranche(depot, branche) : null;
  if (demande?.etat === 'fusionnee') {
    throw new ErreurLot('fusionnee', `Demande #${demande.numero} déjà fusionnée : retour arrière par git revert, reporté (non fait)`);
  }
  if (demande?.etat === 'ouverte') {
    await forge!.fermerDemande(depot, demande.numero);
    const apres = await forge!.demandeDeBranche(depot, branche);
    if (apres?.etat !== 'fermee') throw new ErreurLot('git', `Demande #${demande.numero} non fermée (état : ${apres?.etat ?? 'introuvable'})`);
    etapes.push(`demande #${demande.numero} fermée (${demande.url})`);
  }
  if (await shaBrancheDistante(depot, branche)) {
    await gitLot(depot, ['push', '-q', REMOTE, '--delete', branche]);
    if (await shaBrancheDistante(depot, branche)) throw new ErreurLot('git', `Branche distante ${branche} toujours présente`);
    etapes.push(`branche distante ${REMOTE}/${branche} supprimée`);
  }

  if (fs.existsSync(chemin)) {
    if (!(await estDossierDuLot(chemin, branche))) throw new ErreurLot('worktree', `Dossier occupé par autre chose que le lot ${c.lot} : ${chemin}`);
    const r = await git(depot, ['worktree', 'remove', '--force', chemin]);
    // Windows : chemins longs (node_modules) ou dossier encore tenu quelques instants.
    if (r.code !== 0 || fs.existsSync(chemin)) fs.rmSync(chemin, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    if (fs.existsSync(chemin)) throw new ErreurLot('worktree', `Dossier de travail non retiré : ${chemin}`);
    etapes.push(`dossier de travail retiré (${chemin})`);
  }
  await gitLot(depot, ['worktree', 'prune']);
  if (await shaBrancheLocale(depot, branche)) {
    await gitLot(depot, ['branch', '-q', '-D', branche]);
    etapes.push(`branche locale ${branche} supprimée`);
  }
  if (await shaBrancheLocale(depot, branche)) throw new ErreurLot('git', `Branche locale ${branche} toujours présente`);
  if (!etapes.length) etapes.push('rien à annuler');
  return etapes;
}
