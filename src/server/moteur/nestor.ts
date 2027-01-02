/**
 * Moteur de Nestor : machine de lot (L1-06) et machine de démonstration (L1-04), sur <donnees>/etat/nestor.db.
 * Le serveur (travailleur) reçoit la configuration : vrais gestionnaires. Les outils en ligne de commande
 * n'en reçoivent pas : ils ajoutent des tâches et donnent des décisions, sans jamais faire avancer la file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { lireConfig, type Config } from '../config.js';
import { Etat } from '../etat.js';
import { reglerGpu } from '../gpu/verrou.js';
import { creerFournisseur } from '../ia/fabrique.js';
import type { Journal } from '../journal.js';
import { gestionnairesLot, gestionnairesLotInertes, MACHINE_LOT } from '../lots/machine.js';
import { Executeur } from './commandes.js';
import { commandesDemo, FournisseurSimule, MACHINE_DEMO, MACHINE_DEMO_GPU, MACHINE_DEMO_GPU_MEMOIRE } from './demo.js';
import { FileTaches } from './file.js';
import { gestionnaireCommande, gestionnaireIA } from './gestionnaires.js';
import { Moteur } from './moteur.js';

export interface OptionsMoteurNestor {
  /** Présente : moteur du travailleur (serveur), avec les vrais gestionnaires de lot. */
  config?: Config;
  journal?: Journal;
}

export function creerMoteurNestor(donnees: string, o: OptionsMoteurNestor = {}): Moteur {
  fs.mkdirSync(path.join(donnees, 'moteur-demo'), { recursive: true });
  let lot = gestionnairesLotInertes();
  if (o.config) {
    const initiale = o.config;
    const etat = new Etat(donnees);
    // Relue à chaque étape et à chaque appel d'IA ; config.yaml devenu invalide : la dernière valide reste.
    const config = () => {
      try {
        return lireConfig(donnees);
      } catch {
        return initiale;
      }
    };
    reglerGpu({ attenteMaxMs: () => config().gpu.attenteMaxMinutes * 60_000, ...(o.journal ? { journal: o.journal } : {}) });
    lot = gestionnairesLot({
      donnees,
      ia: creerFournisseur(config, donnees, etat),
      etat,
      config,
      journal: o.journal,
    });
  }
  return new Moteur({
    file: new FileTaches(donnees),
    machines: [MACHINE_DEMO, MACHINE_DEMO_GPU, MACHINE_DEMO_GPU_MEMOIRE, MACHINE_LOT],
    gestionnaires: {
      ia: gestionnaireIA(new FournisseurSimule()),
      commande: gestionnaireCommande(new Executeur(commandesDemo(donnees))),
      ...lot,
    },
    dossierPreuves: path.join(donnees, 'preuves'),
    journal: o.journal,
  });
}
