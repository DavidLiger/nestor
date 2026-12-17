import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { commiterLot, ErreurLot, lignesAttribution, messageCommit } from '../../src/server/projets/git-lot.js';
import { masquerSecrets } from '../../src/server/projets/secrets.js';

const temporaires: string[] = [];
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const g = (d: string, ...args: string[]) => execFileSync('git', args, { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Dépôt temporaire avec un commit ; identité et signature fixées (la config globale de Windows ne compte pas). */
function depot(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-lot-'));
  temporaires.push(d);
  g(d, 'init', '-q', '-b', 'main');
  for (const [k, v] of Object.entries({ 'core.autocrlf': 'false', 'commit.gpgsign': 'false', 'user.name': 'Test', 'user.email': 'test@nestor' })) g(d, 'config', k, v);
  fs.writeFileSync(path.join(d, 'a.txt'), 'un\n');
  g(d, 'add', '-A');
  g(d, 'commit', '-q', '-m', 'base');
  return d;
}

const erreur = async (p: Promise<unknown>): Promise<ErreurLot> => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErreurLot) return e;
    throw e;
  }
  throw new Error('ErreurLot attendue');
};

describe("contrôle d'attribution des commits", { timeout: 30_000 }, () => {
  it("lignes d'attribution reconnues, message de Nestor propre", () => {
    const sale = [
      'L1-05 : titre',
      '',
      'Co-Authored-By: Claude <noreply@anthropic.com>',
      'co-authored-by:quelqu’un',
      'Claude-Session: https://claude.ai/x',
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
      'Generated with Claude',
    ].join('\n');
    expect(lignesAttribution(sale)).toHaveLength(5);
    expect(lignesAttribution(messageCommit('BAS-01', 'Commentaire de la salutation', ['src/salut.ts']))).toEqual([]);
  });

  it('commit propre : fait, message vérifié après le commit', async () => {
    const d = depot();
    fs.writeFileSync(path.join(d, 'a.txt'), 'deux\n');
    fs.writeFileSync(path.join(d, 'b.txt'), 'neuf\n');
    const r = await commiterLot(d, (f) => messageCommit('BAS-01', 'Essai', f));
    expect(r.fichiers).toEqual(['a.txt', 'b.txt']);
    expect(g(d, 'log', '-1', '--format=%B')).toBe('BAS-01 : Essai\n\nFichiers :\n- a.txt\n- b.txt');
    expect(g(d, 'status', '--porcelain')).toBe('');
  });

  it('message avec attribution : refusé avant tout commit', async () => {
    const d = depot();
    const avant = g(d, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(d, 'a.txt'), 'deux\n');
    const e = await erreur(commiterLot(d, () => 'Titre\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n'));
    expect(e.code).toBe('attribution');
    expect(g(d, 'rev-parse', 'HEAD')).toBe(avant);
  });

  it('attribution ajoutée par un hook : vue après le commit, commit défait, changements gardés', async () => {
    const d = depot();
    const avant = g(d, 'rev-parse', 'HEAD');
    g(d, 'config', 'core.hooksPath', path.join(d, '.git', 'hooks')); // indépendant d'un core.hooksPath global
    const hook = path.join(d, '.git', 'hooks', 'commit-msg');
    fs.writeFileSync(hook, '#!/bin/sh\nprintf "\\nCo-Authored-By: Robot <robot@exemple>\\n" >> "$1"\n');
    fs.chmodSync(hook, 0o755);
    fs.writeFileSync(path.join(d, 'a.txt'), 'deux\n');
    const e = await erreur(commiterLot(d, (f) => messageCommit('BAS-01', 'Essai', f)));
    expect(e.code).toBe('attribution');
    expect(e.message).toMatch(/défait.*Co-Authored-By: Robot/);
    expect(g(d, 'rev-parse', 'HEAD')).toBe(avant);
    expect(fs.readFileSync(path.join(d, 'a.txt'), 'utf8')).toBe('deux\n');
  });

  it('rien à commiter : erreur', async () => {
    expect((await erreur(commiterLot(depot(), () => 'x\n'))).code).toBe('rien');
  });

  it('jetons et identifiants masqués', () => {
    const t = masquerSecrets('push https://DavidLiger:ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@github.com/x.git, github_pat_11ABCDEFGHIJKLMNOPQRSTUV_xyz, Authorization: Bearer abc');
    expect(t).toBe('push https://***@github.com/x.git, ***, Authorization: ***');
  });
});
