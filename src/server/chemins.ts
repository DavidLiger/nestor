import path from 'node:path';
import { fileURLToPath } from 'node:url';

// src/server/chemins.ts ou dist/server/chemins.js : la racine du dépôt est deux niveaux plus haut.
const ici = path.dirname(fileURLToPath(import.meta.url));
export const racineDepot = path.resolve(ici, '..', '..');

/** Données de Nestor, hors dépôt : NESTOR_DONNEES, sinon le dossier « donnees » à côté du dépôt. */
export function dossierDonnees(): string {
  return path.resolve(process.env.NESTOR_DONNEES ?? path.join(racineDepot, '..', 'donnees'));
}

export const dossierWeb = path.join(racineDepot, 'dist', 'web');
