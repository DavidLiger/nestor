import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schemaConfig } from '../../src/server/config.js';
import { Etat } from '../../src/server/etat.js';
import { chercherValeur } from '../../src/server/ia/controle-cle.js';
import { creerFournisseur } from '../../src/server/ia/fabrique.js';
import { avecJournal } from '../../src/server/ia/journal-appels.js';
import { FournisseurOpenAI, type OptionsOpenAI } from '../../src/server/ia/openai.js';
import { ErreurIA } from '../../src/server/ia/types.js';
import { declarerSecret } from '../../src/server/projets/secrets.js';

const CLE = 'cle-de-test-0123456789';
const fauxServeur = path.join(path.dirname(fileURLToPath(import.meta.url)), 'outils', 'faux-openai.mjs');
type Recu = { url?: string; autorisation?: string; corps: Record<string, any> };
let serveur: http.Server;
let adresse: string;
let donnees: string;
let recus: Recu[] = [];
let repondre: (rep: http.ServerResponse, recu: Recu) => void;

const json = (rep: http.ServerResponse, statut: number, corps: unknown) => rep.writeHead(statut, { 'content-type': 'application/json' }).end(JSON.stringify(corps));
const reponse = (contenu: unknown, arret = 'stop', usage: unknown = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 150, prompt_tokens_details: { cached_tokens: 40 } }) => ({
  model: 'modele-reel', choices: [{ message: { role: 'assistant', content: contenu }, finish_reason: arret }], usage,
});

beforeAll(async () => {
  donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-openai-'));
  serveur = http.createServer((req, rep) => {
    let t = '';
    req.on('data', (m) => (t += m));
    req.on('end', () => {
      const recu = { url: req.url, autorisation: req.headers.authorization, corps: JSON.parse(t) };
      recus.push(recu);
      repondre(rep, recu);
    });
  });
  await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
  adresse = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}/v1`;
});
afterAll(() => {
  serveur.close();
  fs.rmSync(donnees, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
beforeEach(() => {
  recus = [];
  repondre = (rep) => json(rep, 200, reponse('Paris.'));
});

const creer = (o: Partial<OptionsOpenAI> = {}) =>
  new FournisseurOpenAI({ nom: 'local', adresse, modeleParDefaut: 'qwen', contexte: 8192, sortieMax: 1024, delaiMs: 5000, ...o });
const erreurDe = (p: Promise<unknown>) => p.then(() => { throw new Error('erreur attendue'); }, (e) => e as ErreurIA);

describe('fournisseur compatible OpenAI (faux serveur)', () => {
  it('même format que Claude, tokens comptés (cache et réflexion compris), nom court traduit', async () => {
    const r = await creer({ modeles: { qwen: 'hf:x/qwen.gguf' }, parametres: { reasoning_effort: 'low' } }).appeler({ systeme: 'S', consigne: 'Q' });
    expect(r).toMatchObject({ texte: 'Paris.', fournisseur: 'local', modele: 'modele-reel', tokens: { entree: 60, cacheCreation: 0, cacheLecture: 40, sortie: 50, totalEntree: 100 } });
    expect(recus[0]).toMatchObject({
      url: '/v1/chat/completions', autorisation: undefined,
      corps: { model: 'hf:x/qwen.gguf', max_tokens: 1024, stream: false, reasoning_effort: 'low', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'Q' }] },
    });
  });

  it('réponse vide, coupée, sans usage ou illisible : erreur ; réflexion en tête retirée', async () => {
    for (const r of [reponse(''), reponse(null), reponse('début', 'length'), { ...reponse('x'), usage: undefined }]) {
      repondre = (rep) => json(rep, 200, r);
      expect((await erreurDe(creer().appeler({ consigne: 'x' }))).code).toBe('sortie');
    }
    repondre = (rep) => rep.end('<html>');
    expect((await erreurDe(creer().appeler({ consigne: 'x' }))).code).toBe('sortie');
    repondre = (rep) => json(rep, 200, reponse('<think>hum</think>\nParis.'));
    expect((await creer().appeler({ consigne: 'x' })).texte).toBe('Paris.');
  });

  it('texte trop long : refusé avant tout envoi ; délai dépassé', async () => {
    expect((await erreurDe(creer().appeler({ consigne: 'x'.repeat(40_000) }))).code).toBe('contexte');
    expect(recus).toHaveLength(0);
    repondre = () => {};
    expect((await erreurDe(creer().appeler({ consigne: 'x', delaiMs: 200 }))).code).toBe('delai');
  });

  it('clé : transmise, mauvaise clé refusée, absente des erreurs, de la base et des fichiers', async () => {
    const dossier = path.join(donnees, 'cle');
    const etat = new Etat(dossier);
    // Serveur indiscret : il répète la clé reçue dans son erreur.
    repondre = (rep, recu) =>
      recu.autorisation === `Bearer ${CLE}` ? json(rep, 200, reponse('OK')) : json(rep, 401, { error: { message: `clé refusée : ${recu.autorisation}` } });
    const avec = (valeur: string) => avecJournal(creer({ cle: 'nestor/essai', lireCle: async () => { declarerSecret(valeur); return valeur; } }), etat, 'qwen');
    expect((await avec(CLE).appeler({ consigne: 'x' })).texte).toBe('OK');
    const mauvaise = 'mauvaise-cle-987654321';
    const e = await erreurDe(avec(mauvaise).appeler({ consigne: 'x' }));
    expect(e.code).toBe('api');
    expect(e.message).toContain('401');
    expect(e.message).not.toContain(mauvaise);
    for (const c of [CLE, mauvaise]) expect(chercherValeur(dossier, c)).toMatchObject({ trouves: [], illisibles: [] });
    etat.fermer();
    // Le contrôle trouve bien une clé écrite.
    fs.writeFileSync(path.join(dossier, 'fuite.log'), `x ${CLE} y`);
    expect(chercherValeur(dossier, CLE).trouves).toHaveLength(1);
  });

  it('serveur arrêté : erreur claire sans commande ; lancé par sa commande, une seule fois pour deux appels', async () => {
    const libre = http.createServer();
    await new Promise<void>((r) => libre.listen(0, '127.0.0.1', r));
    const port = (libre.address() as AddressInfo).port;
    await new Promise((r) => libre.close(r));
    const a = `http://127.0.0.1:${port}/v1`;
    expect((await erreurDe(creer({ adresse: a }).appeler({ consigne: 'x' }))).message).toMatch(/ne répond pas/);
    const trace = path.join(donnees, 'lancements.txt');
    const f = creer({ adresse: a, commande: { executable: process.execPath, arguments: [fauxServeur, String(port), trace], attenteSecondes: 20 } });
    const rs = await Promise.all([f.appeler({ consigne: 'x' }), f.appeler({ consigne: 'y' })]);
    expect(rs.map((r) => r.texte)).toEqual(['lancé', 'lancé']);
    expect(fs.readFileSync(trace, 'utf8')).toBe('1');
    const mort = creer({ adresse: 'http://127.0.0.1:1/v1', commande: { executable: process.execPath, arguments: ['-e', 'process.exit(4)'], attenteSecondes: 20 } });
    expect((await erreurDe(mort.appeler({ consigne: 'x' }))).message).toMatch(/code 4/);
  });
});

describe('choix du fournisseur', () => {
  const base = () => ({ type: 'openai', adresse: `${adresse}/`, modeleParDefaut: 'qwen', contexte: 8192, sortieMax: 1024 });

  it('fournisseur nommé par la demande ; nom non déclaré refusé avant tout appel', async () => {
    const etat = new Etat(path.join(donnees, 'choix'));
    const ia = creerFournisseur(() => schemaConfig.parse({ ia: { fournisseurs: { local: base() } } }), donnees, etat);
    expect((await ia.appeler({ fournisseur: 'local', modele: 'qwen', consigne: 'x' })).fournisseur).toBe('local');
    expect(etat.derniersAppelsIA(1)[0]).toMatchObject({ fournisseur: 'local', tokensEntree: 60, tokensCacheLecture: 40, tokensSortie: 50, statut: 'ok' });
    const e = await erreurDe(ia.appeler({ fournisseur: 'absent', consigne: 'x' }));
    expect(e.code).toBe('config');
    expect(e.message).toMatch(/absent.*claude-cli, local/);
    expect(recus).toHaveLength(1);
    etat.fermer();
  });

  it('config.yaml : anciens réglages inchangés ; déclarations fausses refusées', () => {
    expect(schemaConfig.parse({}).ia).toMatchObject({ fournisseur: 'claude-cli', fournisseurs: {} });
    const refuse = (ia: unknown) => expect(schemaConfig.safeParse({ ia }).success).toBe(false);
    refuse({ fournisseur: 'absent' });
    refuse({ fournisseurs: { 'claude-cli': base() } });
    refuse({ fournisseurs: { local: { ...base(), sortieMax: 8192 } } });
    refuse({ fournisseurs: { local: { ...base(), adresse: 'http://moi:secret@serveur/v1' } } });
    refuse({ fournisseurs: { local: { ...base(), apiKey: 'x' } } });
  });
});
