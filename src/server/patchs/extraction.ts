import fs from 'node:fs';
import path from 'node:path';
import { verifierPlan } from './chemins.js';
import { commitCourant, entreeHead, gitOk, racineDepot } from './git.js';

/** Exclusions par défaut (nom du fichier, * et ? permis, sans casse). Le profil de stack (L1-05) les complétera. */
export const MOTIFS_EXCLUS_DEFAUT = ['.env*', '*.pem', '*.key', '*.p12', '*.pfx', '*.jks', '*.keystore', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'];
export const SEUIL_FICHIER_ENTIER_DEFAUT = 300;
export const TAILLE_MAX_DEFAUT = 256 * 1024;

export interface OptionsExtraction {
  /** Racine du dossier de travail Git. */
  dossier: string;
  /** Fichiers du plan, relatifs à la racine, séparés par « / ». */
  fichiers: readonly string[];
  seuilFichierEntier?: number;
  tailleMaxOctets?: number;
  motifsExclus?: readonly string[];
  /**
   * head (défaut) : fichiers lus au commit courant. travail : fichiers lus sur le disque (lot en cours,
   * patchs déjà appliqués mais pas commités) ; c'est aussi la base de appliquerReponse.
   */
  source?: 'head' | 'travail';
}

export type RaisonExclusion = 'secret' | 'binaire' | 'taille' | 'dossier' | 'sous-module';

export type FichierExtrait =
  | { chemin: string; etat: 'present'; contenu: string; lignes: number; finLigneFinale: boolean; fichierEntierPermis: boolean }
  | { chemin: string; etat: 'a-creer' }
  | { chemin: string; etat: 'exclu'; raison: RaisonExclusion; detail?: string };

export interface Extraction {
  /** Commit lu (HEAD), null pour un dépôt sans commit ; base du dossier de travail si source = travail. */
  commit: string | null;
  source: 'head' | 'travail';
  fichiers: FichierExtrait[];
  /** Texte prêt pour l'IA. */
  texte: string;
}

const regexMotif = (motif: string) =>
  new RegExp('^' + motif.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');

export const estExclu = (chemin: string, motifs: readonly string[] = MOTIFS_EXCLUS_DEFAUT): boolean =>
  motifs.some((m) => regexMotif(m).test(path.posix.basename(chemin)));

const decodeur = new TextDecoder('utf-8', { fatal: true });

/** Texte (LF) d'un contenu brut, ou null s'il est binaire (octet nul ou UTF-8 invalide). */
function lireTexte(brut: Buffer): string | null {
  try {
    if (brut.subarray(0, 8000).includes(0)) return null;
    return decodeur.decode(brut).replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

function present(chemin: string, contenu: string, seuil: number): FichierExtrait {
  const finLigneFinale = contenu === '' || contenu.endsWith('\n');
  const lignes = contenu === '' ? 0 : contenu.split('\n').length - (contenu.endsWith('\n') ? 1 : 0);
  return { chemin, etat: 'present', contenu, lignes, finLigneFinale, fichierEntierPermis: lignes <= seuil };
}

/** Fichier lu sur le disque du dossier de travail (source « travail »). */
function lireSurDisque(racine: string, chemin: string, motifs: readonly string[], tailleMax: number, seuil: number): FichierExtrait {
  const disque = path.join(racine, ...chemin.split('/'));
  if (!fs.existsSync(disque)) return { chemin, etat: 'a-creer' };
  const s = fs.lstatSync(disque);
  if (s.isDirectory()) return { chemin, etat: 'exclu', raison: fs.existsSync(path.join(disque, '.git')) ? 'sous-module' : 'dossier' };
  if (!s.isFile()) return { chemin, etat: 'exclu', raison: 'binaire' };
  if (estExclu(chemin, motifs)) return { chemin, etat: 'exclu', raison: 'secret' };
  if (s.size > tailleMax) {
    return { chemin, etat: 'exclu', raison: 'taille', detail: `${Math.ceil(s.size / 1024)} Ko, maximum ${Math.floor(tailleMax / 1024)} Ko` };
  }
  const texte = lireTexte(fs.readFileSync(disque));
  return texte === null ? { chemin, etat: 'exclu', raison: 'binaire' } : present(chemin, texte, seuil);
}

/** Contenu exact au commit courant (ou sur le disque), numéroté ; fichier absent = « à créer ». */
export async function extraire(o: OptionsExtraction): Promise<Extraction> {
  const racine = await racineDepot(o.dossier);
  verifierPlan(racine, o.fichiers);
  const seuil = o.seuilFichierEntier ?? SEUIL_FICHIER_ENTIER_DEFAUT;
  const tailleMax = o.tailleMaxOctets ?? TAILLE_MAX_DEFAUT;
  const motifs = o.motifsExclus ?? MOTIFS_EXCLUS_DEFAUT;
  const source = o.source ?? 'head';
  const commit = await commitCourant(racine);
  const fichiers: FichierExtrait[] = [];

  for (const chemin of [...new Set(o.fichiers)]) {
    if (source === 'travail') {
      fichiers.push(lireSurDisque(racine, chemin, motifs, tailleMax, seuil));
      continue;
    }
    const entree = commit ? await entreeHead(racine, chemin) : null;
    if (!entree) {
      fichiers.push({ chemin, etat: 'a-creer' });
      continue;
    }
    if (entree.type === 'tree') {
      fichiers.push({ chemin, etat: 'exclu', raison: 'dossier' });
      continue;
    }
    if (entree.type === 'commit') {
      fichiers.push({ chemin, etat: 'exclu', raison: 'sous-module' });
      continue;
    }
    if (estExclu(chemin, motifs)) {
      fichiers.push({ chemin, etat: 'exclu', raison: 'secret' });
      continue;
    }
    const taille = Number((await gitOk(racine, ['cat-file', '-s', entree.sha])).toString().trim());
    if (taille > tailleMax) {
      fichiers.push({ chemin, etat: 'exclu', raison: 'taille', detail: `${Math.ceil(taille / 1024)} Ko, maximum ${Math.floor(tailleMax / 1024)} Ko` });
      continue;
    }
    const texte = lireTexte(await gitOk(racine, ['cat-file', 'blob', entree.sha]));
    fichiers.push(texte === null ? { chemin, etat: 'exclu', raison: 'binaire' } : present(chemin, texte, seuil));
  }
  return { commit, source, fichiers, texte: texteExtraction(commit, fichiers, seuil, source) };
}

const RAISONS: Record<RaisonExclusion, string> = {
  secret: 'secret',
  binaire: 'fichier binaire',
  taille: 'trop gros',
  dossier: "c'est un dossier",
  'sous-module': 'sous-module',
};

export function texteExtraction(commit: string | null, fichiers: FichierExtrait[], seuil: number, source: 'head' | 'travail' = 'head'): string {
  const court = commit ? commit.slice(0, 7) : '(aucun commit)';
  const quoi = source === 'travail' ? `du dossier de travail (base ${court}, changements du lot compris)` : `du commit ${court}`;
  const parties = [`Extraction ${quoi}. Chaque ligne commence par son numéro et « | », à ne pas recopier.`];
  for (const f of fichiers) {
    if (f.etat === 'a-creer') {
      parties.push(`### ${f.chemin} : à créer (${source === 'travail' ? 'absent' : 'absent du commit'})`);
    } else if (f.etat === 'exclu') {
      parties.push(`### ${f.chemin} : exclu (${RAISONS[f.raison]}${f.detail ? `, ${f.detail}` : ''}), contenu non transmis`);
    } else {
      const notes = [`${f.lignes} ligne${f.lignes > 1 ? 's' : ''}`];
      notes.push(f.fichierEntierPermis ? 'FICHIER permis' : `PATCH obligatoire (plus de ${seuil} lignes)`);
      if (!f.finLigneFinale) notes.push('sans fin de ligne finale');
      const largeur = String(f.lignes).length;
      const corps = f.lignes ? f.contenu.replace(/\n$/, '').split('\n').map((l, i) => `${String(i + 1).padStart(largeur)}| ${l}`) : [];
      parties.push([`### ${f.chemin} : ${notes.join(', ')}`, ...corps].join('\n'));
    }
  }
  return parties.join('\n\n') + '\n';
}
