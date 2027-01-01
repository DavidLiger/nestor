/**
 * Liens et patch d'un lot pour sa fiche (L1-07d) : branche, demande de fusion, commit et preuves sur la forge,
 * diff du commit de code (ou du dossier de travail tant qu'il n'y a pas de commit). Lecture seule.
 */
import { git, gitOk } from '../patchs/git.js';
import { masquerSecrets } from '../projets/secrets.js';
import { diffDuCommit } from './supervision.js';
import { arbreTravail } from './travail.js';

const PATCH_MAX = 200_000;

/** Adresse web du dépôt GitHub d'après l'adresse de « origin » (sinon null). */
export function adresseGitHub(origine: string): string | null {
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(origine.trim());
  return m ? `https://github.com/${m[1]}` : null;
}

const existe = async (depot: string, objet: string) => (await git(depot, ['cat-file', '-e', objet])).code === 0;

export interface LiensLot {
  branche: { nom: string; url: string | null } | null;
  demande: { numero: number; url: string; etat: string } | null;
  commit: { id: string; url: string | null } | null;
  preuves: string | null;
}

export async function liensLot(depot: string, lot: string, commit: string | null, demande: LiensLot['demande']): Promise<LiensLot> {
  const r = await git(depot, ['remote', 'get-url', 'origin']);
  const web = r.code === 0 ? adresseGitHub(r.sortie.toString('utf8')) : null;
  const nom = `nestor/${lot}`;
  const distante = await existe(depot, `refs/remotes/origin/${nom}`);
  const locale = distante || (await existe(depot, `refs/heads/${nom}`));
  const preuves = !!commit && (await existe(depot, `${commit}:.nestor/preuves/${lot}`));
  return {
    branche: locale ? { nom, url: web && distante ? `${web}/tree/${nom}` : null } : null,
    demande,
    commit: commit ? { id: commit, url: web ? `${web}/commit/${commit}` : null } : null,
    preuves: preuves && web ? `${web}/tree/${commit}/.nestor/preuves/${lot}` : null,
  };
}

export async function patchLot(depot: string, lot: string, commit: string | null, worktree: string | null): Promise<{ source: 'commit' | 'travail' | null; texte: string; coupe: boolean }> {
  let source: 'commit' | 'travail' | null = null;
  let texte = '';
  if (commit && (await existe(depot, `${commit}^{commit}`))) {
    source = 'commit';
    texte = await diffDuCommit(depot, commit);
  } else if (worktree) {
    source = 'travail';
    const arbre = await arbreTravail(worktree, lot);
    texte = (await gitOk(worktree, ['diff', '--patch', '--no-color', '--no-renames', 'HEAD', arbre, '--', '.', ':(exclude)package-lock.json', ':(exclude).nestor'])).toString('utf8');
  }
  return { source, texte: masquerSecrets(texte.slice(0, PATCH_MAX)), coupe: texte.length > PATCH_MAX };
}
