import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cheminsInterdits, verifierPlan, type CheminRefuse } from './chemins.js';
import { ecrireSections, lireDiff, versCrlf, type SectionDiff } from './diff.js';
import { extraire, SEUIL_FICHIER_ENTIER_DEFAUT, type Extraction } from './extraction.js';
import { ErreurFormat, lireReponse } from './format.js';
import {
  blobDuContenu,
  blobDuDisque,
  entreeHead,
  ErreurPatch,
  finsDeLigne,
  git,
  type FinsDeLigne,
  gitOk,
  lireBlob,
  racineDepot,
} from './git.js';

export interface OptionsApplication {
  /** Racine du dossier de travail Git. */
  dossier: string;
  /** Fichiers du plan : seuls fichiers que la réponse peut toucher. */
  plan: readonly string[];
  /** Réponse brute de l'IA. */
  reponse: string;
  /** Dossier des preuves : <nom>.reponse.txt et <nom>.patch y sont écrits. */
  dossierPreuves: string;
  /** Nom de l'essai, ex. « L1-03-essai-1 » (lettres, chiffres, . _ -). */
  nom: string;
  seuilFichierEntier?: number;
  tailleMaxOctets?: number;
  motifsExclus?: readonly string[];
  /** Fichiers hors plan acceptés par David après un refus « hors-plan ». */
  horsPlanAutorises?: readonly string[];
  /** Fin de ligne d'un fichier neuf, par extension (« .cmd » → crlf), venue du profil de stack ; LF sinon. */
  finsDeLigneNeufs?: Readonly<Record<string, FinsDeLigne>>;
  /** Extraction jointe aux textes de correction : head (défaut) ou travail (lot en cours). */
  sourceExtraction?: 'head' | 'travail';
  /** Fichiers lus en plus du plan dans l'extraction de correction (BESOIN), sans permission d'écrire. */
  lecture?: readonly string[];
}

/** Fin de ligne d'un fichier neuf d'après son extension (LF par défaut). */
export function finsDeLigneNeuf(chemin: string, table: Readonly<Record<string, FinsDeLigne>> = {}): FinsDeLigne {
  const ext = path.posix.extname(chemin).toLowerCase();
  return (Object.hasOwn(table, ext) && table[ext]) || 'lf';
}

export type ResultatApplication =
  /** Patch appliqué au dossier de travail (rien n'est indexé ni commité). */
  | { statut: 'applique'; patch: string; fichiers: string[]; recount: boolean }
  /** L'IA demande des fichiers : rien n'est appliqué. */
  | { statut: 'besoin'; chemins: string[] }
  /** Réponse hors format, ou fichier entier impossible : texte de correction pour l'IA. */
  | { statut: 'format'; message: string; correction: string; extraction: Extraction }
  /** git apply --check refuse le patch : erreur exacte de Git et texte de correction pour l'IA. */
  | { statut: 'refus-git'; erreurGit: string; patch: string; correction: string; extraction: Extraction }
  /** Fichiers hors du plan : patch enregistré, rien d'appliqué, en attente de l'accord de David. */
  | { statut: 'hors-plan'; chemins: string[]; patch: string }
  /** Chemins hors du dossier de travail (.., absolu, .git) : refus absolu, aucun patch fabriqué. */
  | { statut: 'chemin-interdit'; chemins: CheminRefuse[] };

/** Texte de correction pour l'IA : motif du refus, détail, extraction à jour. */
export function texteCorrection(motif: string, detail: string, extraction: Extraction): string {
  return [
    `Nestor a refusé ta réponse précédente : ${motif}.`,
    detail,
    `Extraction à jour :\n\n${extraction.texte.trimEnd()}`,
    "Rien n'a été appliqué. Renvoie une réponse complète au format de Nestor (tous les changements, pas seulement la correction).",
  ].join('\n\n') + '\n';
}

/** Chemins touchés d'après la sortie de git apply --numstat -z. */
export function lireNumstat(sortie: Buffer): string[] {
  const parties = sortie.toString('utf8').split('\0');
  const chemins: string[] = [];
  for (let i = 0; i < parties.length; i++) {
    const m = /^(?:-|\d+)\t(?:-|\d+)\t(.*)$/s.exec(parties[i]);
    if (!m) continue;
    if (m[1] === '') {
      chemins.push(parties[i + 1], parties[i + 2]); // renommage : ancien\0nouveau
      i += 2;
    } else chemins.push(m[1]);
  }
  return chemins.filter(Boolean);
}

interface OperationFichier {
  chemin: string;
  /** null : suppression. */
  contenu: string | null;
}

/**
 * Patch des fichiers entiers et des suppressions, fabriqué par Git : deux arbres temporaires
 * (avant = fichier du dossier de travail, après = contenu de l'IA) comparés par git diff-tree.
 * Le dossier de travail n'est pas touché.
 */
async function patchDesFichiers(
  racine: string,
  ops: OperationFichier[],
  seuil: number,
  finsNeufs: Readonly<Record<string, FinsDeLigne>>,
): Promise<string> {
  if (!ops.length) return '';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-index-'));
  try {
    const indexAvant = { GIT_INDEX_FILE: path.join(tmp, 'avant') };
    const indexApres = { GIT_INDEX_FILE: path.join(tmp, 'apres') };
    for (const op of ops) {
      const disque = path.join(racine, op.chemin);
      const head = await entreeHead(racine, op.chemin);
      const surDisque = fs.existsSync(disque) && fs.lstatSync(disque).isFile();
      const mode = head?.type === 'blob' ? head.mode : '100644';
      let shaAvant: string | null = null;
      let finsDisque: FinsDeLigne = finsDeLigneNeuf(op.chemin, finsNeufs);
      if (surDisque) {
        const brut = fs.readFileSync(disque);
        finsDisque = finsDeLigne(brut);
        shaAvant = await blobDuDisque(racine, op.chemin);
      } else if (head?.type === 'blob') {
        shaAvant = head.sha;
        finsDisque = finsDeLigne(await lireBlob(racine, head.sha));
      }
      if (op.contenu === null && !shaAvant) throw new ErreurFormat(`SUPPRIMER ${op.chemin} : fichier absent`);
      if (op.contenu !== null && shaAvant) {
        const texte = (await lireBlob(racine, shaAvant)).toString('utf8').replace(/\r\n/g, '\n');
        const lignes = texte === '' ? 0 : texte.split('\n').length - (texte.endsWith('\n') ? 1 : 0);
        if (lignes > seuil) {
          throw new ErreurFormat(`FICHIER ${op.chemin} refusé : ${lignes} lignes, plus que le seuil de ${seuil} ; envoie un PATCH`);
        }
      }
      if (shaAvant) await gitOk(racine, ['update-index', '--add', '--cacheinfo', `${mode},${shaAvant},${op.chemin}`], { env: indexAvant });
      if (op.contenu !== null) {
        // Contenu de l'IA (LF) remis dans les fins de ligne du fichier ; Git applique ensuite ses propres conversions.
        const contenu = finsDisque === 'crlf' ? op.contenu.replace(/\n/g, '\r\n') : op.contenu;
        const shaApres = await blobDuContenu(racine, op.chemin, contenu);
        await gitOk(racine, ['update-index', '--add', '--cacheinfo', `${mode},${shaApres},${op.chemin}`], { env: indexApres });
      }
    }
    const arbreAvant = (await gitOk(racine, ['write-tree'], { env: indexAvant })).toString().trim();
    const arbreApres = (await gitOk(racine, ['write-tree'], { env: indexApres })).toString().trim();
    const diff = await gitOk(racine, [
      'diff-tree', '-r', '-p', '--binary', '--full-index', '--no-renames', '--no-color',
      '--src-prefix=a/', '--dst-prefix=b/', arbreAvant, arbreApres,
    ]);
    return diff.toString('utf8');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** Fins de ligne de la forme « dépôt » du fichier (celle que lit git apply). */
async function finsDepot(racine: string, chemin: string): Promise<'lf' | 'crlf'> {
  const disque = path.join(racine, chemin);
  if (fs.existsSync(disque) && fs.lstatSync(disque).isFile()) return finsDeLigne(await lireBlob(racine, await blobDuDisque(racine, chemin)));
  const head = await entreeHead(racine, chemin);
  return head?.type === 'blob' ? finsDeLigne(await lireBlob(racine, head.sha)) : 'lf';
}

/**
 * Lit la réponse de l'IA et applique le changement au dossier de travail par git apply.
 * Ordre : réponse enregistrée → format → chemins interdits → patch fabriqué et enregistré →
 * hors plan → git apply --check puis git apply (nouvel essai --recount si seuls les compteurs sont faux).
 */
export async function appliquerReponse(o: OptionsApplication): Promise<ResultatApplication> {
  const racine = await racineDepot(o.dossier);
  const plan = verifierPlan(racine, o.plan);
  const permis = new Set([...plan, ...verifierPlan(racine, o.horsPlanAutorises ?? [])]);
  if (!/^[\w.-]+$/.test(o.nom)) throw new ErreurPatch('nom', `Nom d'essai refusé : ${o.nom}`);
  const seuil = o.seuilFichierEntier ?? SEUIL_FICHIER_ENTIER_DEFAUT;
  fs.mkdirSync(o.dossierPreuves, { recursive: true });
  fs.writeFileSync(path.join(o.dossierPreuves, `${o.nom}.reponse.txt`), o.reponse, 'utf8');
  const fichierPatch = path.join(o.dossierPreuves, `${o.nom}.patch`);

  const extractionAJour = () =>
    extraire({
      dossier: racine,
      fichiers: [...new Set([...o.plan, ...(o.horsPlanAutorises ?? []), ...(o.lecture ?? [])])],
      seuilFichierEntier: seuil,
      tailleMaxOctets: o.tailleMaxOctets,
      motifsExclus: o.motifsExclus,
      source: o.sourceExtraction,
    });
  const refusFormat = async (message: string): Promise<ResultatApplication> => {
    const extraction = await extractionAJour();
    return { statut: 'format', message, correction: texteCorrection('réponse hors format', `Erreur : ${message}`, extraction), extraction };
  };

  let texte: string;
  let touches: string[];
  let comptesFaux = false;
  try {
    const lue = lireReponse(o.reponse);
    if (lue.type === 'besoin') {
      const interdits = cheminsInterdits(racine, lue.chemins);
      return interdits.length ? { statut: 'chemin-interdit', chemins: interdits } : { statut: 'besoin', chemins: lue.chemins };
    }
    const sections: SectionDiff[] = [];
    const ops: OperationFichier[] = [];
    const unites: string[][] = [];
    for (const b of lue.blocs) {
      if (b.type === 'patch') {
        const d = lireDiff(b.texte, b.ligne + 1);
        comptesFaux ||= d.comptesFaux;
        sections.push(...d.sections);
        for (const s of d.sections) unites.push([...new Set([s.ancien, s.nouveau].filter((c): c is string => c !== null))]);
      } else {
        ops.push({ chemin: b.chemin, contenu: b.type === 'fichier' ? b.contenu : null });
        unites.push([b.chemin]);
      }
    }
    touches = [...new Set(unites.flat())].sort();
    const interdits = cheminsInterdits(racine, touches);
    if (interdits.length) return { statut: 'chemin-interdit', chemins: interdits };
    const vus = new Set<string>();
    for (const c of unites.flat()) {
      if (vus.has(c)) throw new ErreurFormat(`${c} modifié deux fois dans la réponse`);
      vus.add(c);
    }
    const finsNeufs = o.finsDeLigneNeufs ?? {};
    for (const s of sections) {
      const fins = s.ancien !== null ? await finsDepot(racine, s.ancien) : s.nouveau !== null ? finsDeLigneNeuf(s.nouveau, finsNeufs) : 'lf';
      if (fins === 'crlf') versCrlf(s);
    }
    texte = ecrireSections(sections) + (await patchDesFichiers(racine, ops, seuil, finsNeufs));
  } catch (e) {
    if (e instanceof ErreurFormat) return refusFormat(e.message);
    throw e;
  }
  if (texte.trim() === '') return refusFormat('la réponse ne change aucun fichier');
  fs.writeFileSync(fichierPatch, texte, 'utf8');

  const horsPlan = (chemins: string[]) => [...new Set(chemins)].filter((c) => !permis.has(c)).sort();
  if (horsPlan(touches).length) return { statut: 'hors-plan', chemins: horsPlan(touches), patch: fichierPatch };

  const erreurs: string[] = [];
  for (const options of comptesFaux ? [[], ['--recount']] : [[]]) {
    // Les chemins tels que Git les lit, contrôlés avant toute écriture.
    const numstat = await git(racine, ['apply', ...options, '--numstat', '-z', fichierPatch]);
    if (numstat.code === 0) {
      const chemins = lireNumstat(numstat.sortie);
      const interdits = cheminsInterdits(racine, chemins);
      if (interdits.length) return { statut: 'chemin-interdit', chemins: interdits };
      if (horsPlan(chemins).length) return { statut: 'hors-plan', chemins: horsPlan(chemins), patch: fichierPatch };
    }
    const commande = ['apply', '--whitespace=nowarn', ...options];
    const controle = await git(racine, [...commande, '--check', fichierPatch]);
    if (controle.code !== 0) {
      erreurs.push(`git ${[...commande, '--check'].join(' ')} :\n${controle.erreur}`);
      continue;
    }
    const application = await git(racine, [...commande, fichierPatch]);
    if (application.code !== 0) {
      erreurs.push(`git ${commande.join(' ')} :\n${application.erreur}`);
      continue;
    }
    return { statut: 'applique', patch: fichierPatch, fichiers: touches, recount: options.length > 0 };
  }

  const erreurGit = erreurs.join('\n\n');
  const extraction = await extractionAJour();
  const detail = `Erreur exacte de Git${comptesFaux ? ' (les compteurs de lignes des blocs @@ étaient aussi faux)' : ''} :\n\n${erreurGit}`;
  return { statut: 'refus-git', erreurGit, patch: fichierPatch, correction: texteCorrection('Git a refusé le patch', detail, extraction), extraction };
}
