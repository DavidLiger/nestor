import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resoudreExecutable } from '../ia/executable.js';

export type CodeErreurPatch = 'depot' | 'plan' | 'git' | 'nom';

/** Erreur d'appel (dépôt invalide, plan invalide, git en panne) : jamais une réponse de l'IA refusée. */
export class ErreurPatch extends Error {
  constructor(
    readonly code: CodeErreurPatch,
    message: string,
  ) {
    super(message);
    this.name = 'ErreurPatch';
  }
}

export interface ResultatGit {
  code: number;
  sortie: Buffer;
  /** stderr de git, tel quel (sans les blancs de fin). */
  erreur: string;
}

// Variables qui feraient travailler git sur un autre dépôt ou un autre index.
const VARIABLES_RETIREES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_PREFIX',
  'GIT_NAMESPACE',
  'GIT_EXTERNAL_DIFF',
];

let executableGit: string | undefined;

/**
 * Lance git sans shell. Messages en anglais (LC_ALL=C) pour des erreurs stables ;
 * les conversions de fins de ligne restent celles du dépôt (core.autocrlf, .gitattributes).
 */
export function git(dossier: string, args: string[], options: { entree?: string | Buffer; env?: Record<string, string> } = {}): Promise<ResultatGit> {
  executableGit ??= resoudreExecutable('git') ?? 'git';
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const v of VARIABLES_RETIREES) delete env[v];
  Object.assign(env, { LC_ALL: 'C', LANGUAGE: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, options.env);
  const tous = ['-c', 'core.quotepath=false', '-c', 'core.safecrlf=false', '-c', 'color.ui=false', ...args];
  return new Promise((resoudre, rejeter) => {
    const enfant = spawn(executableGit!, tous, { cwd: dossier, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const sortie: Buffer[] = [];
    const erreur: Buffer[] = [];
    enfant.stdout.on('data', (d: Buffer) => sortie.push(d));
    enfant.stderr.on('data', (d: Buffer) => erreur.push(d));
    enfant.on('error', (e) => rejeter(new ErreurPatch('git', `git introuvable ou impossible à lancer : ${e.message}`)));
    enfant.on('close', (code) =>
      resoudre({ code: code ?? -1, sortie: Buffer.concat(sortie), erreur: Buffer.concat(erreur).toString('utf8').trimEnd() }),
    );
    enfant.stdin.on('error', () => {}); // git peut fermer stdin avant la fin de l'écriture
    enfant.stdin.end(options.entree ?? '');
  });
}

/** Comme git(), mais une sortie en erreur lève ErreurPatch('git'). */
export async function gitOk(dossier: string, args: string[], options: { entree?: string | Buffer; env?: Record<string, string> } = {}): Promise<Buffer> {
  const r = await git(dossier, args, options);
  if (r.code !== 0) throw new ErreurPatch('git', `git ${args.join(' ')} : ${r.erreur || `code ${r.code}`}`);
  return r.sortie;
}

/** Vérifie que le dossier est la racine d'un dossier de travail Git ; rend son chemin absolu. */
export async function racineDepot(dossier: string): Promise<string> {
  const absolu = path.resolve(dossier);
  if (!fs.existsSync(absolu)) throw new ErreurPatch('depot', `Dossier de travail absent : ${absolu}`);
  // Git répond lui-même : aucune comparaison de chemins (noms courts Windows du type DAVIDA~1, casse, liens).
  const r = await git(absolu, ['rev-parse', '--is-inside-work-tree', '--show-prefix']);
  if (r.code !== 0) throw new ErreurPatch('depot', `Pas un dépôt Git : ${absolu} (${r.erreur})`);
  const [dansCopie, prefixe = ''] = r.sortie.toString('utf8').split('\n');
  if (dansCopie.trim() !== 'true') throw new ErreurPatch('depot', `Pas un dossier de travail Git : ${absolu}`);
  if (prefixe.trim() !== '') throw new ErreurPatch('depot', `Le dossier doit être la racine du dépôt : ${absolu}`);
  return absolu;
}

/** Commit courant (HEAD), ou null pour un dépôt sans commit. */
export async function commitCourant(dossier: string): Promise<string | null> {
  const r = await git(dossier, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  return r.code === 0 ? r.sortie.toString('utf8').trim() : null;
}

export interface EntreeArbre {
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
}

/** Entrée du chemin dans HEAD, ou null s'il n'y est pas. */
export async function entreeHead(dossier: string, chemin: string): Promise<EntreeArbre | null> {
  const r = await git(dossier, ['ls-tree', '-z', 'HEAD', '--', chemin]);
  if (r.code !== 0) return null;
  for (const ligne of r.sortie.toString('utf8').split('\0')) {
    const m = /^(\d+) (blob|tree|commit) ([0-9a-f]+)\t(.*)$/s.exec(ligne);
    if (m && m[4] === chemin) return { mode: m[1], type: m[2] as EntreeArbre['type'], sha: m[3] };
  }
  return null;
}

export type FinsDeLigne = 'lf' | 'crlf';

/** CRLF si la majorité des lignes finit par \r\n. */
export function finsDeLigne(contenu: Buffer | string): FinsDeLigne {
  const t = typeof contenu === 'string' ? contenu : contenu.toString('latin1');
  const crlf = t.split('\r\n').length - 1;
  const lf = t.split('\n').length - 1 - crlf;
  return crlf > lf ? 'crlf' : 'lf';
}

/**
 * Forme « dépôt » du fichier du dossier de travail (après les conversions de Git : autocrlf,
 * .gitattributes), écrite comme objet. C'est la forme qu'attend git apply.
 */
export async function blobDuDisque(dossier: string, chemin: string): Promise<string> {
  return (await gitOk(dossier, ['hash-object', '-w', `--path=${chemin}`, '--', path.join(dossier, chemin)])).toString('utf8').trim();
}

/** Écrit un contenu comme objet, avec les conversions que Git appliquerait à ce chemin. */
export async function blobDuContenu(dossier: string, chemin: string, contenu: string): Promise<string> {
  return (await gitOk(dossier, ['hash-object', '-w', `--path=${chemin}`, '--stdin'], { entree: contenu })).toString('utf8').trim();
}

export async function lireBlob(dossier: string, sha: string): Promise<Buffer> {
  return gitOk(dossier, ['cat-file', 'blob', sha]);
}
