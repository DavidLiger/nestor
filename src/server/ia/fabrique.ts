import type { Config } from '../config.js';
import type { Etat } from '../etat.js';
import { FournisseurClaudeCli } from './claude-cli.js';
import { avecJournal } from './journal-appels.js';
import type { FournisseurIA } from './types.js';

/** Fournisseur choisi dans config.yaml (clé ia), journalisé dans la base. */
export function creerFournisseur(config: Config, donnees: string, etat: Etat): FournisseurIA {
  const c = config.ia.claudeCli;
  const fournisseur = new FournisseurClaudeCli({
    donnees,
    executable: c.executable,
    modeleParDefaut: c.modeleParDefaut,
    delaiMs: c.delaiSecondes * 1000,
  });
  return avecJournal(fournisseur, etat, c.modeleParDefaut);
}
