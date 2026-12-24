import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const temporaires: string[] = [];
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("lanceur d'essai (essai-projet)", () => {
  it('argument entre guillemets avec des espaces : un seul argument, données d\'essai, dossier du lot', () => {
    const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-essai-projet-'));
    temporaires.push(racine);
    const reelles = path.join(racine, 'donnees');
    const essai = path.join(racine, 'essai');
    const dossier = path.join(reelles, 'worktrees', 'nestor', 'L-01');
    const cli = path.join(dossier, 'dist', 'server', 'cli');
    fs.mkdirSync(cli, { recursive: true });
    // Faux projet.js : rend ses arguments et NESTOR_DONNEES ; écrit un témoin dans son dossier de travail
    // (sous Windows, un chemin court du dossier temporaire ne se compare pas au chemin long).
    fs.writeFileSync(
      path.join(cli, 'projet.js'),
      "require('node:fs').writeFileSync('temoin.txt', 'ici');\nconsole.log(JSON.stringify({ args: process.argv.slice(2), donnees: process.env.NESTOR_DONNEES }));\n",
    );
    fs.writeFileSync(path.join(dossier, 'package.json'), '{ "type": "commonjs" }\n');
    const demande = "Ajoute l'option --verbeux, avec des espaces & un « et »";
    const r = spawnSync(process.execPath, ['scripts/essai-projet.mjs', reelles, essai, 'L-01', 'lot', 'lancer', 'bac-a-sable', 'BAS-01', '--demande', demande], {
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    const sortie = JSON.parse(r.stdout) as { args: string[]; donnees: string };
    expect(sortie.args).toEqual(['lot', 'lancer', 'bac-a-sable', 'BAS-01', '--demande', demande]);
    expect(sortie.donnees).toBe(essai);
    expect(fs.existsSync(path.join(dossier, 'temoin.txt'))).toBe(true);

    const absent = spawnSync(process.execPath, ['scripts/essai-projet.mjs', reelles, essai, 'L-99', 'lot', 'voir'], { encoding: 'utf8' });
    expect(absent.status).toBe(2);
    expect(absent.stderr).toContain('absent');
  });
});
