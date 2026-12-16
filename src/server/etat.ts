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
}

/** État de Nestor (SQLite, <donnees>/etat/nestor.db) : sessions, journal des appels d'IA. */
export class Etat {
  private db: DatabaseSync;

  constructor(donnees: string) {
    const dossier = path.join(donnees, 'etat');
    fs.mkdirSync(dossier, { recursive: true });
    this.db = new DatabaseSync(path.join(dossier, 'nestor.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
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
    `);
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
          tokens_cache_creation, tokens_cache_lecture, tokens_sortie, cout_usd, erreur)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(a.debut, a.fournisseur, a.modeleDemande, a.modele, a.motif, a.statut, a.dureeMs, a.tokensEntree,
        a.tokensCacheCreation, a.tokensCacheLecture, a.tokensSortie, a.coutUsd, a.erreur);
  }

  /** Derniers appels d'IA, du plus récent au plus ancien. */
  derniersAppelsIA(limite = 20): AppelIA[] {
    return this.db
      .prepare(
        `SELECT debut, fournisseur, modele_demande AS modeleDemande, modele, motif, statut, duree_ms AS dureeMs,
          tokens_entree AS tokensEntree, tokens_cache_creation AS tokensCacheCreation,
          tokens_cache_lecture AS tokensCacheLecture, tokens_sortie AS tokensSortie, cout_usd AS coutUsd, erreur
         FROM appels_ia ORDER BY id DESC LIMIT ?`,
      )
      .all(limite) as unknown as AppelIA[];
  }

  fermer(): void {
    this.db.close();
  }
}
