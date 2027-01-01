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

export interface BilanAppels {
  appels: number;
  erreurs: number;
  entree: number;
  cacheCreation: number;
  cacheLecture: number;
  /** entree + cacheCreation + cacheLecture */
  totalEntree: number;
  sortie: number;
  /** Durée cumulée des appels. */
  dureeMs: number;
  /** Coût indiqué par le fournisseur (abonnement : indicatif), null si inconnu. */
  coutUsd: number | null;
  parModele: { modele: string; appels: number }[];
  /** Par étape (fin du motif après le préfixe : plan, code, fiche…), par appel (L1-07e). */
  parEtape: BilanEtape[];
}

export interface BilanEtape {
  etape: string;
  appels: number;
  /** Tokens écrits en cache : moyenne et maximum par appel. */
  cacheCreationMoyen: number;
  cacheCreationMax: number;
  /** Tokens lus en cache, moyenne par appel. */
  cacheLectureMoyen: number;
  /** Tokens de sortie, moyenne par appel. */
  sortieMoyenne: number;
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

  /** Bilan des appels d'IA dont le motif commence par prefixe (ex. tous les appels d'une tâche de lot). */
  bilanAppelsIA(prefixe: string): BilanAppels {
    const l = this.db
      .prepare(
        `SELECT COUNT(*) AS appels, COALESCE(SUM(statut <> 'ok'), 0) AS erreurs,
          COALESCE(SUM(tokens_entree), 0) AS entree, COALESCE(SUM(tokens_cache_creation), 0) AS cacheCreation,
          COALESCE(SUM(tokens_cache_lecture), 0) AS cacheLecture, COALESCE(SUM(tokens_sortie), 0) AS sortie,
          COALESCE(SUM(duree_ms), 0) AS dureeMs, SUM(cout_usd) AS coutUsd
         FROM appels_ia WHERE substr(motif, 1, length(?)) = ?`,
      )
      .get(prefixe, prefixe) as Omit<BilanAppels, 'totalEntree' | 'parModele' | 'parEtape'>;
    const parModele = this.db
      .prepare(`SELECT modele, COUNT(*) AS appels FROM appels_ia WHERE substr(motif, 1, length(?)) = ? GROUP BY modele ORDER BY modele`)
      .all(prefixe, prefixe) as unknown as { modele: string; appels: number }[];
    const parEtape = this.db
      .prepare(
        `SELECT substr(motif, length(?) + 1) AS etape, COUNT(*) AS appels,
          CAST(ROUND(AVG(COALESCE(tokens_cache_creation, 0))) AS INTEGER) AS cacheCreationMoyen,
          COALESCE(MAX(tokens_cache_creation), 0) AS cacheCreationMax,
          CAST(ROUND(AVG(COALESCE(tokens_cache_lecture, 0))) AS INTEGER) AS cacheLectureMoyen,
          CAST(ROUND(AVG(COALESCE(tokens_sortie, 0))) AS INTEGER) AS sortieMoyenne
         FROM appels_ia WHERE substr(motif, 1, length(?)) = ? GROUP BY etape ORDER BY MIN(id)`,
      )
      .all(prefixe, prefixe, prefixe) as unknown as BilanEtape[];
    return { ...l, totalEntree: l.entree + l.cacheCreation + l.cacheLecture, parModele, parEtape };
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
