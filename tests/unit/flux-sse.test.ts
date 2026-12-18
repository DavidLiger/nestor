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

function preparer() {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-flux-'));
  temporaires.push(racine);
  const donnees = path.join(racine, 'donnees');
  fs.mkdirSync(donnees, { recursive: true });
  fs.writeFileSync(path.join(donnees, 'config.yaml'), 'projets: []\n');
  const file = new FileTaches(donnees);
  const { app, fermer } = creerApp({ donnees, dossierWeb: path.join(racine, 'web'), version: 'test', journal: () => {}, file });
  const etat = new Etat(donnees);
  const jeton = etat.creerSession(3_600_000);
  etat.fermer();
  const ouvrir = async () => {
    const r = await app.request('/api/flux', { headers: { cookie: `nestor_session=${jeton}` } });
    const lecteur = r.body!.getReader();
    const decodeur = new TextDecoder();
    let texte = '';
    const jusqua = async (motif: RegExp, delaiMs = 8000): Promise<string> => {
      const fin = Date.now() + delaiMs;
      while (!motif.test(texte)) {
        const reste = fin - Date.now();
        if (reste <= 0) throw new Error(`Flux : « ${motif} » non reçu dans ${texte}`);
        const lu = await Promise.race([lecteur.read(), new Promise<null>((res) => setTimeout(() => res(null), reste))]);
        if (!lu || lu.done) throw new Error(`Flux : « ${motif} » non reçu dans ${texte}`);
        texte += decodeur.decode(lu.value, { stream: true });
      }
      return texte;
    };
    return { reponse: r, jusqua, annuler: () => lecteur.cancel() };
  };
  return { donnees, file, app, ouvrir, fin: () => { fermer(); file.fermer(); } };
}

const attendre = async (condition: () => boolean, delaiMs = 5000) => {
  const fin = Date.now() + delaiMs;
  while (!condition() && Date.now() < fin) await new Promise((r) => setTimeout(r, 50));
  return condition();
};

describe('flux SSE', { timeout: 60_000 }, () => {
  it('sans session : 401', async () => {
    const e = preparer();
    expect((await e.app.request('/api/flux')).status).toBe(401);
    e.fin();
  });

  it('événement à un changement de tâche du même processus, avec projet et lot', async () => {
    const e = preparer();
    const f = await e.ouvrir();
    expect(f.reponse.headers.get('content-type')).toContain('text/event-stream');
    await f.jusqua(/event: pret/);
    const id = e.file.ajouter('lot', 'preparer', { projet: 'essai', lot: 'L-01', demande: 'x' });
    const texte = await f.jusqua(/event: tache-creee/);
    expect(texte).toContain(`"tacheId":${id}`);
    expect(texte).toContain('"projet":"essai"');
    expect(texte).toContain('"lot":"L-01"');
    e.file.ouvrirPassage(id, 'plan', 'lot-plan', 'en-cours');
    await f.jusqua(/event: tache-changee/);
    await f.annuler();
    e.fin();
  });

  it('événement reçu quand une autre connexion à la base crée une tâche ou change son état', async () => {
    const e = preparer();
    const f = await e.ouvrir();
    await f.jusqua(/event: pret/);
    const autre = new FileTaches(e.donnees);
    const id = autre.ajouter('lot', 'preparer', { projet: 'essai', lot: 'L-02', demande: 'x' });
    await f.jusqua(/event: tache-creee/);
    autre.ouvrirPassage(id, 'valider-plan', 'attente', 'attente');
    const texte = await f.jusqua(/"etat":"attente"/);
    expect(texte).toContain('event: tache-changee');
    await f.annuler();
    autre.fermer();
    e.fin();
  });

  it("l'abonnement et la relecture s'arrêtent à la déconnexion du client", async () => {
    const e = preparer();
    const f = await e.ouvrir();
    await f.jusqua(/event: pret/);
    expect(e.file.bus.nombreAbonnes).toBe(1);
    expect(e.file.bus.relectureActive).toBe(true);
    await f.annuler();
    expect(await attendre(() => e.file.bus.nombreAbonnes === 0)).toBe(true);
    expect(e.file.bus.relectureActive).toBe(false);
    e.fin();
  });
});
