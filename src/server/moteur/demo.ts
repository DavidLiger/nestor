/**
 * Machine de démonstration du lot L1-04 (remplacée par la machine de lot réelle en L1-06) :
 * IA simulée → commande déclarée → attente d'une décision de David → fin.
 */
import fs from 'node:fs';
import path from 'node:path';
import { tokensVides, type FournisseurIA, type ReponseIA } from '../ia/types.js';
import type { Journal } from '../journal.js';
import { Executeur, type DeclarationsCommandes } from './commandes.js';
import { FileTaches } from './file.js';
import { gestionnaireCommande, gestionnaireIA } from './gestionnaires.js';
import type { DefinitionMachine } from './machine.js';
import { Moteur } from './moteur.js';

export const MACHINE_DEMO: DefinitionMachine = {
  nom: 'demo',
  depart: 'ia',
  etapes: {
    ia: { type: 'ia', consigne: 'Étape de démonstration : réponds OK.', suite: { ok: 'commande', echec: 'fin-echec' } },
    commande: { type: 'commande', commande: 'demo-travail', suite: { ok: 'decision', echec: 'fin-echec' } },
    decision: { type: 'attente', question: 'Valider la tâche de démonstration ?', suite: { oui: 'fin-ok', non: 'fin-refus' } },
    'fin-ok': { type: 'fin', issue: 'reussite' },
    'fin-refus': { type: 'fin', issue: 'echec' },
    'fin-echec': { type: 'fin', issue: 'echec' },
  },
};

export const DUREE_IA_DEMO_MS = 3000;
export const DUREE_COMMANDE_DEMO_S = 12;

// Une ligne par seconde pendant NESTOR_DEMO_DUREE secondes, puis code 0.
const SCRIPT_TRAVAIL =
  "const n=Number(process.env.NESTOR_DEMO_DUREE)||5;let i=0;" +
  "const t=setInterval(()=>{i++;console.log('travail '+i+'/'+n);if(i>=n)clearInterval(t);},1000);";

export function commandesDemo(donnees: string): DeclarationsCommandes {
  return {
    'demo-travail': {
      executable: process.execPath,
      args: ['-e', SCRIPT_TRAVAIL],
      dossier: path.join(donnees, 'moteur-demo'),
      delaiSecondes: 120,
      env: { NESTOR_DEMO_DUREE: String(DUREE_COMMANDE_DEMO_S) },
    },
  };
}

/** Fournisseur d'IA simulé : attend, puis rend un texte fixe. Aucun appel réel. */
export class FournisseurSimule implements FournisseurIA {
  readonly nom = 'simule';
  constructor(private readonly dureeMs = DUREE_IA_DEMO_MS) {}
  async appeler(): Promise<ReponseIA> {
    await new Promise((r) => setTimeout(r, this.dureeMs));
    return { texte: 'OK (réponse simulée)', fournisseur: this.nom, modele: 'simule', tokens: tokensVides(), dureeMs: this.dureeMs };
  }
}

/** Moteur de Nestor pour ce lot : machine de démonstration, IA simulée, commandes de démonstration. */
export function creerMoteurNestor(donnees: string, journal?: Journal): Moteur {
  fs.mkdirSync(path.join(donnees, 'moteur-demo'), { recursive: true });
  return new Moteur({
    file: new FileTaches(donnees),
    machines: [MACHINE_DEMO],
    gestionnaires: {
      ia: gestionnaireIA(new FournisseurSimule()),
      commande: gestionnaireCommande(new Executeur(commandesDemo(donnees))),
    },
    dossierPreuves: path.join(donnees, 'preuves'),
    journal,
  });
}
