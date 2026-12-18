/**
 * Bus d'événements du serveur (générique : ne connaît ni projet, ni stack, ni outil).
 * Il est alimenté par la file des tâches et par le moteur, et par une relecture régulière
 * de l'état des tâches pour les changements faits par un autre processus.
 * La relecture ne tourne que tant qu'au moins un abonné écoute.
 */

export type TypeEvenement = 'tache-creee' | 'tache-changee' | 'tache-supprimee' | 'passage';

export interface EvenementServeur {
  type: TypeEvenement;
  tacheId: number;
  machine: string;
  etape: string;
  etat?: string;
  issue?: string;
}

export type Ecouteur = (e: EvenementServeur) => void;

/** Ce qu'il faut savoir d'une tâche pour voir qu'elle a changé. */
export interface LigneInstantane {
  id: number;
  machine: string;
  etape: string;
  etat: string;
  majLe: number;
}

export class BusEvenements {
  private readonly ecouteurs = new Set<Ecouteur>();
  private source: { lire: () => LigneInstantane[]; intervalleMs: number } | undefined;
  private minuteur: ReturnType<typeof setInterval> | undefined;
  private connu = new Map<number, LigneInstantane>();

  /** Source de la relecture (lecture de l'état des tâches dans la base partagée). */
  brancher(lire: () => LigneInstantane[], intervalleMs = 1000): void {
    this.source = { lire, intervalleMs };
  }

  get nombreAbonnes(): number {
    return this.ecouteurs.size;
  }

  get relectureActive(): boolean {
    return this.minuteur !== undefined;
  }

  emettre(e: EvenementServeur): void {
    for (const f of [...this.ecouteurs]) {
      try {
        f(e);
      } catch {
        // un abonné défaillant ne doit pas gêner les autres
      }
    }
  }

  /** Abonne un écouteur ; rend la fonction qui libère l'abonnement. */
  abonner(f: Ecouteur): () => void {
    this.ecouteurs.add(f);
    if (this.ecouteurs.size === 1) this.demarrer();
    return () => {
      if (!this.ecouteurs.delete(f)) return;
      if (this.ecouteurs.size === 0) this.arreter();
    };
  }

  /** Relit l'état des tâches et émet un événement par différence. */
  relire(): void {
    if (!this.source) return;
    let lignes: LigneInstantane[];
    try {
      lignes = this.source.lire();
    } catch {
      return; // base fermée ou occupée : au prochain tour
    }
    const apres = new Map(lignes.map((l) => [l.id, l]));
    for (const l of lignes) {
      const avant = this.connu.get(l.id);
      if (!avant) this.emettre({ type: 'tache-creee', tacheId: l.id, machine: l.machine, etape: l.etape, etat: l.etat });
      else if (avant.etat !== l.etat || avant.etape !== l.etape || avant.majLe !== l.majLe)
        this.emettre({ type: 'tache-changee', tacheId: l.id, machine: l.machine, etape: l.etape, etat: l.etat });
    }
    for (const [id, l] of this.connu) {
      if (!apres.has(id)) this.emettre({ type: 'tache-supprimee', tacheId: id, machine: l.machine, etape: l.etape, etat: l.etat });
    }
    this.connu = apres;
  }

  /** Arrête la relecture et oublie les abonnés. */
  fermer(): void {
    this.ecouteurs.clear();
    this.arreter();
  }

  private demarrer(): void {
    if (!this.source || this.minuteur) return;
    try {
      this.connu = new Map(this.source.lire().map((l) => [l.id, l]));
    } catch {
      this.connu = new Map();
    }
    this.minuteur = setInterval(() => this.relire(), this.source.intervalleMs);
    this.minuteur.unref();
  }

  private arreter(): void {
    if (this.minuteur) clearInterval(this.minuteur);
    this.minuteur = undefined;
    this.connu = new Map();
  }
}
