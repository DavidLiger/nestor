/**
 * Client de données de l'interface : lecture de l'API et abonnement au flux des changements.
 * À chaque événement du flux, ce qui a changé est relu, sans recharger la page ; si le flux est coupé, il se rouvre.
 */
import { useEffect, useRef, useState } from 'react';

export interface Projet {
  id: string;
  nom: string;
}

export interface ResumeTache {
  id: number;
  machine: string;
  etape: string;
  etat: string;
  issue: string | null;
}

export interface LotLu {
  id: string;
  titre: string;
  type: string;
  etat: string;
  module: string;
  tache: ResumeTache | null;
}

export interface Attente {
  tacheId: number;
  projet: string | null;
  lot: string | null;
  etape: string;
  depuis: number;
}

export interface Travail {
  tacheId: number;
  projet: string | null;
  lot: string | null;
  etape: string;
  n?: number;
  total?: number;
}

export interface EtatNestor {
  auRepos: boolean;
  travail: Travail | null;
  /** Attentes de mémoire vidéo : à toi d'agir. */
  gpuMemoire: number;
}

export class ErreurNonConnecte extends Error {
  constructor() {
    super('Non connecté.');
    this.name = 'ErreurNonConnecte';
  }
}

async function lire<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (r.status === 401) throw new ErreurNonConnecte();
  if (!r.ok) throw new Error(`Lecture de ${url} impossible (${r.status}).`);
  return (await r.json()) as T;
}

export const lireProjets = async (): Promise<Projet[]> => (await lire<{ projets: Projet[] }>('/api/projets')).projets;
export const lireLots = async (projet: string): Promise<LotLu[]> =>
  (await lire<{ lots: LotLu[] }>(`/api/projets/${encodeURIComponent(projet)}/lots`)).lots;
export const lireAttentes = async (): Promise<Attente[]> => (await lire<{ attentes: Attente[] }>('/api/attentes')).attentes;
export const lireEtat = async (): Promise<EtatNestor> => {
  const e = await lire<{ auRepos: boolean; travail: Travail | null; gpuMemoire?: number }>('/api/etat');
  return { auRepos: e.auRepos, travail: e.travail, gpuMemoire: e.gpuMemoire ?? 0 };
};

/** Phrase de l'état de Nestor, à la première personne. */
export function phraseEtat(etat: EtatNestor | undefined): string {
  const t = etat?.travail;
  if (!etat || etat.auRepos || !t) return 'Je suis au repos';
  const lot = t.lot ?? 'un lot';
  if (t.etape === 'fiche') return `Je rédige la fiche de ${lot}`;
  if (t.etape === 'plan' || t.etape === 'preparer') return `Je planifie ${lot}`;
  const tache = t.n !== undefined && t.total !== undefined ? ` · tâche ${t.n}/${t.total}` : '';
  return `Je code ${lot}${tache}`;
}

export interface Donnees {
  projets: Projet[];
  /** Lots de chaque projet, par identifiant de projet. */
  lots: Record<string, LotLu[]>;
  attentes: Attente[];
  etat: EtatNestor | undefined;
  /** Flux ouvert. */
  connecte: boolean;
  /** Le serveur demande une connexion (réponse 401). */
  nonConnecte: boolean;
  erreur: string | null;
  /** Augmente à chaque relecture après un changement : les pages relisent ce qu'elles montrent. */
  tic: number;
}

const TYPES_EVENEMENTS = ['tache-creee', 'tache-changee', 'tache-supprimee', 'passage'] as const;
const DELAI_RECONNEXION_MS = 2000;
const DELAI_REGROUPEMENT_MS = 150;
const INTERVALLE_PROJETS_MS = 5000;

export function useDonnees(): Donnees {
  const [donnees, setDonnees] = useState<Donnees>({
    projets: [],
    lots: {},
    attentes: [],
    etat: undefined,
    connecte: false,
    nonConnecte: false,
    erreur: null,
    tic: 0,
  });
  const projetsRef = useRef<Projet[]>([]);

  useEffect(() => {
    let actif = true;
    let source: EventSource | undefined;
    let reconnexion: ReturnType<typeof setTimeout> | undefined;
    let regroupement: ReturnType<typeof setTimeout> | undefined;
    const aRelire = new Set<string>();
    let toutRelire = false;

    const maj = (p: Partial<Donnees>) => {
      if (actif) setDonnees((d) => ({ ...d, ...p }));
    };

    const echec = (e: unknown) => {
      if (e instanceof ErreurNonConnecte) maj({ nonConnecte: true, connecte: false });
      else maj({ erreur: e instanceof Error ? e.message : String(e) });
    };

    const relireProjets = async () => {
      const projets = await lireProjets();
      projetsRef.current = projets;
      maj({ projets, nonConnecte: false });
    };

    const relireLots = async (ids: string[]) => {
      const lus = await Promise.all(
        ids.map(async (id) => [id, await lireLots(id).catch(() => undefined)] as const),
      );
      if (!actif) return;
      setDonnees((d) => {
        const lots = { ...d.lots };
        for (const id of Object.keys(lots)) if (!projetsRef.current.some((p) => p.id === id)) delete lots[id];
        for (const [id, l] of lus) if (l) lots[id] = l;
        return { ...d, lots };
      });
    };

    /** Relit l'état, les attentes, les projets, et les lots des projets concernés (tous si inconnu). */
    const relire = async () => {
      const tous = toutRelire;
      const concernes = [...aRelire];
      toutRelire = false;
      aRelire.clear();
      try {
        const [etat, attentes] = await Promise.all([lireEtat(), lireAttentes(), relireProjets()]);
        if (actif) setDonnees((d) => ({ ...d, etat, attentes, erreur: null, tic: d.tic + 1 }));
        const ids = projetsRef.current.map((p) => p.id);
        await relireLots(tous || !concernes.length ? ids : concernes.filter((c) => ids.includes(c)));
      } catch (e) {
        echec(e);
      }
    };

    const planifier = (projet?: string | null) => {
      if (projet) aRelire.add(projet);
      else toutRelire = true;
      if (regroupement) return;
      regroupement = setTimeout(() => {
        regroupement = undefined;
        void relire();
      }, DELAI_REGROUPEMENT_MS);
    };

    const ouvrir = () => {
      if (!actif) return;
      source = new EventSource('/api/flux');
      source.addEventListener('pret', () => {
        maj({ connecte: true });
        planifier(null);
      });
      source.addEventListener('battement', () => {
        void relireProjets().catch(echec);
      });
      for (const type of TYPES_EVENEMENTS) {
        source.addEventListener(type, (ev) => {
          let projet: string | null = null;
          try {
            projet = (JSON.parse((ev as MessageEvent<string>).data) as { projet?: string | null }).projet ?? null;
          } catch {
            projet = null;
          }
          planifier(projet);
        });
      }
      source.onerror = () => {
        source?.close();
        source = undefined;
        maj({ connecte: false });
        if (actif) reconnexion = setTimeout(ouvrir, DELAI_RECONNEXION_MS);
      };
    };

    void relire();
    ouvrir();
    // Un projet ajouté par la ligne de commande ne crée pas de tâche : les projets sont relus régulièrement.
    const minuteurProjets = setInterval(() => {
      void relireProjets().catch(echec);
    }, INTERVALLE_PROJETS_MS);

    return () => {
      actif = false;
      source?.close();
      clearInterval(minuteurProjets);
      if (reconnexion) clearTimeout(reconnexion);
      if (regroupement) clearTimeout(regroupement);
    };
  }, []);

  return donnees;
}
