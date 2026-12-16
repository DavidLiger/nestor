import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const hacher = (jeton: string) => createHash('sha256').update(jeton).digest('hex');

export interface AppelIA {
  debut: number;
  fournisseur: string;
  modeleDemande: string;
  modele: string;
  motif: string;
  statut: 'ok' | 'erreur' | 'delai';
  dureeMs: number;
  tokensEntree: number;
  tokensCacheCreation: number;
  tokensCacheLecture: number;
  tokensSortie: number;
  coutUsd: number | null;
  erreur: string | null;
  /** Version de Claude Code lue dans le message d'initialisation (null si inconnue). */
  versionClaudeCode: string | null;
}

export interface Alerte {
  id: number;
  creeLe: number;
  type: string;
  message: string;
}

/** État de Nestor (SQLite, <donnees>/etat/nestor.db) : sessions, journal des appels d'IA, alertes. */
export class Etat {
  private db: DatabaseSync;

  constructor(donnees: string) {
    const dossier = path.join(donnees, 'etat');
    fs.mkdirSync(dossier, { recursive: true });
    this.db = new DatabaseSync(path.join(dossier, 'nestor.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS sessions (
        empreinte TEXT PRIMARY KEY,
        creee_le INTEGER NOT NULL,
        expire_le INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS appels_ia (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        debut INTEGER NOT NULL,
        fournisseur TEXT NOT NULL,
        modele_demande TEXT NOT NULL,
        modele TEXT NOT NULL,
        motif TEXT NOT NULL,
        statut TEXT NOT NULL,
        duree_ms INTEGER NOT NULL,
        tokens_entree INTEGER NOT NULL,
        tokens_cache_creation INTEGER NOT NULL,
        tokens_cache_lecture INTEGER NOT NULL,
        tokens_sortie INTEGER NOT NULL,
        cout_usd REAL,
        erreur TEXT
      );
      CREATE TABLE IF NOT EXISTS alertes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cree_le INTEGER NOT NULL,
        type TEXT NOT NULL,
        message TEXT NOT NULL,
        faite_le INTEGER
      );
    `);
    // Base créée avant L1-04 : colonne ajoutée sans perdre le journal.
    const colonnes = this.db.prepare('PRAGMA table_info(appels_ia)').all() as { name: string }[];
    if (!colonnes.some((c) => c.name === 'version_claude_code')) {
      this.db.exec('ALTER TABLE appels_ia ADD COLUMN version_claude_code TEXT');
    }
  }

  /** Crée une session et renvoie le jeton (seule son empreinte est stockée). */
  creerSession(dureeMs: number): string {
    const jeton = randomBytes(32).toString('base64url');
    const maintenant = Date.now();
    this.db.prepare('DELETE FROM sessions WHERE expire_le < ?').run(maintenant);
    this.db
      .prepare('INSERT INTO sessions (empreinte, creee_le, expire_le) VALUES (?, ?, ?)')
      .run(hacher(jeton), maintenant, maintenant + dureeMs);
    return jeton;
  }

  sessionValide(jeton: string | undefined): boolean {
    if (!jeton) return false;
    const ligne = this.db
      .prepare('SELECT expire_le FROM sessions WHERE empreinte = ?')
      .get(hacher(jeton)) as { expire_le: number } | undefined;
    return !!ligne && ligne.expire_le > Date.now();
  }

  supprimerSession(jeton: string | undefined): void {
    if (jeton) this.db.prepare('DELETE FROM sessions WHERE empreinte = ?').run(hacher(jeton));
  }

  journaliserAppelIA(a: AppelIA): void {
    this.db
      .prepare(
        `INSERT INTO appels_ia (debut, fournisseur, modele_demande, modele, motif, statut, duree_ms, tokens_entree,
          tokens_cache_creation, tokens_cache_lecture, tokens_sortie, cout_usd, erreur, version_claude_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(a.debut, a.fournisseur, a.modeleDemande, a.modele, a.motif, a.statut, a.dureeMs, a.tokensEntree,
        a.tokensCacheCreation, a.tokensCacheLecture, a.tokensSortie, a.coutUsd, a.erreur, a.versionClaudeCode);
  }

  /** Dernière version de Claude Code connue dans appels_ia (null si aucune). */
  derniereVersionClaudeCode(): string | null {
    const ligne = this.db
      .prepare('SELECT version_claude_code AS v FROM appels_ia WHERE version_claude_code IS NOT NULL ORDER BY id DESC LIMIT 1')
      .get() as { v: string } | undefined;
    return ligne?.v ?? null;
  }

  /** Alerte pour « À faire pour moi » ; une alerte identique encore ouverte n'est pas doublée. */
  ajouterAlerte(type: string, message: string): void {
    const ouverte = this.db
      .prepare('SELECT 1 FROM alertes WHERE type = ? AND message = ? AND faite_le IS NULL')
      .get(type, message);
    if (!ouverte) this.db.prepare('INSERT INTO alertes (cree_le, type, message) VALUES (?, ?, ?)').run(Date.now(), type, message);
  }

  /** Alertes non traitées, de la plus ancienne à la plus récente. */
  alertesOuvertes(): Alerte[] {
    return this.db
      .prepare('SELECT id, cree_le AS creeLe, type, message FROM alertes WHERE faite_le IS NULL ORDER BY id')
      .all() as unknown as Alerte[];
  }

  marquerAlerteFaite(id: number): void {
    this.db.prepare('UPDATE alertes SET faite_le = ? WHERE id = ?').run(Date.now(), id);
  }

  /** Derniers appels d'IA, du plus récent au plus ancien. */
  derniersAppelsIA(limite = 20): AppelIA[] {
    return this.db
      .prepare(
        `SELECT debut, fournisseur, modele_demande AS modeleDemande, modele, motif, statut, duree_ms AS dureeMs,
          tokens_entree AS tokensEntree, tokens_cache_creation AS tokensCacheCreation,
          tokens_cache_lecture AS tokensCacheLecture, tokens_sortie AS tokensSortie, cout_usd AS coutUsd, erreur,
          version_claude_code AS versionClaudeCode
         FROM appels_ia ORDER BY id DESC LIMIT ?`,
      )
      .all(limite) as unknown as AppelIA[];
  }

  fermer(): void {
    this.db.close();
  }
}
