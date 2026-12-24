/**
 * Saisie en cours : tant qu'un formulaire contient du texte ou des réponses non envoyés, une nouvelle version
 * de la web app ne recharge pas la page ; elle est prise dès que la saisie est envoyée ou effacée.
 */
import { useEffect, useSyncExternalStore } from 'react';

let actives = 0;
let enAttente = false;
const abonnes = new Set<() => void>();
const prevenir = () => abonnes.forEach((f) => f());

/** Appelé par le service worker quand une nouvelle version a pris la main. */
export function demanderRechargement(): void {
  if (actives === 0) return window.location.reload();
  enAttente = true;
  prevenir();
}

export function useSaisie(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    actives++;
    return () => {
      actives--;
      // Différé : un formulaire remplacé par un autre ne compte pas comme une fin de saisie.
      setTimeout(() => {
        if (actives === 0 && enAttente) window.location.reload();
      }, 0);
    };
  }, [active]);
}

/** Vrai quand une nouvelle version attend la fin de la saisie. */
export const useVersionEnAttente = (): boolean =>
  useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => void abonnes.delete(f);
    },
    () => enAttente,
  );
