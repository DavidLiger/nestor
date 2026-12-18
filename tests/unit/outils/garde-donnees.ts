/**
 * Garde-fou des données réelles (vitest globalSetup) : aucun test de Nestor n'écrit dans les données de l'instance
 * en service (ni dans celles de l'instance d'essai qui lance les tests).
 *   - Données réelles surveillées : NESTOR_DONNEES (posée par les lanceurs .cmd et héritée par les commandes d'un lot)
 *     et le dossier « donnees » à côté du dépôt, s'ils existent.
 *   - Pendant les tests, NESTOR_DONNEES pointe vers un dossier temporaire neuf (hérité par les fichiers de tests et
 *     leurs processus) : un test qui oublie de donner son dossier écrit là, jamais dans les données réelles.
 *   - À la fin : empreinte (chemin, taille, date) des données réelles comparée à celle du début ; un écart fait
 *     échouer la commande de tests.
 * Hors empreinte : logs/ (journal de l'instance qui tourne), worktrees/ (les tests d'un lot y tournent),
 * fichiers *-shm de SQLite (changés par une simple lecture).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** Fichier témoin du dossier de données temporaire des tests. */
export const TEMOIN = 'donnees-de-test.txt';
const HORS_EMPREINTE = new Set(['logs', 'worktrees']);

/** Empreinte des données : une ligne par fichier (chemin relatif, taille, date), triée. */
export function empreinteDonnees(dossier: string): Map<string, string> {
  const r = new Map<string, string>();
  const parcourir = (d: string, rel: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const relE = rel ? `${rel}/${e.name}` : e.name;
      if (!rel && HORS_EMPREINTE.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) parcourir(p, relE);
      else if (!e.name.endsWith('-shm')) {
        const s = fs.statSync(p);
        r.set(relE, `${s.size}|${s.mtimeMs}`);
      }
    }
  };
  parcourir(dossier, '');
  return r;
}

/** Fichiers créés, changés ou supprimés entre deux empreintes. */
export function ecarts(avant: Map<string, string>, apres: Map<string, string>): string[] {
  const r: string[] = [];
  for (const [f, v] of apres) {
    if (!avant.has(f)) r.push(`${f} (créé)`);
    else if (avant.get(f) !== v) r.push(`${f} (changé)`);
  }
  for (const f of avant.keys()) if (!apres.has(f)) r.push(`${f} (supprimé)`);
  return r.sort();
}

export default function garde(): () => void {
  const surveilles = [...new Set([process.env.NESTOR_DONNEES, path.join(racine, '..', 'donnees')].filter((d): d is string => !!d).map((d) => path.resolve(d)))].filter(
    (d) => fs.existsSync(d) && fs.statSync(d).isDirectory(),
  );
  const avant = surveilles.map((d) => ({ d, e: empreinteDonnees(d) }));
  const temporaire = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-donnees-test-'));
  fs.writeFileSync(path.join(temporaire, TEMOIN), 'Données de Nestor pendant les tests (dossier temporaire).\n', 'utf8');
  process.env.NESTOR_DONNEES = temporaire;

  return () => {
    fs.rmSync(temporaire, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    const problemes = avant.flatMap(({ d, e }) => ecarts(e, empreinteDonnees(d)).map((x) => `${d} : ${x}`));
    if (problemes.length) {
      process.exitCode = 1;
      throw new Error(`GARDE-FOU : des tests ont écrit dans les données réelles de Nestor :\n${problemes.join('\n')}`);
    }
  };
}
