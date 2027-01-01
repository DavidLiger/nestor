/** Client de l'API du plan : lecture, demande, reprise, écarts, copie principale, lancement. */
import { ErreurNonConnecte } from './donnees';

export interface LotDuPlan {
  id: string;
  titre: string;
  module: string | null;
  type: string;
  etat: string;
  commit: string | null;
  contenu: string | null;
  preuve: string | null;
  taches: { titre: string; fait: boolean }[];
  blocage: string | null;
  lancable: boolean;
}

export interface VuePlan {
  nom: string;
  maitre: string | null;
  modules: { id: string; titre: string }[];
  phases: { id: string; titre: string; lots: LotDuPlan[] }[];
  ecarts: { id: string; le: string; texte: string; lots: string[] }[];
  controle: { lot: string; le: number; ecarts: unknown[]; nonControle: string[] } | null;
}

export type Proposition =
  | { type: 'nouveau-lot'; phase: string; lot: { id: string; titre: string; module: string; contenu: string; preuve?: string } }
  | { type: 'champ'; lot: string; champ: 'contenu'; avant: string; apres: string };

async function appel<T>(url: string, corps?: unknown): Promise<T> {
  const r = await fetch(url, corps === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
  if (r.status === 401) throw new ErreurNonConnecte();
  const x = (await r.json().catch(() => ({}))) as T & { erreur?: string };
  if (!r.ok) throw new Error(x.erreur ?? `Erreur ${r.status}.`);
  return x;
}

const url = (projet: string) => `/api/projets/${encodeURIComponent(projet)}`;

export const lirePlan = (p: string) => appel<VuePlan>(`${url(p)}/plan`);
export const proposer = (p: string, demande: string) => appel<{ proposition: Proposition }>(`${url(p)}/plan/proposer`, { demande });
export const ajouter = (p: string, proposition: Proposition, autreLot?: string) => appel<{ lot: string; commit: string }>(`${url(p)}/plan/ajouter`, { proposition, ...(autreLot ? { autreLot } : {}) });
export const reprendre = (p: string, origine: string, demande: string) => appel<{ lot: string; commit: string }>(`${url(p)}/plan/reprise`, { origine, demande });
export const trancher = (p: string, ecart: string, accepte: boolean, motif: string) => appel<{ commit: string }>(`${url(p)}/plan/ecarts/${encodeURIComponent(ecart)}`, { accepte, motif });
export const synchroniser = (p: string) => appel<{ dernier: string }>(`${url(p)}/plan/synchroniser`, {});
export const lancer = (p: string, lot: string, demande: string) => appel<{ tache: number }>(`${url(p)}/lots/${encodeURIComponent(lot)}/lancer`, { demande });
