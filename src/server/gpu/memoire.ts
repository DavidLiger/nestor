/** Mémoire vidéo libre de la première carte, en Mio, lue par nvidia-smi. */
import { execFile } from 'node:child_process';

export type LireMemoire = () => Promise<number>;

export function lireSortieNvidiaSmi(sortie: string): number {
  const n = Number(sortie.trim().split(/\r?\n/)[0]?.trim());
  if (!Number.isFinite(n) || n < 0) throw new Error(`réponse illisible de nvidia-smi : ${sortie.trim().slice(0, 200) || '(vide)'}`);
  return n;
}

export const lireMemoireLibre: LireMemoire = () =>
  new Promise((resoudre, rejeter) => {
    execFile('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeout: 10_000, windowsHide: true }, (err, sortie) => {
      if (err) return rejeter(new Error(`nvidia-smi impossible : ${err.message.split('\n')[0]}`));
      try {
        resoudre(lireSortieNvidiaSmi(String(sortie)));
      } catch (e) {
        rejeter(e);
      }
    });
  });
