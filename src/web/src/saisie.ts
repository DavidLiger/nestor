/**
 * Saisies non envoyées : gardées par champ (changement d'onglet et rechargement compris, pour la durée de
 * l'onglet du navigateur). Tant qu'il en reste une, une nouvelle version de la web app ne recharge pas la
 * page ; elle est prise dès que tout est envoyé ou effacé.
 */
import { useCallback, useSyncExternalStore } from 'react';

const CLE = 'nestor.brouillons';

function lus(): [string, unknown][] {
  try {
    return Object.entries(JSON.parse(sessionStorage.getItem(CLE) ?? '{}') as Record<string, unknown>);
  } catch {
    return [];
  }
}

const brouillons = new Map<string, unknown>(lus());
let enAttente = false;
const abonnes = new Set<() => void>();
const abonner = (f: () => void) => {
  abonnes.add(f);
  return () => void abonnes.delete(f);
};

function noter(): void {
  try {
    sessionStorage.setItem(CLE, JSON.stringify(Object.fromEntries(brouillons)));
  } catch {
    // stockage indisponible : les saisies restent en mémoire
  }
  abonnes.forEach((f) => f());
  // Différé : un brouillon remplacé par un autre ne compte pas comme une fin de saisie.
  setTimeout(() => {
    if (enAttente && brouillons.size === 0) window.location.reload();
  }, 0);
}

const estVide = (v: unknown) => v === '' || (typeof v === 'object' && v !== null && Object.keys(v).length === 0);

/** Comme useState, gardé sous « cle ». « vide » doit être stable (chaîne, ou constante). */
export function useBrouillon<T>(cle: string, vide: T): [T, (v: T | ((avant: T) => T)) => void] {
  const valeur = useSyncExternalStore(abonner, () => (brouillons.has(cle) ? (brouillons.get(cle) as T) : vide));
  const changer = useCallback(
    (v: T | ((avant: T) => T)) => {
      const avant = brouillons.has(cle) ? (brouillons.get(cle) as T) : vide;
      const apres = typeof v === 'function' ? (v as (a: T) => T)(avant) : v;
      if (estVide(apres)) brouillons.delete(cle);
      else brouillons.set(cle, apres);
      noter();
    },
    [cle, vide],
  );
  return [valeur, changer];
}

/** Oublie les brouillons qui commencent par « prefixe », sauf ceux de « garde » (question dépassée). */
export function oublierBrouillons(prefixe: string, garde?: string): void {
  let change = false;
  for (const k of [...brouillons.keys()]) {
    if (k.startsWith(prefixe) && !(garde && k.startsWith(garde))) change = brouillons.delete(k);
  }
  if (change) noter();
}

/** Appelé par le service worker quand une nouvelle version a pris la main. */
export function demanderRechargement(): void {
  if (brouillons.size === 0) return window.location.reload();
  enAttente = true;
  abonnes.forEach((f) => f());
}

/** Vrai quand une nouvelle version attend la fin de la saisie. */
export const useVersionEnAttente = (): boolean => useSyncExternalStore(abonner, () => enAttente);
