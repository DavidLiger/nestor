import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Etat } from '../../src/server/etat.js';
import { FournisseurClaudeCli } from '../../src/server/ia/claude-cli.js';
import { avecJournal } from '../../src/server/ia/journal-appels.js';
import { ErreurIA } from '../../src/server/ia/types.js';

const fauxClaude = path.join(path.dirname(fileURLToPath(import.meta.url)), 'outils', 'faux-claude.mjs');
let donnees: string;

beforeAll(() => {
  donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-ia-'));
});
afterAll(() => {
  // Windows : un faux claude arrêté par taskkill peut encore tenir le dossier quelques instants.
  fs.rmSync(donnees, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const fournisseur = (mode: string, delaiMs = 10000) =>
  new FournisseurClaudeCli({
    donnees,
    executable: process.execPath,
    argsAvant: [fauxClaude],
    modeleParDefaut: 'sonnet',
    delaiMs,
    env: { ...process.env, FAUX_CLAUDE_MODE: mode, ANTHROPIC_API_KEY: 'sk-ne-doit-pas-passer' },
  });

const erreurDe = async (p: Promise<unknown>): Promise<ErreurIA> => {
  try {
    await p;
  } catch (e) {
    return e as ErreurIA;
  }
  throw new Error("l'appel aurait dû échouer");
};

describe('fournisseur claude-cli (faux claude)', () => {
  it('envoie le texte par stdin, sans outil, dans le dossier neutre, et lit texte, tokens et modèle', async () => {
    const f = fournisseur('ok');
    const rep = await f.appeler({ consigne: 'Bonjour é ✓', modele: 'opus' });
    const vu = JSON.parse(rep.texte);
    expect(vu.entree).toBe('Bonjour é ✓');
    expect(fs.realpathSync(vu.cwd)).toBe(fs.realpathSync(f.dossierNeutre));
    expect(vu.cleApi).toBeNull();
    const a: string[] = vu.args;
    expect(a).toContain('-p');
    expect(a[a.indexOf('--output-format') + 1]).toBe('stream-json');
    expect(a[a.indexOf('--tools') + 1]).toBe('');
    expect(a[a.indexOf('--model') + 1]).toBe('opus');
    expect(a[a.indexOf('--max-turns') + 1]).toBe('1');
    for (const o of ['--verbose', '--strict-mcp-config', '--safe-mode', '--disable-slash-commands', '--no-session-persistence']) {
      expect(a).toContain(o);
    }
    const systeme = a[a.indexOf('--system-prompt-file') + 1];
    expect(fs.readFileSync(systeme, 'utf8')).toContain('aucun outil');
    expect(systeme.startsWith(f.dossierNeutre)).toBe(false);
    expect(rep).toMatchObject({
      fournisseur: 'claude-cli',
      modele: 'claude-faux-1',
      tokens: { entree: 12, cacheCreation: 100, cacheLecture: 3000, sortie: 7, totalEntree: 3112 },
      dureeApiMs: 42,
    });
    expect(rep.details).toMatchObject({ outils: [], mcp: [] });
    expect(fs.readdirSync(f.dossierNeutre)).toEqual([]);
  });

  it('ignore les lignes non JSON', async () => {
    const rep = await fournisseur('non-json').appeler({ consigne: 'x' });
    expect(JSON.parse(rep.texte).entree).toBe('x');
  });

  it('délai dépassé : processus arrêté, erreur « delai »', async () => {
    const debut = Date.now();
    const e = await erreurDe(fournisseur('lent', 800).appeler({ consigne: 'x' }));
    expect(e.code).toBe('delai');
    expect(Date.now() - debut).toBeLessThan(5000);
  });

  it('erreur rendue par claude : code « api », tokens conservés', async () => {
    const e = await erreurDe(fournisseur('erreur-api').appeler({ consigne: 'x' }));
    expect(e.code).toBe('api');
    expect(e.message).toContain('authentication_error');
    expect(e.partiel.tokens?.sortie).toBe(7);
  });

  it('outils exposés : appel refusé', async () => {
    const e = await erreurDe(fournisseur('outils').appeler({ consigne: 'x' }));
    expect(e.code).toBe('outils');
  });

  it('aucun résultat : code « sortie » avec le message de claude', async () => {
    const e = await erreurDe(fournisseur('sans-resultat').appeler({ consigne: 'x' }));
    expect(e.code).toBe('sortie');
    expect(e.message).toContain('unknown option');
  });

  it('fichier écrit dans le dossier neutre : code « fichiers »', async () => {
    const f = fournisseur('ecrit');
    const e = await erreurDe(f.appeler({ consigne: 'x' }));
    expect(e.code).toBe('fichiers');
    fs.rmSync(path.join(f.dossierNeutre, 'trace.txt'));
  });

  it('exécutable introuvable : code « executable »', async () => {
    const f = new FournisseurClaudeCli({ donnees, executable: 'nestor-claude-absent-xyz', modeleParDefaut: 'sonnet', delaiMs: 1000 });
    expect((await erreurDe(f.appeler({ consigne: 'x' }))).code).toBe('executable');
  });

  it('journal : chaque appel (réussi, en erreur, hors délai) est inscrit dans appels_ia', async () => {
    const etat = new Etat(donnees);
    await avecJournal(fournisseur('ok'), etat, 'sonnet').appeler({ consigne: 'x', motif: 'test-ok' });
    await erreurDe(avecJournal(fournisseur('erreur-api'), etat, 'sonnet').appeler({ consigne: 'x', motif: 'test-api' }));
    await erreurDe(avecJournal(fournisseur('lent', 500), etat, 'sonnet').appeler({ consigne: 'x', modele: 'haiku', motif: 'test-delai' }));
    const [delai, api, ok] = etat.derniersAppelsIA(3);
    expect(ok).toMatchObject({ fournisseur: 'claude-cli', modeleDemande: 'sonnet', modele: 'claude-faux-1', motif: 'test-ok', statut: 'ok', tokensEntree: 12, tokensSortie: 7, erreur: null });
    expect(api).toMatchObject({ statut: 'erreur', tokensSortie: 7 });
    expect(api.erreur).toMatch(/^api : /);
    expect(delai).toMatchObject({ statut: 'delai', modeleDemande: 'haiku' });
    expect(ok.dureeMs).toBeGreaterThan(0);
    etat.fermer();
  });
});
