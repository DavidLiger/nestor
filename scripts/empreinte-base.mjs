// Empreinte du contenu d'une base SQLite de Nestor, ouverte en lecture seule (rien n'est écrit, la base peut être
// ouverte par Nestor) : une ligne par table (lignes, sha256 du contenu trié par rowid), puis une empreinte globale.
//   node --disable-warning=ExperimentalWarning scripts/empreinte-base.mjs <fichier .db>
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const fichier = process.argv[2];
if (!fichier) {
  console.error('usage : node scripts/empreinte-base.mjs <fichier .db>');
  process.exitCode = 2;
} else {
  const db = new DatabaseSync(fichier, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000');
  const globale = createHash('sha256');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  for (const { name } of tables) {
    const h = createHash('sha256');
    let n = 0;
    for (const ligne of db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).iterate()) {
      h.update(JSON.stringify(ligne));
      h.update('\n');
      n++;
    }
    const e = h.digest('hex');
    globale.update(`${name}:${e}\n`);
    console.log(`${name} : ${n} ligne(s), ${e}`);
  }
  db.close();
  console.log(`empreinte globale : ${globale.digest('hex')}`);
}
