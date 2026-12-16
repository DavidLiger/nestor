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
}

export type RaisonExclusion = 'secret' | 'binaire' | 'taille' | 'dossier' | 'sous-module';

export type FichierExtrait =
  | { chemin: string; etat: 'present'; contenu: string; lignes: number; finLigneFinale: boolean; fichierEntierPermis: boolean }
  | { chemin: string; etat: 'a-creer' }
  | { chemin: string; etat: 'exclu'; raison: RaisonExclusion; detail?: string };

export interface Extraction {
  /** Commit lu (HEAD), null pour un dépôt sans commit. */
  commit: string | null;
  fichiers: FichierExtrait[];
  /** Texte prêt pour l'IA. */
  texte: string;
}

const regexMotif = (motif: string) =>
  new RegExp('^' + motif.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');

export const estExclu = (chemin: string, motifs: readonly string[] = MOTIFS_EXCLUS_DEFAUT): boolean =>
  motifs.some((m) => regexMotif(m).test(path.posix.basename(chemin)));

const decodeur = new TextDecoder('utf-8', { fatal: true });

/** Contenu exact au commit courant, numéroté ; fichier absent du commit = « à créer ». */
export async function extraire(o: OptionsExtraction): Promise<Extraction> {
  const racine = await racineDepot(o.dossier);
  verifierPlan(racine, o.fichiers);
  const seuil = o.seuilFichierEntier ?? SEUIL_FICHIER_ENTIER_DEFAUT;
  const tailleMax = o.tailleMaxOctets ?? TAILLE_MAX_DEFAUT;
  const motifs = o.motifsExclus ?? MOTIFS_EXCLUS_DEFAUT;
  const commit = await commitCourant(racine);
  const fichiers: FichierExtrait[] = [];

  for (const chemin of [...new Set(o.fichiers)]) {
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
    const brut = await gitOk(racine, ['cat-file', 'blob', entree.sha]);
    let texte: string;
    try {
      if (brut.subarray(0, 8000).includes(0)) throw new Error('nul');
      texte = decodeur.decode(brut);
    } catch {
      fichiers.push({ chemin, etat: 'exclu', raison: 'binaire' });
      continue;
    }
    const contenu = texte.replace(/\r\n/g, '\n');
    const finLigneFinale = contenu === '' || contenu.endsWith('\n');
    const lignes = contenu === '' ? 0 : contenu.split('\n').length - (contenu.endsWith('\n') ? 1 : 0);
    fichiers.push({ chemin, etat: 'present', contenu, lignes, finLigneFinale, fichierEntierPermis: lignes <= seuil });
  }
  return { commit, fichiers, texte: texteExtraction(commit, fichiers, seuil) };
}

const RAISONS: Record<RaisonExclusion, string> = {
  secret: 'secret',
  binaire: 'fichier binaire',
  taille: 'trop gros',
  dossier: "c'est un dossier",
  'sous-module': 'sous-module',
};

export function texteExtraction(commit: string | null, fichiers: FichierExtrait[], seuil: number): string {
  const parties = [
    `Extraction du commit ${commit ? commit.slice(0, 7) : '(aucun commit)'}. Chaque ligne commence par son numéro et « | », à ne pas recopier.`,
  ];
  for (const f of fichiers) {
    if (f.etat === 'a-creer') {
      parties.push(`### ${f.chemin} : à créer (absent du commit)`);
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
