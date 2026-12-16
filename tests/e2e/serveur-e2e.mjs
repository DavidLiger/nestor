// Lance le serveur construit (dist/) sur un dossier de données temporaire, avec un mot de passe de test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const donnees = path.join(os.tmpdir(), 'nestor-e2e');
fs.rmSync(donnees, { recursive: true, force: true });
process.env.NESTOR_DONNEES = donnees;

const { ecrireCleConfig } = await import('../../dist/server/config.js');
const { hacherMotDePasse } = await import('../../dist/server/motdepasse.js');
ecrireCleConfig(donnees, 'port', 4318);
ecrireCleConfig(donnees, 'motDePasse', await hacherMotDePasse('mot-de-passe-e2e'));

await import('../../dist/server/index.js');
