import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { creerApp } from '../../src/server/app.js';
import type { EvenementServeur } from '../../src/server/evenements.js';
import { Etat } from '../../src/server/etat.js';
import { annulerLotEtTache } from '../../src/server/lots/decisions.js';
import { adresseGitHub } from '../../src/server/lots/liens.js';
import { donneesInitiales, MACHINE_LOT } from '../../src/server/lots/machine.js';
import type { PlanLot } from '../../src/server/lots/plan.js';
import { FRISE_LOT, friseLot, HORS_FRISE } from '../../src/server/lots/vue.js';
import { FileTaches } from '../../src/server/moteur/file.js';
import { creerMoteurNestor } from '../../src/server/moteur/nestor.js';

const temporaires: string[] = [];
// Suppression asynchrone : Windows libère le dossier d'un « git » terminé quand la boucle d'événements tourne.
afterAll(async () => {
  for (const d of temporaires) await fs.promises.rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}, 60_000);

const PLAN: PlanLot = {
  specification: { objectif: 'Ajouter la ligne trois.', criteres: ['a.txt contient trois'] },
  fichiers: ['src/a.txt'],
  tests: [],
  dependances: [],
  taches: [{ titre: 'Ligne trois', fichiers: ['src/a.txt'] }],
  checklist: [
    { preparation: 'Rien', manipulation: 'Ouvrir src/a.txt', attendu: 'La ligne trois est là' },
    { preparation: 'Rien', manipulation: 'Relire src/a.txt', attendu: 'Toujours là' },
  ],
};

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
  '.nestor/modules.yaml': 'modules:\n  - id: M\n    titre: Module\n',
  '.nestor/plan.yaml': "phases:\n  - id: '1'\n    titre: Essai\n    lots:\n      - { id: L-01, titre: Premier lot, module: M, etat: a-venir }\n",
  '.nestor/CONSTITUTION.md': '# Constitution\n\n- Projet de test.\n',
};

function preparer() {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-api-lots-'));
  temporaires.push(racine);
  const donnees = path.join(racine, 'donnees');
  const depot = path.join(racine, 'projet');
  fs.mkdirSync(donnees, { recursive: true });
  for (const [chemin, contenu] of Object.entries(FICHIERS_PROJET)) {
    fs.mkdirSync(path.dirname(path.join(depot, chemin)), { recursive: true });
    fs.writeFileSync(path.join(depot, chemin), contenu);
  }
  fs.writeFileSync(path.join(donnees, 'config.yaml'), `projets:\n  - id: essai\n    dossier: ${JSON.stringify(depot)}\n`);
  // Moteur sans configuration (gestionnaires inertes) : il reçoit les décisions comme celui du serveur.
  const moteur = creerMoteurNestor(donnees);
  const annulations: string[] = [];
  const { app, fermer } = creerApp({
    donnees,
    dossierWeb: path.join(racine, 'web'),
    version: 'test',
    journal: () => {},
    file: moteur.file,
    decider: (id, oui, c, d) => moteur.decider(id, oui, c, d),
    annulerGit: async (c) => {
      annulations.push(c.lot);
      return [`retour arrière simulé de ${c.lot}`];
    },
  });
  const etat = new Etat(donnees);
  const jeton = etat.creerSession(3_600_000);
  etat.fermer();
  const cookie = `nestor_session=${jeton}`;
  const lire = (url: string) => app.request(url, { headers: { cookie } });
  const posterSansSession = (url: string) => app.request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const poster = (url: string, corps: unknown, type = 'application/json') =>
    app.request(url, { method: 'POST', headers: { cookie, 'content-type': type }, body: JSON.stringify(corps) });
  const file = moteur.file;
  /** Tâche de lot arrêtée sur une attente de David, avec un plan dans son contexte. */
  const enAttente = (etape: string) => {
    const id = file.ajouter('lot', 'plan', { projet: 'essai', lot: 'L-01', demande: 'Ajouter la ligne trois' });
    const p = file.ouvrirPassage(id, 'plan', 'lot-plan', 'en-cours');
    file.fermerPassage(p, 'ok', { statut: 'ok' }, { etape }, { ...donneesInitiales({ projet: 'essai', lot: 'L-01', demande: 'Ajouter la ligne trois' }), plan: PLAN, versionsPlan: 1 });
    file.ouvrirPassage(id, etape, 'attente', 'attente');
    return id;
  };
  return { donnees, file, lire, poster, posterSansSession, enAttente, annulations, fin: () => { fermer(); file.fermer(); } };
}

const URL_LOT = '/api/projets/essai/lots/L-01';

describe('API des lots (écran « Lot en cours »)', { timeout: 60_000 }, () => {
  it('frise : chaque étape de la machine de lot est dans la frise ou rattachée', () => {
    const dansFrise: string[] = FRISE_LOT.flatMap((f) => [...f.etapes]);
    for (const e of Object.keys(MACHINE_LOT.etapes)) expect(dansFrise.includes(e) || HORS_FRISE.includes(e), e).toBe(true);
    expect(friseLot(undefined).every((e) => e.etat === 'a-venir')).toBe(true);
  });

  it('vue du lot : frise réelle, question, plan, coût ; décision sans session refusée', async () => {
    const e = preparer();
    const id = e.enAttente('valider-plan');
    const v = (await (await e.lire(URL_LOT)).json()) as Record<string, any>;
    expect(v.tache).toMatchObject({ id, etat: 'attente', etape: 'valider-plan' });
    expect(v.question).toMatch(/Valider le plan/);
    expect(v.frise.map((f: { etat: string }) => f.etat)).toEqual(['fait', 'a-toi', 'a-venir', 'a-venir', 'a-venir', 'a-venir', 'a-venir', 'a-venir', 'a-venir']);
    expect(v.plan).toMatchObject({ version: 1, objectif: 'Ajouter la ligne trois.' });
    expect(v.cout).toMatchObject({ appels: 0 });
    expect(v.annulable).toBe(true);
    expect((await e.posterSansSession(`${URL_LOT}/decision`)).status).toBe(401);
    expect((await e.posterSansSession(`${URL_LOT}/annuler`)).status).toBe(401);
    const sans = await e.lire('/api/lots-en-cours');
    expect(((await sans.json()) as { lots: unknown[] }).lots).toEqual([expect.objectContaining({ projet: 'essai', lot: 'L-01', titre: 'Premier lot', etat: 'attente' })]);
    e.fin();
  });

  it('plan : non sans commentaire refusé, puis validé ; étape périmée : 409 ; corps non JSON : 400', async () => {
    const e = preparer();
    const id = e.enAttente('valider-plan');
    let r = await e.poster(`${URL_LOT}/decision`, { tache: id, etape: 'valider-plan', oui: false });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { erreur: string }).erreur).toContain('commentaire obligatoire');
    r = await e.poster(`${URL_LOT}/decision`, { tache: id, etape: 'checklist', oui: true });
    expect(r.status).toBe(409);
    r = await e.poster(`${URL_LOT}/decision`, { tache: id, etape: 'valider-plan', oui: true }, 'text/plain');
    expect(r.status).toBe(400);
    r = await e.poster(`${URL_LOT}/decision`, { tache: id, etape: 'valider-plan', oui: true, commentaire: 'Bon plan' });
    expect(r.status).toBe(200);
    expect(e.file.lire(id)).toMatchObject({ etat: 'en-file', etape: 'code' });
    expect(e.file.passages(id).at(-1)).toMatchObject({ etape: 'valider-plan', issue: 'oui', sortie: expect.objectContaining({ commentaire: 'Bon plan' }) });
    e.fin();
  });

  it('checklist ligne par ligne : KO sans commentaire refusé ; KO commenté → retour au code ; tout OK → fiche', async () => {
    const e = preparer();
    const a = e.enAttente('checklist');
    let r = await e.poster(`${URL_LOT}/decision`, { tache: a, etape: 'checklist', oui: false, checklist: [{ n: 1, ok: true }, { n: 2, ok: false }] });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { erreur: string }).erreur).toContain('KO sans commentaire');
    r = await e.poster(`${URL_LOT}/decision`, { tache: a, etape: 'checklist', oui: false, checklist: [{ n: 1, ok: true }, { n: 2, ok: false, commentaire: 'Disparue' }] });
    expect(r.status).toBe(200);
    expect(e.file.lire(a)).toMatchObject({ etat: 'en-file', etape: 'code' });
    expect((e.file.passages(a).at(-1)!.sortie as { details: unknown }).details).toEqual([
      { n: 1, ok: true, commentaire: '' },
      { n: 2, ok: false, commentaire: 'Disparue' },
    ]);
    e.file.abandonner(a, 'fin de l\'essai');

    const b = e.enAttente('checklist');
    r = await e.poster(`${URL_LOT}/decision`, { tache: b, etape: 'checklist', oui: true, checklist: [{ n: 1, ok: true }, { n: 2, ok: true }] });
    expect(r.status).toBe(200);
    expect(e.file.lire(b)).toMatchObject({ etat: 'en-file', etape: 'fiche' });
    const v = (await (await e.lire(URL_LOT)).json()) as { derniereChecklist: { ok: boolean; lignes: unknown[] } };
    expect(v.derniereChecklist).toMatchObject({ ok: true, lignes: [{ n: 1, ok: true }, { n: 2, ok: true }] });
    e.fin();
  });

  it('lot bloqué : reprendre avec consigne ; valider le lot', async () => {
    const e = preparer();
    const a = e.enAttente('bloque');
    let r = await e.poster(`${URL_LOT}/decision`, { tache: a, etape: 'bloque', oui: true, commentaire: 'Refais la tâche 1' });
    expect(r.status).toBe(200);
    expect(e.file.lire(a)).toMatchObject({ etat: 'en-file', etape: 'reprendre' });
    e.file.abandonner(a, 'fin de l\'essai');
    const b = e.enAttente('valider-lot');
    r = await e.poster(`${URL_LOT}/decision`, { tache: b, etape: 'valider-lot', oui: true });
    expect(r.status).toBe(200);
    expect(e.file.lire(b)).toMatchObject({ etat: 'en-file', etape: 'livrer' });
    e.fin();
  });

  it('annulation (ligne de commande, autre processus) : la tâche en attente est terminée, le flux du serveur le voit, plus rien à faire', async () => {
    const e = preparer();
    const id = e.enAttente('valider-plan');
    expect(((await (await e.lire('/api/attentes')).json()) as { attentes: unknown[] }).attentes).toHaveLength(1);
    // Écoute du serveur, comme le flux SSE : relecture de la base pour les changements d'un autre processus.
    const vus: EvenementServeur[] = [];
    const libere = e.file.bus.abonner((ev) => vus.push(ev));
    // « lot annuler » : sa propre connexion à la base, comme la ligne de commande.
    const cli = new FileTaches(e.donnees);
    const r = await annulerLotEtTache({ file: cli, contexte: { depot: '', donnees: e.donnees, projet: 'essai', lot: 'L-01' }, forge: null, annulerGit: async () => ['simulé'] });
    cli.fermer();
    expect(r.tache).toBe(id);
    e.file.bus.relire();
    expect(vus).toContainEqual(expect.objectContaining({ type: 'tache-changee', tacheId: id, etat: 'finie' }));
    libere();
    expect(((await (await e.lire('/api/attentes')).json()) as { attentes: unknown[] }).attentes).toEqual([]);
    e.fin();
  });

  it('annulation par l\'interface : refusée pendant que Nestor travaille, faite sinon', async () => {
    const e = preparer();
    const id = e.file.ajouter('lot', 'plan', { projet: 'essai', lot: 'L-01', demande: 'x' });
    e.file.ouvrirPassage(id, 'plan', 'lot-plan', 'en-cours');
    let r = await e.poster(`${URL_LOT}/annuler`, {});
    expect(r.status).toBe(409);
    expect(e.annulations).toEqual([]);
    e.file.abandonner(id, 'fin de l\'essai');
    const a = e.enAttente('checklist');
    r = await e.poster(`${URL_LOT}/annuler`, {});
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, tache: a });
    expect(e.annulations).toEqual(['L-01']);
    expect(e.file.lire(a)).toMatchObject({ etat: 'finie', issue: 'echec' });
    e.fin();
  });

  it('fiche : contenu du plan et liens ; patch absent sans commit ; lot inconnu refusé', async () => {
    const { lire } = preparer();
    const f = await (await lire('/api/projets/essai/lots/L-01/fiche')).json();
    expect(f).toMatchObject({ rubriques: {}, liens: { commit: null, demande: null } });
    const p = await (await lire('/api/projets/essai/lots/L-01/patch')).json();
    expect(p).toEqual({ source: null, texte: '', coupe: false });
    expect((await lire('/api/projets/essai/lots/L-99/fiche')).status).toBe(404);
  });

  it('adresse web du dépôt d\'après origin', () => {
    for (const o of ['https://github.com/a/b.git', 'git@github.com:a/b.git', 'https://github.com/a/b\n']) expect(adresseGitHub(o)).toBe('https://github.com/a/b');
    expect(adresseGitHub('D:/dev/depot')).toBeNull();
  });
});
