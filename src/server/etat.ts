import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const hacher = (jeton: string) => createHash('sha256').update(jeton).digest('hex');

/** État de Nestor (SQLite, <donnees>/etat/nestor.db). Pour l'instant : les sessions. */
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

  fermer(): void {
    this.db.close();
  }
}
