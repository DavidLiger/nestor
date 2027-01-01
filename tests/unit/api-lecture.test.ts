import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { creerApp } from '../../src/server/app.js';
import { Etat } from '../../src/server/etat.js';
import { FileTaches } from '../../src/server/moteur/file.js';

const temporaires: string[] = [];
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const FICHIERS_PROJET: Record<string, string> = {
  'package.json': '{ "name": "essai" }\n',
  '.nestor/projet.yaml': [
    'nom: Projet de test',
    'capacites: { interface: aucune, donnees: aucune, plateformes: [windows], livraison: aucune, cibles: [node], taille: petite }',
    'profils: [essai]',
    'ia:',
    '  plan: { fournisseur: claude-cli, modele: opus }',
    '  code: { fournisseur: claude-cli, modele: sonnet }',
    '',
  ].join('\n'),
  '.nestor/modules.yaml': [
    'modules:',
    '  - id: M',
    '    titre: Module de test',
    '',
  ].join('\n'),
  '.nestor/plan.yaml': [
    'phases:',
    "  - id: '1'",
    '    titre: Essai',
    '    lots:',
    '      - { id: L-01, titre: Premier lot, module: M, etat: a-venir }',
    '      - { id: L-02, titre: Second lot, module: M, etat: a-venir }',
    '',
  ].join('\n'),
  '.nestor/CONSTITUTION.md': '# Constitution\n\n- Projet de test.\n',
};

function preparer() {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-lecture-'));
  temporaires.push(racine);
  const donnees = path.join(racine, 'donnees');
  const depot = path.join(racine, 'projet');
  fs.mkdirSync(donnees, { recursive: true });
  for (const [chemin, contenu] of Object.entries(FICHIERS_PROJET)) {
    fs.mkdirSync(path.dirname(path.join(depot, chemin)), { recursive: true });
    fs.writeFileSync(path.join(depot, chemin), contenu);
  }
  fs.writeFileSync(path.join(donnees, 'config.yaml'), `projets:\n  - id: essai\n    dossier: ${JSON.stringify(depot)}\n`);
  const file = new FileTaches(donnees);
  const { app, fermer } = creerApp({ donnees, dossierWeb: path.join(racine, 'web'), version: 'test', journal: () => {}, file });
  const etat = new Etat(donnees);
  const jeton = etat.creerSession(3_600_000);
  etat.fermer();
  const lire = (url: string, avecSession = true) => app.request(url, { headers: avecSession ? { cookie: `nestor_session=${jeton}` } : {} });
  const entree = (lot: string) => ({ projet: 'essai', lot, demande: 'x' });
  return { file, lire, entree, fin: () => { fermer(); file.fermer(); } };
}

describe("API de lecture", { timeout: 60_000 }, () => {
  it('sans session : 401 partout ; seulement des GET', async () => {
    const e = preparer();
    for (const url of ['/api/projets', '/api/projets/essai/lots', '/api/attentes', '/api/etat']) {
      expect((await e.lire(url, false)).status, url).toBe(401);
    }
    const r = await e.lire('/api/projets');
    expect(r.status).toBe(200);
    e.fin();
  });

  it('projets suivis et lots, avec l\'étape de la tâche du lot', async () => {
    const e = preparer();
    expect(await (await e.lire('/api/projets')).json()).toEqual({ projets: [{ id: 'essai', nom: 'Projet de test' }] });
    const id = e.file.ajouter('lot', 'preparer', e.entree('L-01'));
    e.file.ouvrirPassage(id, 'plan', 'lot-plan', 'en-cours');
    const corps = (await (await e.lire('/api/projets/essai/lots')).json()) as { lots: { id: string; etat: string; tache: { etape: string } | null }[] };
    expect(corps.lots.map((l) => l.id)).toEqual(['L-01', 'L-02']);
    expect(corps.lots[0]).toMatchObject({ etat: 'a-venir', tache: { id, etape: 'plan', etat: 'en-cours' } });
    expect(corps.lots[1].tache).toBeNull();
    e.fin();
  });

  it('projet inconnu : 404 en français', async () => {
    const e = preparer();
    const r = await e.lire('/api/projets/inconnu/lots');
    expect(r.status).toBe(404);
    expect(((await r.json()) as { erreur: string }).erreur).toContain('Projet inconnu');
    e.fin();
  });

  it('attentes : tâches en attente avec projet, lot et étape ; état : repos ou travail en cours', async () => {
    const e = preparer();
    expect(await (await e.lire('/api/attentes')).json()).toEqual({ attentes: [] });
    expect(await (await e.lire('/api/etat')).json()).toMatchObject({ auRepos: true, travail: null });

    const a = e.file.ajouter('lot', 'valider-plan', e.entree('L-01'));
    e.file.ouvrirPassage(a, 'valider-plan', 'attente', 'attente');
    const attentes = ((await (await e.lire('/api/attentes')).json()) as { attentes: Record<string, unknown>[] }).attentes;
    expect(attentes).toHaveLength(1);
    expect(attentes[0]).toMatchObject({ tacheId: a, projet: 'essai', lot: 'L-01', etape: 'valider-plan' });
    expect(await (await e.lire('/api/etat')).json()).toMatchObject({ auRepos: true });

    const b = e.file.ajouter('lot', 'plan', e.entree('L-02'));
    e.file.ouvrirPassage(b, 'plan', 'lot-plan', 'en-cours');
    expect(await (await e.lire('/api/etat')).json()).toMatchObject({ auRepos: false, travail: { tacheId: b, projet: 'essai', lot: 'L-02', etape: 'plan' } });

    e.file.terminerAttente(a, 'annulé');
    expect(await (await e.lire('/api/attentes')).json()).toEqual({ attentes: [] });
    e.fin();
  });

  it('aucun secret dans les réponses', async () => {
    const e = preparer();
    const texte = await (await e.lire('/api/etat')).text();
    expect(texte).not.toMatch(/motDePasse|jeton|cle/i);
    e.fin();
  });
});
