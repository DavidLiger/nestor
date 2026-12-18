import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { dossierDonnees } from '../../src/server/chemins.js';
import { ecarts, empreinteDonnees, TEMOIN } from './outils/garde-donnees.js';

const temporaires: string[] = [];
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('garde-fou des données réelles', () => {
  it('pendant les tests, les données de Nestor sont un dossier temporaire (témoin présent)', () => {
    expect(fs.existsSync(path.join(dossierDonnees(), TEMOIN))).toBe(true);
  });

  it("écriture dans les données : détectée (config, base, preuves) ; journal, worktrees et *-shm ignorés", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-garde-'));
    temporaires.push(d);
    for (const f of ['config.yaml', 'etat/nestor.db', 'etat/nestor.db-shm', 'logs/nestor.log', 'worktrees/p/L/a.txt', 'preuves/tache-1/a.txt']) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
      fs.writeFileSync(path.join(d, f), 'avant\n');
    }
    const avant = empreinteDonnees(d);
    for (const f of ['etat/nestor.db-shm', 'logs/nestor.log', 'worktrees/p/L/a.txt']) fs.appendFileSync(path.join(d, f), 'pendant\n');
    fs.writeFileSync(path.join(d, 'logs', 'autre.log'), 'x\n');
    expect(ecarts(avant, empreinteDonnees(d))).toEqual([]);

    fs.appendFileSync(path.join(d, 'etat', 'nestor.db'), 'écrit par un test\n');
    fs.writeFileSync(path.join(d, 'preuves', 'tache-1', 'b.txt'), 'x\n');
    fs.rmSync(path.join(d, 'config.yaml'));
    expect(ecarts(avant, empreinteDonnees(d))).toEqual(['config.yaml (supprimé)', 'etat/nestor.db (changé)', 'preuves/tache-1/b.txt (créé)']);
  });
});
