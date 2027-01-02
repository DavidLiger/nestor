import type { Config } from '../config.js';
import type { Etat } from '../etat.js';
import { FournisseurClaudeCli } from './claude-cli.js';
import { avecJournal } from './journal-appels.js';
import { FournisseurOpenAI } from './openai.js';
import { ErreurIA, type FournisseurIA } from './types.js';

/** Fournisseur déclaré dans config.yaml, journalisé dans la base. */
function fournisseurNomme(nom: string, config: Config, donnees: string, etat: Etat): FournisseurIA {
  if (nom === 'claude-cli') {
    const c = config.ia.claudeCli;
    const claude = new FournisseurClaudeCli({ donnees, executable: c.executable, modeleParDefaut: c.modeleParDefaut, delaiMs: c.delaiSecondes * 1000 });
    return avecJournal(claude, etat, c.modeleParDefaut);
  }
  const d = Object.hasOwn(config.ia.fournisseurs, nom) ? config.ia.fournisseurs[nom] : undefined;
  if (!d) {
    const connus = ['claude-cli', ...Object.keys(config.ia.fournisseurs)].join(', ');
    throw new ErreurIA('config', `Fournisseur d'IA « ${nom} » non déclaré dans config.yaml (ia.fournisseurs) ; déclarés : ${connus}`);
  }
  // Autre type d'API : son adaptateur se choisit ici, d'après d.type.
  return avecJournal(new FournisseurOpenAI({ ...d, nom, delaiMs: d.delaiSecondes * 1000 }), etat, d.modeleParDefaut);
}

/**
 * Aiguillage : chaque demande va au fournisseur qu'elle nomme (projet.yaml), sinon à celui de config.yaml (ia.fournisseur).
 * Une fonction en paramètre : config.yaml relue à chaque appel.
 */
export function creerFournisseur(config: Config | (() => Config), donnees: string, etat: Etat): FournisseurIA {
  const lire = typeof config === 'function' ? config : () => config;
  return {
    nom: lire().ia.fournisseur,
    async appeler(demande) {
      const c = lire();
      return fournisseurNomme(demande.fournisseur ?? c.ia.fournisseur, c, donnees, etat).appeler(demande);
    },
  };
}
