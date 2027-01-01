/** Action au clic : occupé pendant l'appel, message d'erreur, retour à la connexion si la session est finie. */
import { useCallback, useState } from 'react';
import { ErreurNonConnecte } from '../donnees';

export function useAction(onNonConnecte: () => void) {
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const echec = useCallback(
    (e: unknown) => {
      if (e instanceof ErreurNonConnecte) onNonConnecte();
      else setErreur(e instanceof Error ? e.message : String(e));
    },
    [onNonConnecte],
  );
  const agir = useCallback(
    async (f: () => Promise<unknown>) => {
      setOccupe(true);
      setErreur(null);
      try {
        await f();
      } catch (e) {
        echec(e);
      } finally {
        setOccupe(false);
      }
    },
    [echec],
  );
  return { occupe, erreur, agir, echec };
}
