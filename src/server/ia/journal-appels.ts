import type { Etat } from '../etat.js';
import { ErreurIA, tokensVides, type FournisseurIA } from './types.js';

/** Enveloppe un fournisseur : chaque appel (réussi ou non) est inscrit dans la table appels_ia. */
export function avecJournal(fournisseur: FournisseurIA, etat: Etat, modeleParDefaut: string): FournisseurIA {
  return {
    nom: fournisseur.nom,
    async appeler(demande) {
      const debut = Date.now();
      const modeleDemande = demande.modele ?? modeleParDefaut;
      const motif = demande.motif ?? '';
      try {
        const rep = await fournisseur.appeler(demande);
        etat.journaliserAppelIA({
          debut, fournisseur: fournisseur.nom, modeleDemande, modele: rep.modele, motif, statut: 'ok',
          dureeMs: rep.dureeMs, tokensEntree: rep.tokens.entree, tokensCacheCreation: rep.tokens.cacheCreation,
          tokensCacheLecture: rep.tokens.cacheLecture, tokensSortie: rep.tokens.sortie, coutUsd: rep.coutUsd ?? null,
          erreur: null,
        });
        return rep;
      } catch (err) {
        const e = err instanceof ErreurIA ? err : new ErreurIA('sortie', String(err));
        const t = e.partiel.tokens ?? tokensVides();
        etat.journaliserAppelIA({
          debut, fournisseur: fournisseur.nom, modeleDemande, modele: e.partiel.modele ?? modeleDemande, motif,
          statut: e.code === 'delai' ? 'delai' : 'erreur', dureeMs: e.partiel.dureeMs ?? Date.now() - debut,
          tokensEntree: t.entree, tokensCacheCreation: t.cacheCreation, tokensCacheLecture: t.cacheLecture,
          tokensSortie: t.sortie, coutUsd: e.partiel.coutUsd ?? null, erreur: `${e.code} : ${e.message}`.slice(0, 2000),
        });
        throw e;
      }
    },
  };
}
