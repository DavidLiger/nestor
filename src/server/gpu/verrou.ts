/**
 * Verrou GPU (M7, L2-02) : un appel au modèle local et une commande « GPU » ne tournent jamais en même temps.
 * Le verrou est un port de 127.0.0.1 : commun à tous les processus du PC (Nestor, instance d'essai, lignes de
 * commande), libéré tout seul si le processus meurt. Celui qui le tient répond son libellé à qui s'y connecte.
 * La mémoire vidéo libre est lue une fois le verrou pris ; sous le seuil, il est rendu et la demande attend.
 */
import net from 'node:net';
import { lireMemoireLibre, type LireMemoire } from './memoire.js';

const HOTE = '127.0.0.1';
export const PORT_VERROU = 4316;

export interface ReglagesGpu {
  port: number;
  /** Attente maximale, lue à chaque demande (config.yaml gpu.attenteMaxMinutes). */
  attenteMaxMs: () => number;
  /** Délai entre deux essais quand le verrou est pris. */
  essaiVerrouMs: number;
  /** Délai entre deux lectures quand la mémoire manque. */
  essaiMemoireMs: number;
  lireMemoire: LireMemoire;
  journal: (niveau: 'INFO' | 'ALERTE', message: string) => void;
}

const defauts: ReglagesGpu = {
  port: PORT_VERROU,
  attenteMaxMs: () => 30 * 60_000,
  essaiVerrouMs: 1000,
  essaiMemoireMs: 5000,
  lireMemoire: lireMemoireLibre,
  journal: (_niveau, message) => console.log(`${new Date().toISOString().slice(11, 23)} ${message}`),
};

let reglages: ReglagesGpu = { ...defauts };

export function reglerGpu(r: Partial<ReglagesGpu>): void {
  reglages = { ...reglages, ...r };
}

/** Réglages d'origine (tests). */
export function reinitialiserGpu(): void {
  reglages = { ...defauts };
}

export class ErreurGpu extends Error {
  constructor(
    readonly code: 'attente' | 'memoire' | 'verrou',
    message: string,
  ) {
    super(message);
    this.name = 'ErreurGpu';
  }
}

export interface AttenteGpu {
  id: number;
  /** Ce qui attend. */
  libelle: string;
  motif: 'verrou' | 'memoire';
  /** Motif verrou : ce qui tient la carte. */
  par?: string;
  libreMo?: number;
  requisMo?: number;
  depuis: number;
}

const attentes = new Map<number, AttenteGpu>();
const abonnes = new Set<() => void>();
let dernierId = 0;

/** Demandes de ce processus qui attendent la carte graphique. */
export const attentesGpu = (): AttenteGpu[] => [...attentes.values()];

export function abonnerGpu(f: () => void): () => void {
  abonnes.add(f);
  return () => void abonnes.delete(f);
}

function signaler(): void {
  for (const f of [...abonnes]) {
    try {
      f();
    } catch {
      // un abonné défaillant ne doit pas gêner la demande
    }
  }
}

const go = (mo: number) => `${(mo / 1024).toFixed(1).replace('.', ',')} Go`;

/** « occupée par … » ou « 1,0 Go libre, 3,9 Go demandés ». */
export const raisonAttente = (a: AttenteGpu): string =>
  a.motif === 'verrou' ? `occupée par ${a.par ?? 'un autre travail'}` : `${go(a.libreMo ?? 0)} libre, ${go(a.requisMo ?? 0)} demandés`;

/** Essaie de prendre le verrou : rend la fonction qui le libère, ou null s'il est tenu. */
function prendre(port: number, libelle: string): Promise<(() => Promise<void>) | null> {
  return new Promise((resoudre, rejeter) => {
    const serveur = net.createServer((s) => {
      s.on('error', () => {});
      s.end(libelle);
    });
    serveur.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRINUSE') resoudre(null);
      else rejeter(new ErreurGpu('verrou', `Verrou GPU impossible sur le port ${port} : ${e.message}`));
    });
    serveur.listen({ host: HOTE, port, exclusive: true }, () => resoudre(() => new Promise<void>((r) => serveur.close(() => r()))));
  });
}

/** Libellé de celui qui tient le verrou (undefined : libéré entre-temps, ou muet). */
export function detenteur(port: number = reglages.port): Promise<string | undefined> {
  return new Promise((resoudre) => {
    let texte = '';
    const s = net.connect({ host: HOTE, port });
    const finir = () => {
      s.destroy();
      resoudre(texte.slice(0, 200) || undefined);
    };
    s.setEncoding('utf8');
    s.setTimeout(1000, finir);
    s.on('data', (m) => (texte += m));
    s.on('end', finir);
    s.on('error', finir);
  });
}

export interface DemandeGpu {
  libelle: string;
  /** Mémoire vidéo libre exigée, en Mio ; absente : verrou seul. */
  vramMinMo?: number;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Prend la carte graphique, exécute le travail, la rend. */
export async function utiliserGpu<T>(d: DemandeGpu, travail: () => Promise<T>): Promise<T> {
  const r = reglages;
  const debut = Date.now();
  const max = r.attenteMaxMs();
  const id = ++dernierId;
  let liberer: (() => Promise<void>) | undefined;
  let motifNote: string | undefined;

  const attendre = async (a: Omit<AttenteGpu, 'id' | 'libelle' | 'depuis'>, delaiMs: number) => {
    const avant = attentes.get(id);
    const attente: AttenteGpu = { id, libelle: d.libelle, depuis: avant?.depuis ?? Date.now(), ...a };
    attentes.set(id, attente);
    // Une ligne de journal et un signal par changement de motif, pas à chaque essai.
    const cle = `${a.motif} ${a.par ?? ''}`;
    if (cle !== motifNote) {
      motifNote = cle;
      r.journal('ALERTE', `GPU : ${d.libelle} attend, carte ${raisonAttente(attente)}`);
      signaler();
    } else if (avant?.libreMo !== a.libreMo) signaler();
    if (Date.now() - debut >= max) {
      const duree = Math.round(max / 60_000);
      throw a.motif === 'memoire'
        ? new ErreurGpu('memoire', `Mémoire vidéo insuffisante après ${duree} min (${raisonAttente(attente)}) : ferme les logiciels qui utilisent la carte graphique (Magnitude compris), puis relance.`)
        : new ErreurGpu('attente', `Carte graphique toujours occupée après ${duree} min (${raisonAttente(attente)}).`);
    }
    await pause(delaiMs);
  };

  try {
    while (!liberer) {
      const prise = await prendre(r.port, d.libelle);
      if (!prise) {
        await attendre({ motif: 'verrou', par: await detenteur(r.port) }, r.essaiVerrouMs);
        continue;
      }
      let libre: number | undefined;
      try {
        libre = await r.lireMemoire();
      } catch (e) {
        if (d.vramMinMo) {
          await prise();
          throw new ErreurGpu('memoire', `Mémoire vidéo illisible (${(e as Error).message}), seuil de ${d.vramMinMo} Mio non vérifiable.`);
        }
        r.journal('ALERTE', `GPU : mémoire vidéo illisible (${(e as Error).message})`);
      }
      if (d.vramMinMo && libre !== undefined && libre < d.vramMinMo) {
        // Verrou rendu pendant l'attente : les demandes sans seuil passent.
        await prise();
        await attendre({ motif: 'memoire', libreMo: libre, requisMo: d.vramMinMo }, r.essaiMemoireMs);
        continue;
      }
      liberer = prise;
      r.journal('INFO', `GPU pris : ${d.libelle} (mémoire vidéo libre : ${libre === undefined ? 'inconnue' : `${libre} Mio`})`);
    }
  } finally {
    if (attentes.delete(id)) signaler();
  }

  try {
    return await travail();
  } finally {
    await liberer();
    r.journal('INFO', `GPU libéré : ${d.libelle}`);
  }
}
