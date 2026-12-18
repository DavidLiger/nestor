import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { creerApp, nomCookie } from '../../src/server/app.js';
import { ecrireCleConfig } from '../../src/server/config.js';
import { hacherMotDePasse, verifierMotDePasse } from '../../src/server/motdepasse.js';

const MDP = 'mot-de-passe-de-test';
let donnees: string;
let app: ReturnType<typeof creerApp>;

beforeAll(async () => {
  donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-unit-'));
  ecrireCleConfig(donnees, 'motDePasse', await hacherMotDePasse(MDP));
  fs.mkdirSync(path.join(donnees, 'web'));
  app = creerApp({ donnees, dossierWeb: path.join(donnees, 'web'), version: 'test', journal: () => {} });
});

afterAll(() => {
  app.fermer();
  fs.rmSync(donnees, { recursive: true, force: true });
});

const connexion = (motDePasse: string) =>
  app.app.request('/api/connexion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ motDePasse }),
  });

describe('connexion', () => {
  it("cookie de session propre au port : l'instance d'essai n'écrase pas la session de l'instance en service", async () => {
    expect(nomCookie(4317)).toBe('nestor_session');
    expect(nomCookie(4319)).toBe('nestor_session_4319');
    const essai = creerApp({ donnees, dossierWeb: path.join(donnees, 'web'), version: 'test', journal: () => {}, cookie: nomCookie(4319) });
    const r = await essai.app.request('/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motDePasse: MDP }) });
    expect(r.headers.get('set-cookie')).toMatch(/^nestor_session_4319=/);
    essai.fermer();
  });

  it('le mot de passe est haché et vérifié', async () => {
    const empreinte = await hacherMotDePasse('abc');
    expect(empreinte).not.toContain('abc');
    expect(await verifierMotDePasse('abc', empreinte)).toBe(true);
    expect(await verifierMotDePasse('abd', empreinte)).toBe(false);
  });

  it("refuse l'état sans session, accepte après connexion, refuse après déconnexion", async () => {
    expect((await app.app.request('/api/etat')).status).toBe(401);
    expect((await connexion('mauvais')).status).toBe(401);

    const rep = await connexion(MDP);
    expect(rep.status).toBe(200);
    const cookie = rep.headers.get('set-cookie')!;
    expect(cookie).toMatch(/nestor_session=.+HttpOnly/i);
    const session = cookie.split(';')[0];

    const etat = await app.app.request('/api/etat', { headers: { Cookie: session } });
    expect(etat.status).toBe(200);
    expect(await etat.json()).toMatchObject({ nom: 'Nestor', enMarche: true });

    await app.app.request('/api/deconnexion', { method: 'POST', headers: { Cookie: session } });
    expect((await app.app.request('/api/etat', { headers: { Cookie: session } })).status).toBe(401);
  });
});
