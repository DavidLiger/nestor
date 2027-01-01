import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { creerApp } from '../../src/server/app.js';
import { Etat } from '../../src/server/etat.js';
import { tokensVides, type FournisseurIA } from '../../src/server/ia/types.js';
import { identifiantSuivant } from '../../src/server/lots/demande.js';
import type { EntreeLot } from '../../src/server/lots/machine.js';
import { FileTaches } from '../../src/server/moteur/file.js';
import { lirePlanMaitre } from '../../src/server/projets/formats.js';

const temporaires: string[] = [];
afterAll(async () => {
  for (const d of temporaires) await fs.promises.rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}, 60_000);

const PLAN = "phases:\n  - id: '1'\n    titre: Lots\n    lots:\n      - { id: BAS-01, titre: Premier, module: BAS, etat: valide }\n      - { id: BAS-06b, titre: Second, module: BAS, etat: a-venir, contenu: Deux }\n";

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

function preparer(maitre = '') {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-api-plan-'));
  temporaires.push(racine);
  const [donnees, origine, depot] = ['donnees', 'origine.git', 'projet'].map((x) => path.join(racine, x)) as [string, string, string];
  fs.mkdirSync(donnees);
  git(racine, 'init', '-q', '--bare', '-b', 'main', origine);
  git(racine, 'clone', '-q', origine, depot);
  const fichiers = {
    'projet.yaml': `nom: Essai\n${maitre}capacites: { interface: aucune, donnees: aucune, plateformes: [windows], livraison: aucune, cibles: [node], taille: petite }\nprofils: [essai]\nia:\n  plan: { fournisseur: claude-cli, modele: sonnet }\n  code: { fournisseur: claude-cli, modele: sonnet }\n`,
    'modules.yaml': 'modules:\n  - id: BAS\n    titre: Module\n',
    'plan.yaml': PLAN,
    'CONSTITUTION.md': '# Constitution\n',
  };
  fs.mkdirSync(path.join(depot, '.nestor'));
  for (const [nom, contenu] of Object.entries(fichiers)) fs.writeFileSync(path.join(depot, '.nestor', nom), contenu);
  git(depot, 'config', 'user.name', 'Essai');
  git(depot, 'config', 'user.email', 'essai@example.test');
  git(depot, 'config', 'core.autocrlf', 'false');
  git(depot, 'config', 'commit.gpgsign', 'false');
  git(depot, 'add', '-A');
  git(depot, 'commit', '-q', '-m', 'depart');
  git(depot, 'push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(donnees, 'config.yaml'), `projets:\n  - id: essai\n    dossier: ${JSON.stringify(depot)}\n`);
  const ia: FournisseurIA = {
    nom: 'faux',
    appeler: async () => ({ texte: '```yaml\ntype: nouveau\nphase: 1\nmodule: BAS\ntitre: Trois\ncontenu: Faire trois\n```', tokens: tokensVides() }) as never,
  };
  const lances: EntreeLot[] = [];
  const file = new FileTaches(donnees);
  const { app } = creerApp({ donnees, dossierWeb: path.join(racine, 'web'), version: 'test', journal: () => {}, file, ia, lancer: (e) => lances.push(e) });
  const etat = new Etat(donnees);
  const cookie = `nestor_session=${etat.creerSession(3_600_000)}`;
  etat.fermer();
  const poster = (url: string, corps: unknown) => app.request(url, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  const lire = (url: string) => app.request(url, { headers: { cookie } });
  return { depot, origine, poster, lire, lances };
}

describe('API du plan', { timeout: 60_000 }, () => {
  it('demande : proposée sans rien écrire, puis ajoutée, commitée et poussée ; le lot ajouté se lance', async () => {
    const { depot, origine, poster, lire, lances } = preparer();
    const { proposition } = await (await poster('/api/projets/essai/plan/proposer', { demande: 'Faire trois' })).json();
    expect(proposition).toMatchObject({ type: 'nouveau-lot', lot: { id: 'BAS-07' } });
    expect(git(depot, 'status', '--porcelain')).toBe('');
    const r = await (await poster('/api/projets/essai/plan/ajouter', { proposition })).json();
    expect(r.lot).toBe('BAS-07');
    expect(git(origine, 'log', '-1', '--format=%s', 'main')).toBe('Plan : demande ajoutée (BAS-07)');
    expect(git(depot, 'status', '--porcelain')).toBe('');
    const v = await (await lire('/api/projets/essai/plan')).json();
    expect(v.phases[0].lots.at(-1)).toMatchObject({ id: 'BAS-07', etat: 'a-venir', lancable: true });
    const l = await poster('/api/projets/essai/lots/BAS-07/lancer', { demande: 'Faire trois' });
    expect([l.status, await l.json()]).toEqual([200, { tache: 1 }]);
    expect(lances).toEqual([{ projet: 'essai', lot: 'BAS-07', demande: 'Faire trois' }]);
  });

  it('autre lot choisi : ajout à son contenu ; reprise : lot avec son origine', async () => {
    const { depot, poster } = preparer();
    const proposition = { type: 'nouveau-lot', phase: '1', lot: { id: 'BAS-07', titre: 'T', module: 'BAS', contenu: 'Trois' } };
    expect((await poster('/api/projets/essai/plan/ajouter', { proposition, autreLot: 'BAS-06b' })).status).toBe(200);
    expect((await poster('/api/projets/essai/plan/reprise', { origine: 'BAS-01', demande: 'Corriger' })).status).toBe(200);
    const plan = lirePlanMaitre(fs.readFileSync(path.join(depot, '.nestor', 'plan.yaml'), 'utf8'), 'plan.yaml');
    expect(plan.phases[0]!.lots[1]!.contenu).toBe('Deux ; Trois');
    expect(plan.phases[0]!.lots[2]).toMatchObject({ id: 'BAS-07', type: 'reprise', origine: 'BAS-01' });
    expect(identifiantSuivant(plan, 'BAS')).toBe('BAS-08');
  });

  it('plan à document maître : lecture seule ; push refusé : copie remise en état', async () => {
    const maitre = preparer('plan_maitre: PLAN-LOTS.md\n');
    expect((await maitre.poster('/api/projets/essai/plan/proposer', { demande: 'x' })).status).toBe(409);
    const { depot, origine, poster } = preparer();
    fs.writeFileSync(path.join(origine, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const avant = git(depot, 'rev-parse', 'HEAD');
    expect((await poster('/api/projets/essai/plan/reprise', { origine: 'BAS-01', demande: 'x' })).status).toBe(500);
    expect(git(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(git(depot, 'status', '--porcelain')).toBe('');
  });
});
