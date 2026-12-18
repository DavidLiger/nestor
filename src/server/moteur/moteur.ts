import fs from 'node:fs';
import path from 'node:path';
import type { Journal } from '../journal.js';
import { FileTaches, INTERROMPUE, type Passage, type Tache } from './file.js';
import { problemesMachine, type DefinitionMachine, type EtapeAction, type EtapeAttente, type EtapeFin } from './machine.js';

export interface ContexteEtape {
  tache: Tache;
  etape: string;
  definition: EtapeAction;
  /** Dossier propre à ce passage (une relance après redémarrage a le sien). */
  dossierPreuves: string;
  /** Identifiant du passage en cours. */
  passage: number;
  /** Dernier passage terminé de la tâche (hors passages interrompus) : étape d'où l'on vient, décision de David. */
  precedent: Passage | undefined;
  /** true : cette étape a été interrompue par un arrêt de Nestor et reprend depuis son début. */
  reprise: boolean;
}

export interface ResultatEtape {
  /** Clé cherchée dans suite (ex. « ok », « echec »). */
  issue: string;
  /** Gardée dans la tâche (JSON) : disponible pour les étapes suivantes. */
  sortie?: unknown;
  /** Nouveau contexte de la tâche (JSON), écrit avec la fermeture du passage ; absent : inchangé. */
  contexte?: unknown;
}

/**
 * Exécute une étape d'action. Doit pouvoir être relancée depuis son début après un arrêt de Nestor
 * (appel à l'IA sans mémoire, commande déclarée rejouable).
 */
export type Gestionnaire = (ctx: ContexteEtape) => Promise<ResultatEtape>;

export interface OptionsMoteur {
  file: FileTaches;
  machines: DefinitionMachine[];
  gestionnaires: Record<string, Gestionnaire>;
  /** Racine des preuves : <racine>/tache-<id>/<passage>-<etape>/ */
  dossierPreuves: string;
  journal?: Journal;
  /** Délai entre deux regards dans la file quand rien n'est prêt (une autre instance peut écrire). */
  intervalleMs?: number;
}

export type CodeErreurMoteur = 'machine' | 'tache' | 'pas-en-attente';

export class ErreurMoteur extends Error {
  constructor(
    readonly code: CodeErreurMoteur,
    message: string,
  ) {
    super(message);
    this.name = 'ErreurMoteur';
  }
}

/** Moteur générique : un seul travailleur, une étape à la fois (principe 6). */
export class Moteur {
  readonly file: FileTaches;
  private readonly machines = new Map<string, DefinitionMachine>();
  private readonly gestionnaires: Record<string, Gestionnaire>;
  private readonly dossierPreuves: string;
  private readonly journal: Journal;
  private readonly intervalleMs: number;
  private enMarche = false;
  private boucleEnCours: Promise<void> | undefined;
  private reveil: (() => void) | undefined;

  constructor(o: OptionsMoteur) {
    this.file = o.file;
    this.gestionnaires = o.gestionnaires;
    this.dossierPreuves = o.dossierPreuves;
    this.journal = o.journal ?? (() => {});
    this.intervalleMs = o.intervalleMs ?? 1000;
    const types = Object.keys(o.gestionnaires);
    for (const m of o.machines) {
      const p = problemesMachine(m, types);
      if (p.length) throw new ErreurMoteur('machine', `Machine « ${m.nom} » invalide :\n- ${p.join('\n- ')}`);
      this.machines.set(m.nom, m);
    }
  }

  /** Ajoute une tâche en fin de file, sur l'étape de départ de la machine. */
  ajouter(machine: string, entree: unknown = null): number {
    const m = this.machines.get(machine);
    if (!m) throw new ErreurMoteur('machine', `Machine inconnue : ${machine}`);
    const id = this.file.ajouter(machine, m.depart, entree);
    this.reveiller();
    return id;
  }

  /**
   * Décision de David sur une tâche en attente (appelée par l'interface en L1-07).
   * La tâche repart en file sur l'étape suivante ; la décision est gardée dans ses sorties
   * (details : réponse détaillée, ex. checklist ligne par ligne).
   */
  decider(tacheId: number, oui: boolean, commentaire = '', details?: unknown): Tache {
    this.file.transaction(() => {
      const t = this.file.lire(tacheId);
      if (!t) throw new ErreurMoteur('tache', `Tâche inconnue : ${tacheId}`);
      if (t.etat !== 'attente') throw new ErreurMoteur('pas-en-attente', `Tâche ${tacheId} : pas en attente (${t.etat})`);
      const def = this.machines.get(t.machine)?.etapes[t.etape];
      const passage = this.file.passageOuvert(tacheId);
      if (!def || def.type !== 'attente' || !passage) throw new ErreurMoteur('tache', `Tâche ${tacheId} : attente incohérente (${t.machine}.${t.etape})`);
      const issue = oui ? 'oui' : 'non';
      const sortie = { decision: issue, commentaire, ...(details === undefined ? {} : { details }), le: new Date().toISOString() };
      this.file.fermerPassage(passage.id, issue, sortie, { etape: (def as EtapeAttente).suite[issue] });
    });
    this.journal('INFO', `Moteur : tâche ${tacheId}, décision « ${oui ? 'oui' : 'non'} »${commentaire ? ` (${commentaire})` : ''}`);
    this.reveiller();
    return this.file.lire(tacheId)!;
  }

  /** Reprise après redémarrage puis boucle du travailleur. */
  demarrer(): Tache[] {
    if (this.enMarche) return [];
    const reprises = this.file.reprendre();
    for (const t of reprises) this.journal('ALERTE', `Moteur : tâche ${t.id} interrompue à l'étape « ${t.etape} », relancée depuis son début`);
    this.enMarche = true;
    this.boucleEnCours = this.boucle();
    return reprises;
  }

  /** Arrêt propre : attend la fin de l'étape en cours. */
  async arreter(): Promise<void> {
    this.enMarche = false;
    this.reveiller();
    await this.boucleEnCours;
  }

  reveiller(): void {
    this.reveil?.();
  }

  private async boucle(): Promise<void> {
    while (this.enMarche) {
      let travail = false;
      try {
        travail = await this.pas();
      } catch (err) {
        this.journal('ERREUR', `Moteur : ${(err as Error).stack ?? err}`);
      }
      if (!travail && this.enMarche) {
        await new Promise<void>((r) => {
          const m = setTimeout(r, this.intervalleMs);
          this.reveil = () => {
            clearTimeout(m);
            r();
          };
        });
        this.reveil = undefined;
      }
    }
  }

  /** Fait avancer la plus ancienne tâche prête d'une étape. Rend false si rien n'était prêt. */
  async pas(): Promise<boolean> {
    const t = this.file.prochaine();
    if (!t) return false;
    const machine = this.machines.get(t.machine);
    const def = machine?.etapes[t.etape];
    if (!machine || !def) {
      this.file.abandonner(t.id, `Étape inconnue : ${t.machine}.${t.etape}`);
      this.journal('ERREUR', `Moteur : tâche ${t.id} abandonnée, étape inconnue ${t.machine}.${t.etape}`);
      this.signaler(t, 'abandon');
      return true;
    }

    if (def.type === 'fin') {
      this.file.finir(t.id, t.etape, (def as EtapeFin).issue);
      this.journal('INFO', `Moteur : tâche ${t.id} finie (${(def as EtapeFin).issue})`);
      this.signaler(t, (def as EtapeFin).issue);
      return true;
    }
    if (def.type === 'attente') {
      this.file.ouvrirPassage(t.id, t.etape, 'attente', 'attente');
      this.journal('INFO', `Moteur : tâche ${t.id} en attente de David (« ${t.etape} »)`);
      this.signaler(t, 'attente');
      return true;
    }

    const anciens = this.file.passages(t.id);
    const precedent = anciens.filter((p) => p.fin !== null && p.issue !== INTERROMPUE).at(-1);
    const reprise = anciens.at(-1)?.issue === INTERROMPUE && anciens.at(-1)?.etape === t.etape;
    // Enregistré avant l'action : après un arrêt, on sait quelle étape était en cours.
    const passage = this.file.ouvrirPassage(t.id, t.etape, def.type, 'en-cours');
    const dossierPreuves = path.join(this.dossierPreuves, `tache-${t.id}`, `${passage}-${t.etape}`);
    fs.mkdirSync(dossierPreuves, { recursive: true });
    this.journal('INFO', `Moteur : tâche ${t.id}, étape « ${t.etape} » (${def.type}) commencée`);

    let r: ResultatEtape;
    try {
      r = await this.gestionnaires[def.type]({ tache: t, etape: t.etape, definition: def as EtapeAction, dossierPreuves, passage, precedent, reprise });
    } catch (err) {
      r = { issue: 'erreur', sortie: { message: (err as Error).message ?? String(err) } };
    }
    const suivante = Object.hasOwn((def as EtapeAction).suite, r.issue) ? (def as EtapeAction).suite[r.issue] : undefined;
    // Enregistré après l'action, avec l'étape suivante, dans la même transaction.
    if (suivante) {
      this.file.fermerPassage(passage, r.issue, r.sortie, { etape: suivante }, r.contexte);
    } else {
      const erreur = `Étape « ${t.etape} » : issue « ${r.issue} » sans suite${r.issue === 'erreur' ? ` (${JSON.stringify(r.sortie)})` : ''}`;
      this.file.fermerPassage(passage, r.issue, r.sortie, { fin: 'echec', erreur }, r.contexte);
    }
    this.journal('INFO', `Moteur : tâche ${t.id}, étape « ${t.etape} » finie (${r.issue})${suivante ? ` → « ${suivante} »` : ' → tâche en échec'}`);
    this.signaler(t, r.issue);
    return true;
  }

  /** Signale un passage du moteur sur le bus (étape, issue). */
  private signaler(t: Tache, issue: string): void {
    this.file.bus.emettre({ type: 'passage', tacheId: t.id, machine: t.machine, etape: t.etape, issue });
  }
}
