import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Etat } from '../../src/server/etat.js';
import { FournisseurClaudeCli } from '../../src/server/ia/claude-cli.js';
import { ALERTE_VERSION, avecJournal } from '../../src/server/ia/journal-appels.js';

const fauxClaude = path.join(path.dirname(fileURLToPath(import.meta.url)), 'outils', 'faux-claude.mjs');
let donnees: string;

beforeAll(() => {
  donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-version-'));
});
afterAll(() => {
  fs.rmSync(donnees, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const appel = (etat: Etat, version: string, mode = 'ok') =>
  avecJournal(
    new FournisseurClaudeCli({
      donnees,
      executable: process.execPath,
      argsAvant: [fauxClaude],
      modeleParDefaut: 'sonnet',
      delaiMs: 10000,
      env: { ...process.env, FAUX_CLAUDE_MODE: mode, FAUX_CLAUDE_VERSION: version },
    }),
    etat,
    'sonnet',
  )
    .appeler({ consigne: 'x', motif: `version ${version}` })
    .catch(() => undefined);

describe('version de Claude Code (faux claude)', () => {
  it('relevée dans appels_ia ; alerte à chaque changement, une seule par changement', async () => {
    const etat = new Etat(donnees);
    await appel(etat, '2.1.347');
    await appel(etat, '2.1.347');
    expect(etat.alertesOuvertes()).toEqual([]);

    await appel(etat, '2.1.348');
    await appel(etat, '2.1.348', 'erreur-api'); // appel en erreur : version relevée aussi
    const versions = etat.derniersAppelsIA(4).map((a) => a.versionClaudeCode).reverse();
    expect(versions).toEqual(['2.1.347', '2.1.347', '2.1.348', '2.1.348']);
    const alertes = etat.alertesOuvertes();
    expect(alertes).toHaveLength(1);
    expect(alertes[0]).toMatchObject({ type: ALERTE_VERSION, message: 'Claude Code est passé de 2.1.347 à 2.1.348 : relancer npm run ia:essai' });

    await appel(etat, '2.1.349');
    expect(etat.alertesOuvertes().map((a) => a.message)).toEqual([
      'Claude Code est passé de 2.1.347 à 2.1.348 : relancer npm run ia:essai',
      'Claude Code est passé de 2.1.348 à 2.1.349 : relancer npm run ia:essai',
    ]);
    etat.marquerAlerteFaite(alertes[0].id);
    expect(etat.alertesOuvertes()).toHaveLength(1);
    etat.fermer();
  });

  it('base d\'avant L1-04 : colonne ajoutée sans perdre le journal', async () => {
    const ancienne = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-migration-'));
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.join(ancienne, 'etat'));
    const db = new DatabaseSync(path.join(ancienne, 'etat', 'nestor.db'));
    db.exec(`CREATE TABLE appels_ia (id INTEGER PRIMARY KEY AUTOINCREMENT, debut INTEGER NOT NULL, fournisseur TEXT NOT NULL,
      modele_demande TEXT NOT NULL, modele TEXT NOT NULL, motif TEXT NOT NULL, statut TEXT NOT NULL, duree_ms INTEGER NOT NULL,
      tokens_entree INTEGER NOT NULL, tokens_cache_creation INTEGER NOT NULL, tokens_cache_lecture INTEGER NOT NULL,
      tokens_sortie INTEGER NOT NULL, cout_usd REAL, erreur TEXT);
      INSERT INTO appels_ia (debut, fournisseur, modele_demande, modele, motif, statut, duree_ms, tokens_entree,
      tokens_cache_creation, tokens_cache_lecture, tokens_sortie) VALUES (1, 'claude-cli', 'sonnet', 'm', 'ancien', 'ok', 1, 1, 0, 0, 1);`);
    db.close();
    const etat = new Etat(ancienne);
    expect(etat.derniersAppelsIA()).toMatchObject([{ motif: 'ancien', versionClaudeCode: null }]);
    expect(etat.derniereVersionClaudeCode()).toBeNull();
    etat.fermer();
    fs.rmSync(ancienne, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
