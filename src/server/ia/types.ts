/**
 * Interface commune des fournisseurs d'IA (claude-cli, et tout serveur compatible OpenAI déclaré dans config.yaml).
 * L'IA n'a aucun outil : un texte entre, un texte sort. Chaque appel est court et sans mémoire.
 */

export interface DemandeIA {
  /** Texte complet envoyé : consigne + paquet de contexte. */
  consigne: string;
  /** Prompt système (court). Sinon, celui du fournisseur. */
  systeme?: string;
  /** Fournisseur de cet appel (projet.yaml). Sinon, celui de config.yaml. */
  fournisseur?: string;
  /** Modèle pour cet appel. Sinon, le modèle par défaut du fournisseur. */
  modele?: string;
  /** Délai maximal de cet appel. Sinon, celui du fournisseur. */
  delaiMs?: number;
  /** Libellé de l'appel, pour le journal (ex. « essai », « lot L1-03 »). */
  motif?: string;
}

export interface TokensIA {
  entree: number;
  cacheCreation: number;
  cacheLecture: number;
  sortie: number;
  /** entree + cacheCreation + cacheLecture */
  totalEntree: number;
}

export interface ReponseIA {
  texte: string;
  fournisseur: string;
  /** Modèle réellement utilisé (nom complet si le fournisseur le donne). */
  modele: string;
  tokens: TokensIA;
  dureeMs: number;
  dureeApiMs?: number;
  coutUsd?: number;
  /** Données brutes utiles au diagnostic (ex. détail par modèle). */
  details?: Record<string, unknown>;
}

export type CodeErreurIA =
  | 'executable' // programme introuvable ou impossible à lancer
  | 'delai' // délai maximal dépassé
  | 'sortie' // sortie illisible ou incomplète
  | 'api' // erreur rendue par le fournisseur (authentification, quota…)
  | 'config' // fournisseur non déclaré
  | 'cle' // clé absente du coffre ou refusée
  | 'contexte' // texte trop long pour le modèle
  | 'outils' // le fournisseur expose des outils : appel refusé
  | 'gpu' // carte graphique indisponible (attente maximale, mémoire vidéo)
  | 'fichiers'; // le dossier neutre a changé pendant l'appel

export class ErreurIA extends Error {
  constructor(
    readonly code: CodeErreurIA,
    message: string,
    /** Ce qui est connu malgré l'erreur (modèle, tokens, durée). */
    readonly partiel: Partial<Omit<ReponseIA, 'texte'>> = {},
  ) {
    super(message);
    this.name = 'ErreurIA';
  }
}

export interface FournisseurIA {
  readonly nom: string;
  appeler(demande: DemandeIA): Promise<ReponseIA>;
}

export const tokensVides = (): TokensIA => ({ entree: 0, cacheCreation: 0, cacheLecture: 0, sortie: 0, totalEntree: 0 });
