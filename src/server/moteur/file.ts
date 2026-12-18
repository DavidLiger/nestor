import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BusEvenements, type EvenementServeur, type LigneInstantane, type TypeEvenement } from '../evenements.js';

/**
 * en-file : prête, attend le travailleur ; en-cours : une étape s'exécute ;
 * attente : attend une décision de David (ne bloque pas la file) ; finie : terminée.
 */
export type EtatTache = 'en-file' | 'en-cours' | 'attente' | 'finie';

export interface Tache {
  id: number;
  machine: string;
  /** Étape courante (ou dernière, si finie). */
  etape: string;
  etat: EtatTache;
  issue: 'reussite' | 'echec' | null;
  entree: unknown;
  /** Sortie de chaque étape terminée (dernière exécution). */
  sorties: Record<string, unknown>;
  /** Données de travail de la machine, remplacées par une étape avec la fermeture de son passage. */
  contexte: unknown;
  erreur: string | null;
  creeLe: number;
  majLe: number;
}

/** Un passage dans une étape : écrit avant l'action (debut), complété après (fin, issue). */
export interface Passage {
  id: number;
  tacheId: number;
  etape: string;
  type: string;
  debut: number;
  fin: number | null;
  /** Issue rendue (ok, echec, oui, non…), « interrompue » si Nestor s'est arrêté pendant l'étape. */
  issue: string | null;
  sortie: unknown;
}

export const INTERROMPUE = 'interrompue';

type LigneTache = Omit<Tache, 'entree' | 'sorties' | 'contexte'> & { entree: string; sorties: string; contexte: string };
type LignePassage = Omit<Passage, 'sortie'> & { sortie: string | null };

const versTache = (l: LigneTache | undefined): Tache | undefined =>
  l && { ...l, entree: JSON.parse(l.entree), sorties: JSON.parse(l.sorties), contexte: JSON.parse(l.contexte) };
const versPassage = (l: LignePassage): Passage => ({ ...l, sortie: l.sortie === null ? null : JSON.parse(l.sortie) });

const COLONNES_TACHE = `id, machine, etape, etat, issue, entree, sorties, contexte, erreur, cree_le AS creeLe, maj_le AS majLe`;
const COLONNES_PASSAGE = `id, tache_id AS tacheId, etape, type, debut, fin, issue, sortie`;

/**
 * File de tâches et état des machines, dans <donnees>/etat/nestor.db (connexion à part, WAL).
 * Toutes les écritures passent par des transactions (BEGIN IMMEDIATE) : une autre instance
 * (outil en ligne de commande) peut lire et décider pendant que Nestor tourne.
 * Chaque changement est signalé sur le bus (après validation de la transaction) ; la relecture
 * régulière du bus signale ceux d'un autre processus.
 */
export class FileTaches {
  private readonly db: DatabaseSync;
  private profondeur = 0;
  private enAttente: EvenementServeur[] = [];
  /** Événements de la file : changements de tâche, passages du moteur. */
  readonly bus = new BusEvenements();

  constructor(donnees: string) {
    const dossier = path.join(donnees, 'etat');
    fs.mkdirSync(dossier, { recursive: true });
    this.db = new DatabaseSync(path.join(dossier, 'nestor.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS taches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        machine TEXT NOT NULL,
        etape TEXT NOT NULL,
        etat TEXT NOT NULL,
        issue TEXT,
        entree TEXT NOT NULL,
        sorties TEXT NOT NULL,
        erreur TEXT,
        cree_le INTEGER NOT NULL,
        maj_le INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS taches_etat ON taches (etat, id);
      CREATE TABLE IF NOT EXISTS passages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tache_id INTEGER NOT NULL REFERENCES taches (id),
        etape TEXT NOT NULL,
        type TEXT NOT NULL,
        debut INTEGER NOT NULL,
        fin INTEGER,
        issue TEXT,
        sortie TEXT
      );
      CREATE INDEX IF NOT EXISTS passages_tache ON passages (tache_id, id);
    `);
    // Base créée avant L1-06 : colonne ajoutée sans perdre la file.
    const colonnes = this.db.prepare('PRAGMA table_info(taches)').all() as { name: string }[];
    if (!colonnes.some((c) => c.name === 'contexte')) this.db.exec(`ALTER TABLE taches ADD COLUMN contexte TEXT NOT NULL DEFAULT '{}'`);
    this.bus.brancher(() => this.instantane(), 1000);
  }

  /** Transaction (réentrante) : tout ou rien. Les événements partent après la validation. */
  transaction<T>(f: () => T): T {
    if (this.profondeur > 0) return f();
    this.db.exec('BEGIN IMMEDIATE');
    this.profondeur++;
    let r: T;
    try {
      r = f();
      this.db.exec('COMMIT');
    } catch (err) {
      this.enAttente = [];
      this.db.exec('ROLLBACK');
      throw err;
    } finally {
      this.profondeur--;
    }
    this.diffuser();
    return r;
  }

  /** État léger de toutes les tâches, pour la relecture du bus. */
  instantane(): LigneInstantane[] {
    return this.db.prepare('SELECT id, machine, etape, etat, maj_le AS majLe FROM taches ORDER BY id').all() as unknown as LigneInstantane[];
  }

  private diffuser(): void {
    const evenements = this.enAttente;
    this.enAttente = [];
    for (const e of evenements) this.bus.emettre(e);
  }

  private signaler(type: TypeEvenement, tacheId: number): void {
    const t = this.lire(tacheId);
    if (!t) return;
    const e: EvenementServeur = { type, tacheId: t.id, machine: t.machine, etape: t.etape, etat: t.etat };
    if (this.profondeur > 0) this.enAttente.push(e);
    else this.bus.emettre(e);
  }

  ajouter(machine: string, depart: string, entree: unknown = null): number {
    const maintenant = Date.now();
    const r = this.db
      .prepare(`INSERT INTO taches (machine, etape, etat, entree, sorties, cree_le, maj_le) VALUES (?, ?, 'en-file', ?, '{}', ?, ?)`)
      .run(machine, depart, JSON.stringify(entree ?? null), maintenant, maintenant);
    const id = Number(r.lastInsertRowid);
    this.signaler('tache-creee', id);
    return id;
  }

  lire(id: number): Tache | undefined {
    return versTache(this.db.prepare(`SELECT ${COLONNES_TACHE} FROM taches WHERE id = ?`).get(id) as LigneTache | undefined);
  }

  /** Tâches, des plus récentes aux plus anciennes. */
  liste(limite = 50): Tache[] {
    return (this.db.prepare(`SELECT ${COLONNES_TACHE} FROM taches ORDER BY id DESC LIMIT ?`).all(limite) as LigneTache[]).map(
      (l) => versTache(l)!,
    );
  }

  /** Prochaine tâche prête (la plus ancienne). */
  prochaine(): Tache | undefined {
    return versTache(
      this.db.prepare(`SELECT ${COLONNES_TACHE} FROM taches WHERE etat = 'en-file' ORDER BY id LIMIT 1`).get() as LigneTache | undefined,
    );
  }

  passages(tacheId: number): Passage[] {
    return (this.db.prepare(`SELECT ${COLONNES_PASSAGE} FROM passages WHERE tache_id = ? ORDER BY id`).all(tacheId) as LignePassage[]).map(
      versPassage,
    );
  }

  passageOuvert(tacheId: number): Passage | undefined {
    const l = this.db
      .prepare(`SELECT ${COLONNES_PASSAGE} FROM passages WHERE tache_id = ? AND fin IS NULL ORDER BY id DESC LIMIT 1`)
      .get(tacheId) as LignePassage | undefined;
    return l && versPassage(l);
  }

  /** Avant l'action : passage ouvert et tâche « en-cours » (ou « attente »), dans une même transaction. */
  ouvrirPassage(tacheId: number, etape: string, type: string, etat: 'en-cours' | 'attente'): number {
    return this.transaction(() => {
      const maintenant = Date.now();
      const t = this.db.prepare(`UPDATE taches SET etat = ?, etape = ?, maj_le = ? WHERE id = ? AND etat = 'en-file'`).run(etat, etape, maintenant, tacheId);
      if (t.changes !== 1) throw new Error(`Tâche ${tacheId} : n'est plus en file`);
      const r = this.db.prepare('INSERT INTO passages (tache_id, etape, type, debut) VALUES (?, ?, ?, ?)').run(tacheId, etape, type, maintenant);
      this.signaler('tache-changee', tacheId);
      return Number(r.lastInsertRowid);
    });
  }

  /**
   * Après l'action : passage fermé (issue, sortie), sortie gardée dans la tâche, contexte remplacé
   * (s'il est donné), puis tâche en file sur l'étape suivante, ou finie. Une seule transaction.
   */
  fermerPassage(
    passageId: number,
    issue: string,
    sortie: unknown,
    suite: { etape: string } | { fin: 'reussite' | 'echec'; erreur?: string },
    contexte?: unknown,
  ): void {
    this.transaction(() => {
      const p = this.db.prepare(`SELECT ${COLONNES_PASSAGE} FROM passages WHERE id = ?`).get(passageId) as LignePassage | undefined;
      if (!p || p.fin !== null) throw new Error(`Passage ${passageId} : absent ou déjà fermé`);
      const maintenant = Date.now();
      const json = sortie === undefined ? null : JSON.stringify(sortie);
      this.db.prepare('UPDATE passages SET fin = ?, issue = ?, sortie = ? WHERE id = ?').run(maintenant, issue, json, passageId);
      const t = this.lire(p.tacheId)!;
      const sorties = { ...t.sorties, [p.etape]: sortie ?? null };
      if (contexte !== undefined) this.db.prepare('UPDATE taches SET contexte = ? WHERE id = ?').run(JSON.stringify(contexte), p.tacheId);
      if ('etape' in suite) {
        this.db
          .prepare(`UPDATE taches SET etat = 'en-file', etape = ?, sorties = ?, maj_le = ? WHERE id = ?`)
          .run(suite.etape, JSON.stringify(sorties), maintenant, p.tacheId);
      } else {
        this.db
          .prepare(`UPDATE taches SET etat = 'finie', issue = ?, erreur = ?, sorties = ?, maj_le = ? WHERE id = ?`)
          .run(suite.fin, suite.erreur ?? null, JSON.stringify(sorties), maintenant, p.tacheId);
      }
      this.signaler('tache-changee', p.tacheId);
    });
  }

  /** Étape de fin : passage immédiatement fermé et tâche finie. */
  finir(tacheId: number, etape: string, issue: 'reussite' | 'echec', erreur?: string): void {
    this.transaction(() => {
      const id = this.ouvrirPassage(tacheId, etape, 'fin', 'en-cours');
      this.fermerPassage(id, issue, undefined, { fin: issue, erreur });
    });
  }

  /** Tâche impossible à poursuivre (machine ou étape inconnue). */
  abandonner(tacheId: number, erreur: string): void {
    this.db.prepare(`UPDATE taches SET etat = 'finie', issue = 'echec', erreur = ?, maj_le = ? WHERE id = ?`).run(erreur, Date.now(), tacheId);
    this.signaler('tache-changee', tacheId);
  }

  /**
   * Annulation : une tâche en attente de David est terminée en échec, son passage ouvert fermé.
   * Rend false (rien ne change) si la tâche n'est pas en attente.
   */
  terminerAttente(tacheId: number, erreur: string): boolean {
    return this.transaction(() => {
      const t = this.lire(tacheId);
      const p = this.passageOuvert(tacheId);
      if (!t || t.etat !== 'attente' || !p) return false;
      this.fermerPassage(p.id, 'annule', { annule: true }, { fin: 'echec', erreur });
      return true;
    });
  }

  /**
   * Au démarrage : chaque étape « en-cours » a été interrompue par l'arrêt de Nestor.
   * Son passage est fermé « interrompue » et la tâche revient en file sur la même étape,
   * qui sera relancée depuis son début. Les attentes ne bougent pas.
   */
  reprendre(): Tache[] {
    return this.transaction(() => {
      const interrompues = (this.db.prepare(`SELECT ${COLONNES_TACHE} FROM taches WHERE etat = 'en-cours' ORDER BY id`).all() as LigneTache[]).map(
        (l) => versTache(l)!,
      );
      const maintenant = Date.now();
      for (const t of interrompues) {
        this.db.prepare(`UPDATE passages SET fin = ?, issue = ? WHERE tache_id = ? AND fin IS NULL`).run(maintenant, INTERROMPUE, t.id);
        this.db.prepare(`UPDATE taches SET etat = 'en-file', maj_le = ? WHERE id = ?`).run(maintenant, t.id);
        this.signaler('tache-changee', t.id);
      }
      return interrompues;
    });
  }

  fermer(): void {
    this.bus.fermer();
    this.db.close();
  }
}
