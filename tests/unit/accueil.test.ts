import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { routesAccueil } from '../../src/server/api/accueil.js';
import { lireConfig } from '../../src/server/config.js';
import { avancementDe, etatLot, phasesDe, type LotSuivi } from '../../src/server/lots/accueil.js';
import { FileTaches, type Tache } from '../../src/server/moteur/file.js';

const temporaires: string[] = [];
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const lot = (id: string, etat: string, type = 'nouveau'): LotSuivi => ({ id, titre: id, type, etat });
const points = (lots: LotSuivi[], actif?: LotSuivi) => phasesDe(lots, actif).map((p) => p.etat);

describe('phase et avancement, d’après les lots', () => {
  it('quatre points', () => {
    expect(points([])).toEqual(['courante', 'a-venir', 'a-venir', 'a-venir']);
    expect(points([lot('A', 'a-venir')])).toEqual(['courante', 'a-venir', 'a-venir', 'a-venir']);
    expect(points([lot('A', 'valide'), lot('B', 'a-venir')])).toEqual(['faite', 'courante', 'a-venir', 'a-venir']);
    const teste = lot('B', 'a-tester');
    expect(points([lot('A', 'valide'), teste], teste)).toEqual(['faite', 'faite', 'courante', 'a-venir']);
    expect(points([lot('A', 'valide')])).toEqual(['faite', 'faite', 'faite', 'courante']);
    expect(points([lot('A', 'livre')])).toEqual(['faite', 'faite', 'faite', 'faite']);
  });

  it('avancement : lots validés sur lots prévus', () => {
    expect(avancementDe([])).toEqual({ total: 0, valides: 0, aVenir: 0, pourcent: null });
    expect(avancementDe([lot('A', 'valide'), lot('B', 'livre'), lot('C', 'en-cours'), lot('D', 'a-venir')])).toEqual({ total: 4, valides: 2, aVenir: 1, pourcent: 50 });
  });

  it('lot réussi : validé tant que son dossier de travail existe (un lot annulé n’en a plus)', () => {
    const entree = { projet: 'p', lot: 'L-01', demande: 'x' };
    const t = { id: 1, machine: 'lot', etat: 'finie', issue: 'reussite', entree, contexte: { entree, worktree: 'w' } } as unknown as Tache;
    expect(etatLot('a-venir', t, () => true)).toBe('valide');
    expect(etatLot('a-venir', t, () => false)).toBe('a-venir');
    expect(etatLot('a-venir', undefined, () => true)).toBe('a-venir');
  });
});

describe("API de l'Accueil", { timeout: 60_000 }, () => {
  it('projets, attentes, travail, file et événements du jour', async () => {
    const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-accueil-'));
    temporaires.push(racine);
    const donnees = path.join(racine, 'donnees');
    const depot = path.join(racine, 'projet');
    fs.mkdirSync(path.join(depot, '.nestor'), { recursive: true });
    fs.mkdirSync(donnees, { recursive: true });
    const ecrire = (nom: string, lignes: string[]) => fs.writeFileSync(path.join(depot, '.nestor', nom), lignes.join('\n') + '\n');
    ecrire('projet.yaml', [
      'nom: Projet de test',
      'capacites: { interface: aucune, donnees: aucune, plateformes: [windows], livraison: aucune, cibles: [node], taille: petite }',
      'profils: [essai]',
      'ia:',
      '  plan: { fournisseur: claude-cli, modele: sonnet }',
      '  code: { fournisseur: claude-cli, modele: sonnet }',
    ]);
    ecrire('modules.yaml', [
      'modules:',
      '  - id: M',
      '    titre: Module de test',
    ]);
    ecrire('plan.yaml', [
      'phases:',
      "  - id: '1'",
      '    titre: Socle',
      '    lots:',
      '      - { id: L-01, titre: Premier lot, module: M, etat: valide }',
      '      - { id: L-02, titre: Second lot, module: M, etat: a-venir }',
      "  - id: '2'",
      '    titre: Suite',
      '    lots:',
      '      - { id: L-03, titre: Troisieme lot, module: M, etat: a-venir }',
      '      - { id: L-04, titre: Lot abandonne, etat: abandonne }',
    ]);
    ecrire('CONSTITUTION.md', ['# Constitution', '', '- Projet de test.']);
    fs.writeFileSync(path.join(donnees, 'config.yaml'), `projets:\n  - id: essai\n    dossier: ${JSON.stringify(depot)}\n`);

    const file = new FileTaches(donnees);
    const api = routesAccueil({ file, config: () => lireConfig(donnees), donnees });
    const lire = async () => (await (await api.request('/accueil')).json()) as Record<string, any>;
    const entree = (l: string) => ({ projet: 'essai', lot: l, demande: 'x' });

    const a = file.ajouter('lot', 'preparer', entree('L-02'));
    file.ouvrirPassage(a, 'valider-plan', 'attente', 'attente');
    const b = file.ajouter('lot', 'preparer', entree('L-03'));

    let v = await lire();
    expect(v.projets[0]).toMatchObject({ id: 'essai', nom: 'Projet de test', total: 3, valides: 1, aVenir: 0, pourcent: 33, lotActif: { id: 'L-02', mene: true } });
    expect(v.projets[0].phasePlan).toEqual({ id: '1', valides: 1, total: 2 });
    expect(v.attentes).toHaveLength(1);
    expect(v.attentes[0]).toMatchObject({ tacheId: a, lot: 'L-02', titre: 'Second lot', nomProjet: 'Projet de test', etape: 'valider-plan' });
    expect(v.travail).toBeNull();
    expect(v.suite.map((s: { lot: string }) => s.lot)).toEqual(['L-03']);
    expect(v.evenements.map((e: { texte: string }) => e.texte)).toEqual(['plan prêt, il attend ta validation']);

    const p = file.ouvrirPassage(b, 'preparer', 'lot-preparer', 'en-cours');
    expect((await lire()).travail).toMatchObject({ lot: 'L-03', etape: 'preparer' });
    file.fermerPassage(p, 'ok', {}, { etape: 'plan' });
    v = await lire();
    expect(v.evenements.map((e: { lot: string; texte: string }) => `${e.lot} ${e.texte}`)).toEqual(['L-03 lot lancé', 'L-02 plan prêt, il attend ta validation']);

    const demain = routesAccueil({ file, config: () => lireConfig(donnees), donnees, maintenant: () => Date.now() + 2 * 86_400_000 });
    expect(((await (await demain.request('/accueil')).json()) as { evenements: unknown[] }).evenements).toEqual([]);
    file.fermer();
  });
});
