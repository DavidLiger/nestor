/**
 * Forges (demandes de fusion). GitHub par gh, lancé sans shell ; glab viendra plus tard derrière la même interface.
 * Aucun jeton n'est passé en argument : gh utilise sa propre connexion (gh auth).
 */
import { spawn } from 'node:child_process';
import { resoudreExecutable } from '../ia/executable.js';
import { git } from '../patchs/git.js';
import { masquerSecrets } from './secrets.js';

export type EtatDemande = 'ouverte' | 'fermee' | 'fusionnee';

export interface DemandeFusion {
  numero: number;
  url: string;
  etat: EtatDemande;
}

export interface OptionsDemande {
  /** Dépôt local (copie principale ou dossier de travail du lot). */
  depot: string;
  branche: string;
  base: string;
  titre: string;
  corps: string;
}

export interface Forge {
  readonly nom: string;
  creerDemande(o: OptionsDemande): Promise<DemandeFusion>;
  /** Demande la plus récente pour cette branche (ouverte, fermée ou fusionnée), ou null. */
  demandeDeBranche(depot: string, branche: string): Promise<DemandeFusion | null>;
  fermerDemande(depot: string, numero: number): Promise<void>;
}

export class ErreurForge extends Error {
  constructor(message: string) {
    super(masquerSecrets(message));
    this.name = 'ErreurForge';
  }
}

export interface ResultatOutil {
  code: number;
  sortie: string;
  erreur: string;
}

let executableGh: string | undefined;

/** Lance gh sans shell, sans invite ni couleur. */
export function gh(dossier: string, args: string[], entree = ''): Promise<ResultatOutil> {
  executableGh ??= resoudreExecutable('gh');
  if (!executableGh) return Promise.reject(new ErreurForge('gh (GitHub CLI) introuvable dans le PATH'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_SPINNER_DISABLED: '1',
    NO_COLOR: '1',
    CLICOLOR: '0',
  };
  return new Promise((resoudre, rejeter) => {
    const enfant = spawn(executableGh!, args, { cwd: dossier, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const sortie: Buffer[] = [];
    const erreur: Buffer[] = [];
    enfant.stdout.on('data', (d: Buffer) => sortie.push(d));
    enfant.stderr.on('data', (d: Buffer) => erreur.push(d));
    enfant.on('error', (e) => rejeter(new ErreurForge(`gh impossible à lancer : ${e.message}`)));
    enfant.on('close', (code) =>
      resoudre({
        code: code ?? -1,
        sortie: Buffer.concat(sortie).toString('utf8').trim(),
        erreur: masquerSecrets(Buffer.concat(erreur).toString('utf8').trim()),
      }),
    );
    enfant.stdin.on('error', () => {});
    enfant.stdin.end(entree);
  });
}

async function ghOk(dossier: string, args: string[], entree = ''): Promise<string> {
  const r = await gh(dossier, args, entree);
  if (r.code !== 0) throw new ErreurForge(`gh ${args.slice(0, 2).join(' ')} : ${r.erreur || `code ${r.code}`}`);
  return r.sortie;
}

/** « propriétaire/nom » d'après une adresse GitHub (https ou ssh), ou null. */
export function depotGithub(url: string): string | null {
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Dépôt GitHub du remote origin du dépôt local. */
export async function depotDuRemote(depot: string): Promise<string> {
  const r = await git(depot, ['remote', 'get-url', 'origin']);
  if (r.code !== 0) throw new ErreurForge(`remote origin absent : ${r.erreur}`);
  const slug = depotGithub(r.sortie.toString('utf8'));
  if (!slug) throw new ErreurForge(`remote origin hors de GitHub : ${masquerSecrets(r.sortie.toString('utf8').trim())}`);
  return slug;
}

const ETATS: Record<string, EtatDemande> = { OPEN: 'ouverte', CLOSED: 'fermee', MERGED: 'fusionnee' };

export class ForgeGitHub implements Forge {
  readonly nom = 'github';

  async demandeDeBranche(depot: string, branche: string): Promise<DemandeFusion | null> {
    const slug = await depotDuRemote(depot);
    const brut = await ghOk(depot, ['pr', 'list', '--repo', slug, '--head', branche, '--state', 'all', '--json', 'number,url,state', '--limit', '20']);
    const liste = JSON.parse(brut || '[]') as { number: number; url: string; state: string }[];
    if (!liste.length) return null;
    const d = liste.reduce((a, b) => (b.number > a.number ? b : a));
    const etat = ETATS[d.state];
    if (!etat) throw new ErreurForge(`état de demande inconnu : ${d.state}`);
    return { numero: d.number, url: d.url, etat };
  }

  async creerDemande(o: OptionsDemande): Promise<DemandeFusion> {
    const slug = await depotDuRemote(o.depot);
    await ghOk(o.depot, ['pr', 'create', '--repo', slug, '--head', o.branche, '--base', o.base, '--title', o.titre, '--body-file', '-'], o.corps);
    const d = await this.demandeDeBranche(o.depot, o.branche);
    if (!d || d.etat !== 'ouverte') throw new ErreurForge(`demande créée mais introuvable pour ${o.branche}`);
    return d;
  }

  async fermerDemande(depot: string, numero: number): Promise<void> {
    const slug = await depotDuRemote(depot);
    await ghOk(depot, ['pr', 'close', String(numero), '--repo', slug]);
  }
}

export function creerForge(nom: 'github'): Forge {
  if (nom === 'github') return new ForgeGitHub();
  throw new ErreurForge(`forge inconnue : ${nom as string}`);
}
