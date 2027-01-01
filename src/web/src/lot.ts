/**
 * Client de l'API des lots (écran « Lot en cours ») : liste des lots menés, vue d'un lot, décisions de David, annulation.
 * Les changements reviennent par le flux SSE (useDonnees().tic).
 */
import { ErreurNonConnecte } from './donnees';

export interface LotMene {
  projet: string;
  lot: string;
  titre: string | null;
  tacheId: number;
  etat: string;
  etape: string;
  issue: string | null;
  majLe: number;
}

export type EtatEtapeFrise = 'fait' | 'courant' | 'a-toi' | 'bloque' | 'arrete' | 'a-venir';

export interface LigneChecklistPlan {
  preparation: string;
  manipulation: string;
  attendu: string;
}

export interface LigneChecklist {
  n: number;
  ok: boolean;
  commentaire: string;
}

export interface Porte {
  commande: string;
  statut: string;
  code: number | null;
  dureeMs: number;
}

export interface PassageVu {
  id: number;
  etape: string;
  type: string;
  issue: string | null;
  debut: number;
  fin: number | null;
  resume: string;
}

export interface VueLot {
  projet: { id: string; nom: string };
  lot: { id: string; titre: string; type: string | null; etat: string | null; module: string | null };
  tache: { id: number; etat: string; etape: string; issue: string | null; erreur: string | null; creeLe: number; majLe: number } | null;
  question: string | null;
  frise: { id: string; titre: string; etat: EtatEtapeFrise }[];
  demande?: string;
  origine?: string | null;
  worktree?: string | null;
  branche?: string | null;
  etatLot?: string | null;
  plan?: {
    version: number;
    objectif: string;
    criteres: string[];
    fichiers: string[];
    tests: string[];
    dependances: string[];
    taches: { titre: string; fichiers: string[] }[];
    checklist: LigneChecklistPlan[];
  } | null;
  refusPlan?: string | null;
  derniereChecklist?: { lignes: LigneChecklist[]; ok: boolean; le: string } | null;
  portes?: Partial<Record<'P0' | 'P1', Porte>>;
  correctionsPortes?: number;
  correctionsMax: number;
  horsPlan?: string[] | null;
  blocage?: { raison: string; reprise: string } | null;
  supervision?: {
    maitre: string | null;
    nonControle: string[];
    ecarts: { id: string; texte: string; lots: string[]; proposition: string | null }[];
  } | null;
  touches?: string[];
  decisions?: string[];
  livraison?: { commit: string | null; demande: { numero: number; url: string; etat: string } | null } | null;
  fiche: Record<string, string> | null;
  passages: PassageVu[];
  cout: { appels: number; erreurs: number; entree: number; cacheLecture: number; sortie: number; dureeMs: number; modeles: { modele: string; appels: number }[] } | null;
  annulable: boolean;
}

async function json<T>(r: Response): Promise<T> {
  if (r.status === 401) throw new ErreurNonConnecte();
  const corps = (await r.json().catch(() => ({}))) as T & { erreur?: string };
  if (!r.ok) throw new Error(corps.erreur ?? `Erreur ${r.status}.`);
  return corps;
}

const urlLot = (projet: string, lot: string) => `/api/projets/${encodeURIComponent(projet)}/lots/${encodeURIComponent(lot)}`;

export const lireLotsMenes = async (): Promise<LotMene[]> => (await json<{ lots: LotMene[] }>(await fetch('/api/lots-en-cours'))).lots;

export const lireVueLot = async (projet: string, lot: string): Promise<VueLot> => json<VueLot>(await fetch(urlLot(projet, lot)));

const poster = async (url: string, corps: unknown) =>
  json<{ ok: true }>(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }));

export interface Decision {
  tache: number;
  etape: string;
  oui: boolean;
  commentaire?: string;
  checklist?: LigneChecklist[];
  ecarts?: { id: string; accepte: boolean; motif: string }[];
}

export const envoyerDecision = (projet: string, lot: string, d: Decision) => poster(`${urlLot(projet, lot)}/decision`, d);

export const annulerLeLot = (projet: string, lot: string) => poster(`${urlLot(projet, lot)}/annuler`, {});

export interface FicheLot {
  contenu: string | null;
  preuve: string | null;
  rubriques: Record<string, string>;
  liens: {
    branche: { nom: string; url: string | null } | null;
    demande: { numero: number; url: string; etat: string } | null;
    commit: { id: string; url: string | null } | null;
    preuves: string | null;
  };
}

export const lireFiche = async (projet: string, lot: string): Promise<FicheLot> => json<FicheLot>(await fetch(`${urlLot(projet, lot)}/fiche`));

export const lirePatch = async (projet: string, lot: string) =>
  json<{ source: 'commit' | 'travail' | null; texte: string; coupe: boolean }>(await fetch(`${urlLot(projet, lot)}/patch`));

/** Étapes de la machine de lot, en français. */
export const NOMS_ETAPES: Record<string, string> = {
  preparer: 'Préparation',
  plan: 'Plan',
  'valider-plan': 'Ta validation du plan',
  code: 'Code (patch)',
  'hors-plan': 'Fichiers hors du plan',
  p0: 'Contrôle P0 (build)',
  p1: 'Contrôle P1 (tests)',
  checklist: 'Tes tests',
  fiche: 'Fiche',
  'valider-lot': 'Ta validation du lot',
  supervision: 'Supervision',
  trancher: 'Écarts de supervision',
  appliquer: 'Décisions sur les écarts',
  livrer: 'Commit, push et MR',
  bloque: 'Bloqué',
  reprendre: 'Reprise',
  'fin-ok': 'Fin',
  'fin-abandon': 'Abandon',
};

export const NOMS_ISSUES: Record<string, string> = {
  ok: 'OK',
  echec: 'échec',
  oui: 'oui',
  non: 'non',
  suite: 'à refaire',
  bloque: 'bloqué',
  interrompue: 'interrompue',
  annule: 'annulé',
  'hors-plan': 'hors du plan',
  reussite: 'réussite',
};

/** Pastille d'état du lot : texte et couleurs. */
export function pastilleLot(v: VueLot): { texte: string; fond: string; couleur: string } {
  const t = v.tache;
  const orange = { fond: '#FDF0E1', couleur: '#9A4A0B' };
  if (!t && (v.lot.etat === 'valide' || v.lot.etat === 'livre')) return { texte: 'validé', fond: '#E7F3EC', couleur: '#2F7D4F' };
  if (!t) return { texte: 'pas encore lancé', fond: '#F1EEE7', couleur: '#4A515E' };
  if (t.etat === 'finie') {
    if (t.issue === 'reussite') return { texte: 'validé', fond: '#E7F3EC', couleur: '#2F7D4F' };
    return { texte: /annulé/.test(t.erreur ?? '') ? 'annulé' : 'abandonné', fond: '#FDECEA', couleur: '#B42318' };
  }
  if (t.etat === 'attente') {
    const textes: Record<string, string> = {
      'valider-plan': 'plan à valider',
      checklist: 'à toi de tester',
      'valider-lot': 'à valider',
      trancher: 'écarts à trancher',
      'hors-plan': 'à autoriser',
      bloque: 'bloqué',
    };
    return t.etape === 'bloque' ? { texte: 'bloqué', fond: '#FDECEA', couleur: '#B42318' } : { texte: textes[t.etape] ?? 'à toi', ...orange };
  }
  return { texte: 'je travaille', fond: '#E8EEF8', couleur: '#2B4C8C' };
}

export const nb = (x: number) => x.toLocaleString('fr-FR');
export const duree = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);
export const heure = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
