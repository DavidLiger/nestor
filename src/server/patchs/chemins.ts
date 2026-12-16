import path from 'node:path';
import { ErreurPatch } from './git.js';

/**
 * Raison du refus d'un chemin, ou undefined s'il est acceptable.
 * Chemin relatif à la racine du dossier de travail, séparé par « / ». Refus absolu, que David ne peut pas lever :
 * absolu, « .. », .git, et les noms que Windows réinterprète (point ou espace final, deux-points, nom court GIT~1).
 */
export function raisonCheminInterdit(chemin: string): string | undefined {
  if (chemin === '') return 'chemin vide';
  if (chemin.includes('\0')) return 'caractère nul';
  if (chemin.includes('\\')) return 'barre oblique inverse (séparateur attendu : /)';
  if (chemin.startsWith('/') || /^[A-Za-z]:/.test(chemin)) return 'chemin absolu';
  if (chemin.startsWith('~')) return 'chemin absolu (~)';
  for (const s of chemin.split('/')) {
    if (s === '') return 'segment vide';
    if (s === '.' || s === '..') return 'sortie du dossier de travail (« . » ou « .. »)';
    if (s.toLowerCase().replace(/[. ]+$/, '') === '.git' || /^git~\d+$/i.test(s)) return 'dossier .git';
    if (/[. ]$/.test(s)) return 'nom terminé par un point ou une espace';
    if (s.includes(':')) return 'deux-points dans un nom';
  }
  return undefined;
}

/** Contrôle redondant : le chemin résolu reste sous la racine. */
export function dansDossier(racine: string, chemin: string): boolean {
  const r = path.resolve(racine);
  const p = path.resolve(r, chemin);
  return p.startsWith(r + path.sep);
}

export interface CheminRefuse {
  chemin: string;
  raison: string;
}

export function cheminsInterdits(racine: string, chemins: Iterable<string>): CheminRefuse[] {
  const refus: CheminRefuse[] = [];
  for (const chemin of new Set(chemins)) {
    const raison = raisonCheminInterdit(chemin) ?? (dansDossier(racine, chemin) ? undefined : 'sortie du dossier de travail');
    if (raison) refus.push({ chemin, raison });
  }
  return refus;
}

/** Liste de fichiers du plan : chaque chemin doit être acceptable, sinon erreur d'appel. */
export function verifierPlan(racine: string, plan: readonly string[]): Set<string> {
  const refus = cheminsInterdits(racine, plan);
  if (refus.length) throw new ErreurPatch('plan', `Chemin du plan refusé : ${refus.map((r) => `${r.chemin} (${r.raison})`).join(', ')}`);
  return new Set(plan);
}
