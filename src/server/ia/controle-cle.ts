import fs from 'node:fs';
import path from 'node:path';

export interface ResultatRecherche {
  lus: number;
  trouves: string[];
  illisibles: string[];
}

/** Cherche une valeur exacte (UTF-8 et UTF-16) dans tous les fichiers d'un dossier, sauf node_modules et .git. */
export function chercherValeur(dossier: string, valeur: string): ResultatRecherche {
  const motifs = [Buffer.from(valeur, 'utf8'), Buffer.from(valeur, 'utf16le')];
  const r: ResultatRecherche = { lus: 0, trouves: [], illisibles: [] };
  const parcourir = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && e.name !== '.git') parcourir(p);
      } else if (e.isFile() && !e.name.endsWith('-shm')) {
        try {
          const contenu = fs.readFileSync(p);
          r.lus++;
          if (motifs.some((m) => contenu.includes(m))) r.trouves.push(p);
        } catch {
          r.illisibles.push(p);
        }
      }
    }
  };
  parcourir(dossier);
  return r;
}
