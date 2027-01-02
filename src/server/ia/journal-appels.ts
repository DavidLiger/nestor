import type { Etat } from '../etat.js';
import { masquerSecrets } from '../projets/secrets.js';
import { ErreurIA, tokensVides, type FournisseurIA } from './types.js';

export const ALERTE_VERSION = 'version-claude-code';

const versionDe = (details: Record<string, unknown> | undefined): string | null =>
  typeof details?.versionClaudeCode === 'string' && details.versionClaudeCode ? details.versionClaudeCode : null;

/**
 * Version de Claude Code changée depuis l'appel précédent : les options cachées (--system-prompt-file,
 * --max-turns) sont peut-être retirées ; alerte pour « À faire pour moi ».
 */
function controlerVersion(etat: Etat, version: string | null): void {
  if (!version) return;
  const precedente = etat.derniereVersionClaudeCode();
  if (precedente && precedente !== version) {
    etat.ajouterAlerte(ALERTE_VERSION, `Claude Code est passé de ${precedente} à ${version} : relancer npm run ia:essai`);
  }
}

/**
 * Enveloppe un fournisseur : chaque appel (réussi ou non) est inscrit dans la table appels_ia,
 * avec la version de Claude Code ; un changement de version enregistre une alerte.
 */
export function avecJournal(fournisseur: FournisseurIA, etat: Etat, modeleParDefaut: string): FournisseurIA {
  return {
    nom: fournisseur.nom,
    async appeler(demande) {
      const debut = Date.now();
      const modeleDemande = demande.modele ?? modeleParDefaut;
      const motif = demande.motif ?? '';
      try {
        const rep = await fournisseur.appeler(demande);
        const versionClaudeCode = versionDe(rep.details);
        controlerVersion(etat, versionClaudeCode);
        etat.journaliserAppelIA({
          debut, fournisseur: fournisseur.nom, modeleDemande, modele: rep.modele, motif, statut: 'ok',
          dureeMs: rep.dureeMs, tokensEntree: rep.tokens.entree, tokensCacheCreation: rep.tokens.cacheCreation,
          tokensCacheLecture: rep.tokens.cacheLecture, tokensSortie: rep.tokens.sortie, coutUsd: rep.coutUsd ?? null,
          erreur: null, versionClaudeCode,
        });
        return rep;
      } catch (err) {
        const e = err instanceof ErreurIA ? err : new ErreurIA('sortie', String(err));
        const t = e.partiel.tokens ?? tokensVides();
        const versionClaudeCode = versionDe(e.partiel.details);
        controlerVersion(etat, versionClaudeCode);
        etat.journaliserAppelIA({
          debut, fournisseur: fournisseur.nom, modeleDemande, modele: e.partiel.modele ?? modeleDemande, motif,
          statut: e.code === 'delai' ? 'delai' : 'erreur', dureeMs: e.partiel.dureeMs ?? Date.now() - debut,
          tokensEntree: t.entree, tokensCacheCreation: t.cacheCreation, tokensCacheLecture: t.cacheLecture,
          tokensSortie: t.sortie, coutUsd: e.partiel.coutUsd ?? null, erreur: masquerSecrets(`${e.code} : ${e.message}`).slice(0, 2000),
          versionClaudeCode,
        });
        throw e;
      }
    },
  };
}
