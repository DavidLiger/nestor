/** Client de l'API de l'Accueil : relu à chaque changement du flux (useDonnees().tic). */
import { ErreurNonConnecte } from './donnees';

export interface AttenteAccueil {
  tacheId: number;
  projet: string | null;
  nomProjet: string | null;
  lot: string | null;
  titre: string | null;
  etape: string;
  depuis: number;
  nbTests: number | null;
}

export interface ProjetAccueil {
  id: string;
  nom: string;
  phases: { nom: string; etat: 'faite' | 'courante' | 'a-venir' }[];
  total: number;
  valides: number;
  aVenir: number;
  pourcent: number | null;
  phasePlan: { id: string; valides: number; total: number } | null;
  lotActif: {
    id: string;
    titre: string;
    etat: string;
    tache: { etat: string; etape: string; n?: number; total?: number } | null;
    mene: boolean;
  } | null;
}

export interface TravailAccueil {
  tacheId: number;
  projet: string | null;
  nomProjet: string | null;
  lot: string | null;
  titre: string | null;
  etape: string;
  n?: number;
  total?: number;
}

/** Demande qui attend la carte graphique. */
export interface AttenteGpuAccueil {
  id: number;
  libelle: string;
  motif: 'verrou' | 'memoire';
  raison: string;
  depuis: number;
}

export interface EvenementAccueil {
  id: number;
  le: number;
  texte: string;
  ton: 'ok' | 'ko' | 'toi' | 'info';
  nomProjet: string;
  lot: string;
}

/** Dernier contrôle de supervision d'un projet. */
export interface CoherenceAccueil {
  projet: string;
  nomProjet: string;
  lot: string;
  le: number;
  ecarts: number;
  nonControle: number;
}

export interface VueAccueil {
  nom: string | null;
  gpu: AttenteGpuAccueil[];
  coherence: CoherenceAccueil[];
  projets: ProjetAccueil[];
  attentes: AttenteAccueil[];
  travail: TravailAccueil | null;
  suite: TravailAccueil[];
  evenements: EvenementAccueil[];
}

export async function lireAccueil(): Promise<VueAccueil> {
  const r = await fetch('/api/accueil', { headers: { accept: 'application/json' } });
  if (r.status === 401) throw new ErreurNonConnecte();
  if (!r.ok) throw new Error(`Lecture de l'accueil impossible (${r.status}).`);
  return (await r.json()) as VueAccueil;
}
