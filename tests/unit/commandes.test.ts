import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErreurCommande, Executeur } from '../../src/server/moteur/commandes.js';

let racine: string;
let preuves: string;

beforeAll(() => {
  racine = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-cmd-'));
  preuves = path.join(racine, 'preuves');
});
afterAll(() => {
  // Windows : un processus arrêté par taskkill peut encore tenir le dossier quelques instants.
  fs.rmSync(racine, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const node = (script: string, delaiSecondes = 20, env: Record<string, string> = {}) => ({
  executable: process.execPath,
  args: ['-e', script],
  dossier: racine,
  delaiSecondes,
  env,
});

const executeur = () =>
  new Executeur(
    {
      reussit: node("require('fs').writeFileSync('ici.txt', 'x'); console.log('bonjour é ✓ ' + process.env.NESTOR_TEST)", 20, { NESTOR_TEST: 'valeur' }),
      // exitCode plutôt que exit() : la sortie envoyée dans un tube n'est pas coupée.
      echoue: node("for (let i = 1; i <= 500; i++) console.log('ligne ' + i); console.error('erreur finale'); process.exitCode = 3"),
      lente: node('setInterval(() => {}, 1000)', 1),
    },
    { lignesMax: 60 },
  );

describe('exécuteur de commandes déclarées', () => {
  it('code retour 0 : statut ok, sortie et résultat enregistrés comme preuve, environnement déclaré', async () => {
    const r = await executeur().executer('reussit', preuves);
    expect(r).toMatchObject({ statut: 'ok', code: 0, texteIA: null });
    const sortie = fs.readFileSync(r.fichierSortie, 'utf8');
    expect(sortie).toContain('bonjour é ✓ valeur');
    // Dossier de travail : prouvé par le fichier écrit (jamais de comparaison de chemins, cf. noms courts Windows).
    expect(fs.existsSync(path.join(racine, 'ici.txt'))).toBe(true);
    const resultat = JSON.parse(fs.readFileSync(r.fichierResultat, 'utf8'));
    expect(resultat).toMatchObject({ id: 'reussit', statut: 'ok', code: 0, dossier: racine });
    expect(resultat.dureeMs).toBeGreaterThan(0);
  });

  it('code retour non nul : statut echec, fin de sortie limitée et texte prêt pour l\'IA', async () => {
    const r = await executeur().executer('echoue', preuves);
    expect(r).toMatchObject({ statut: 'echec', code: 3, lignesSortie: 501 });
    const lignes = r.finSortie.split('\n');
    expect(lignes).toHaveLength(60);
    expect(lignes[0]).toBe('ligne 442');
    expect(lignes[59]).toBe('erreur finale');
    expect(r.texteIA).toContain('« echoue » a échoué : code de sortie 3');
    expect(r.texteIA).toContain('60 dernières lignes sur 501');
    expect(r.texteIA).not.toContain('ligne 441\n');
    // La preuve complète garde tout.
    expect(fs.readFileSync(r.fichierSortie, 'utf8')).toContain('ligne 1\n');
  });

  it('délai dépassé : processus arrêté, statut delai', async () => {
    const debut = Date.now();
    const r = await executeur().executer('lente', preuves);
    expect(r).toMatchObject({ statut: 'delai', code: null });
    expect(Date.now() - debut).toBeLessThan(8000);
    expect(r.texteIA).toContain('délai dépassé (1 s)');
  });

  it('commande non déclarée : refusée, rien n\'est lancé', async () => {
    const e = executeur();
    for (const id of ['inconnue', 'constructor', 'node -e "process.exit(0)"']) {
      const err = await e.executer(id, preuves).catch((x) => x);
      expect(err).toBeInstanceOf(ErreurCommande);
      expect(err.code).toBe('non-declaree');
    }
    expect(fs.existsSync(path.join(preuves, 'inconnue.sortie.log'))).toBe(false);
  });

  it('déclaration invalide refusée (option inconnue, délai manquant)', () => {
    expect(() => new Executeur({ x: { ...node('1'), shell: true } as never })).toThrow(ErreurCommande);
    expect(() => new Executeur({ y: { executable: 'node', dossier: racine } as never })).toThrow(ErreurCommande);
  });
});
