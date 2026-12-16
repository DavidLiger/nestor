import fs from 'node:fs';
import path from 'node:path';
import { ErreurIA, type FournisseurIA } from '../ia/types.js';
import type { Executeur } from './commandes.js';
import type { Gestionnaire } from './moteur.js';

/**
 * Étape « ia » : { type: 'ia', consigne, modele?, suite: { ok, echec } }.
 * Appel sans mémoire : relancé tel quel après un redémarrage. Réponse écrite dans reponse.txt.
 */
export function gestionnaireIA(ia: FournisseurIA): Gestionnaire {
  return async ({ tache, etape, definition, dossierPreuves }) => {
    const consigne = definition.consigne;
    if (typeof consigne !== 'string' || !consigne) throw new Error(`Étape « ${etape} » : consigne manquante`);
    const modele = typeof definition.modele === 'string' ? definition.modele : undefined;
    try {
      const r = await ia.appeler({ consigne, modele, motif: `tâche ${tache.id} ${etape}` });
      fs.writeFileSync(path.join(dossierPreuves, 'reponse.txt'), r.texte, 'utf8');
      return { issue: 'ok', sortie: { modele: r.modele, dureeMs: r.dureeMs, sortieTokens: r.tokens.sortie } };
    } catch (err) {
      if (!(err instanceof ErreurIA)) throw err;
      return { issue: 'echec', sortie: { code: err.code, message: err.message } };
    }
  };
}

/**
 * Étape « commande » : { type: 'commande', commande: '<identifiant déclaré>', suite: { ok, echec } }.
 * Seul l'identifiant est lu ; une commande non déclarée lève une erreur (issue « erreur »).
 */
export function gestionnaireCommande(executeur: Executeur): Gestionnaire {
  return async ({ etape, definition, dossierPreuves }) => {
    const id = definition.commande;
    if (typeof id !== 'string') throw new Error(`Étape « ${etape} » : identifiant de commande manquant`);
    const r = await executeur.executer(id, dossierPreuves);
    return {
      issue: r.statut === 'ok' ? 'ok' : 'echec',
      sortie: { commande: id, statut: r.statut, code: r.code, dureeMs: r.dureeMs, texteIA: r.texteIA },
    };
  };
}
