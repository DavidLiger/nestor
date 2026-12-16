import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const N = 16384;
const R = 8;
const P = 1;
const LONGUEUR = 64;

function deriver(motDePasse: string, sel: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resoudre, rejeter) => {
    scrypt(motDePasse, sel, LONGUEUR, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (err, cle) =>
      err ? rejeter(err) : resoudre(cle),
    );
  });
}

/** Format : scrypt$N$r$p$sel(base64)$hash(base64) */
export async function hacherMotDePasse(motDePasse: string): Promise<string> {
  const sel = randomBytes(16);
  const cle = await deriver(motDePasse, sel, N, R, P);
  return ['scrypt', N, R, P, sel.toString('base64'), cle.toString('base64')].join('$');
}

export async function verifierMotDePasse(motDePasse: string, empreinte: string): Promise<boolean> {
  const parties = empreinte.split('$');
  if (parties.length !== 6 || parties[0] !== 'scrypt') return false;
  const [, n, r, p, sel, hash] = parties;
  const attendu = Buffer.from(hash, 'base64');
  const cle = await deriver(motDePasse, Buffer.from(sel, 'base64'), Number(n), Number(r), Number(p));
  return cle.length === attendu.length && timingSafeEqual(cle, attendu);
}
