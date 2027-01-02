import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { lireSortieNvidiaSmi } from '../../src/server/gpu/memoire.js';
import { attentesGpu, detenteur, ErreurGpu, reglerGpu, reinitialiserGpu, utiliserGpu } from '../../src/server/gpu/verrou.js';
import { Executeur } from '../../src/server/moteur/commandes.js';

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-gpu-'));
afterAll(() => {
  reinitialiserGpu();
  fs.rmSync(dossier, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Port libre : jamais celui d'un Nestor en service. */
const portLibre = () =>
  new Promise<number>((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => r(port));
    });
  });

let libre = 8000;
let journal: string[] = [];
beforeEach(async () => {
  libre = 8000;
  journal = [];
  reinitialiserGpu();
  reglerGpu({ port: await portLibre(), essaiVerrouMs: 10, essaiMemoireMs: 10, lireMemoire: async () => libre, journal: (_n, m) => journal.push(m) });
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('verrou GPU', () => {
  it('sérialise deux travaux et signale l\'attente', async () => {
    const ordre: string[] = [];
    let finirA!: () => void;
    const a = utiliserGpu({ libelle: 'A' }, async () => {
      ordre.push('début A');
      await new Promise<void>((r) => (finirA = r));
      ordre.push('fin A');
    });
    await pause(30);
    const b = utiliserGpu({ libelle: 'B' }, async () => void ordre.push('début B'));
    await pause(60);
    expect(await detenteur()).toBe('A');
    expect(attentesGpu()).toMatchObject([{ libelle: 'B', motif: 'verrou', par: 'A' }]);
    finirA();
    await Promise.all([a, b]);
    expect(ordre).toEqual(['début A', 'fin A', 'début B']);
    expect(attentesGpu()).toEqual([]);
    expect(await detenteur()).toBeUndefined();
    expect(journal.filter((l) => l.includes('attend'))).toHaveLength(1);
  });

  it('rend la carte même si le travail échoue', async () => {
    await expect(utiliserGpu({ libelle: 'A' }, async () => Promise.reject(new Error('raté')))).rejects.toThrow('raté');
    await expect(utiliserGpu({ libelle: 'B' }, async () => 2)).resolves.toBe(2);
  });

  it('attend la mémoire sans tenir le verrou, puis passe', async () => {
    libre = 1000;
    let fait = false;
    const a = utiliserGpu({ libelle: 'rendu', vramMinMo: 4000 }, async () => void (fait = true));
    await pause(50);
    expect(attentesGpu()).toMatchObject([{ motif: 'memoire', libreMo: 1000, requisMo: 4000 }]);
    // Un travail sans seuil (modèle déjà chargé) n'est pas bloqué par celui qui attend la mémoire.
    await utiliserGpu({ libelle: 'modèle' }, async () => {});
    expect(fait).toBe(false);
    libre = 7000;
    await a;
    expect(fait).toBe(true);
  });

  it('abandonne après l\'attente maximale, sans lancer le travail', async () => {
    libre = 1000;
    reglerGpu({ attenteMaxMs: () => 40 });
    let fait = false;
    await expect(utiliserGpu({ libelle: 'A', vramMinMo: 4000 }, async () => void (fait = true))).rejects.toThrow(ErreurGpu);
    expect(fait).toBe(false);
    expect(attentesGpu()).toEqual([]);
  });

  it('nvidia-smi illisible : refus avec un seuil, passage sans', async () => {
    reglerGpu({ lireMemoire: async () => Promise.reject(new Error('absent')) });
    await expect(utiliserGpu({ libelle: 'A' }, async () => 1)).resolves.toBe(1);
    await expect(utiliserGpu({ libelle: 'B', vramMinMo: 1 }, async () => 1)).rejects.toThrow('illisible');
    expect(await detenteur()).toBeUndefined();
  });

  it('lit la sortie de nvidia-smi', () => {
    expect(lireSortieNvidiaSmi('7071\r\n')).toBe(7071);
    expect(() => lireSortieNvidiaSmi('[N/A]')).toThrow();
  });

  it('une commande « gpu » attend la carte', async () => {
    const ex = new Executeur({ rendu: { executable: process.execPath, args: ['-e', ''], dossier, delaiSecondes: 30, gpu: true } });
    let finir!: () => void;
    const a = utiliserGpu({ libelle: 'modèle' }, () => new Promise<void>((r) => (finir = r)));
    await pause(30);
    const commande = ex.executer('rendu', path.join(dossier, 'preuves'));
    await pause(60);
    expect(attentesGpu()).toMatchObject([{ libelle: 'commande « rendu »', par: 'modèle' }]);
    const liberation = Date.now();
    finir();
    await a;
    const r = await commande;
    expect(r.statut).toBe('ok');
    expect(r.debut).toBeGreaterThanOrEqual(liberation);
  });
});
