/**
 * Écriture du plan depuis l'interface (L1-07d) : la copie principale est mise à jour (avance rapide seulement),
 * puis plan.yaml et PLAN.md seuls sont commités et poussés sur la branche principale. Un lot part de origin/HEAD :
 * un plan non poussé ne serait pas vu.
 */
import fs from 'node:fs';
import path from 'node:path';
import { git, gitOk } from '../patchs/git.js';

const FICHIERS = ['.nestor/plan.yaml', '.nestor/PLAN.md'];
const texte = async (depot: string, args: string[]) => (await gitOk(depot, args)).toString('utf8').trim();

/** Une écriture Git à la fois dans tout le serveur. */
let file: Promise<unknown> = Promise.resolve();
const aSonTour = <T>(f: () => Promise<T>): Promise<T> => {
  const r = file.then(f, f);
  file = r.catch(() => {});
  return r;
};

async function avancer(depot: string): Promise<string> {
  const branche = await texte(depot, ['symbolic-ref', '--short', 'HEAD']);
  const defaut = await git(depot, ['rev-parse', '--abbrev-ref', 'origin/HEAD']);
  const attendue = defaut.code === 0 ? defaut.sortie.toString('utf8').trim().replace(/^origin\//, '') : branche;
  if (branche !== attendue) throw new Error(`Copie principale sur « ${branche} » au lieu de « ${attendue} » : rien fait.`);
  await gitOk(depot, ['fetch', '-q', 'origin']);
  await gitOk(depot, ['merge', '--ff-only', '-q', `origin/${branche}`]);
  return branche;
}

export const mettreAJour = (depot: string): Promise<string> =>
  aSonTour(async () => {
    await avancer(depot);
    return texte(depot, ['log', '-1', '--format=%h %s']);
  });

/** « modifier » écrit plan.yaml et PLAN.md ; en cas d'échec, la copie revient à son état d'avant. */
export const ecrireSurMain = <T>(depot: string, message: (r: T) => string, modifier: () => T): Promise<{ resultat: T; commit: string }> =>
  aSonTour(async () => {
    if (await texte(depot, ['status', '--porcelain', '--', ...FICHIERS])) throw new Error('plan.yaml ou PLAN.md modifiés sans commit dans la copie principale : rien fait.');
    const branche = await avancer(depot);
    if ((await texte(depot, ['rev-list', '--count', `origin/${branche}..HEAD`])) !== '0') throw new Error('Commits non poussés dans la copie principale : rien fait.');
    const avant = await texte(depot, ['rev-parse', 'HEAD']);
    try {
      const resultat = modifier();
      await gitOk(depot, ['add', '--', ...FICHIERS]);
      await gitOk(depot, ['commit', '-q', '-m', message(resultat), '--', ...FICHIERS]);
      await gitOk(depot, ['push', '-q', 'origin', `HEAD:${branche}`]);
      return { resultat, commit: await texte(depot, ['rev-parse', '--short', 'HEAD']) };
    } catch (e) {
      await git(depot, ['reset', '-q', '--soft', avant]);
      // Fichier par fichier : PLAN.md peut ne pas exister avant.
      for (const f of FICHIERS) {
        await git(depot, ['reset', '-q', '--', f]);
        if ((await git(depot, ['cat-file', '-e', `${avant}:${f}`])).code === 0) await gitOk(depot, ['checkout', '-q', '--', f]);
        else fs.rmSync(path.join(depot, f), { force: true });
      }
      throw e;
    }
  });
