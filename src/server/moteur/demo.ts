/**
 * Machine de démonstration du lot L1-04 : IA simulée → commande déclarée → attente d'une décision de David → fin.
 * Gardée à côté de la machine de lot (L1-06) pour la preuve de redémarrage (moteur:demo preuve).
 */
import path from 'node:path';
import { tokensVides, type FournisseurIA, type ReponseIA } from '../ia/types.js';
import type { DeclarationsCommandes } from './commandes.js';
import type { DefinitionMachine } from './machine.js';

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

/** Essai du verrou GPU (L2-02) : une commande « gpu » seule ; la variante « memoire » exige 4 000 Mio libres. */
const machineGpu = (nom: string, commande: string): DefinitionMachine => ({
  nom,
  depart: 'commande',
  etapes: {
    commande: { type: 'commande', commande, suite: { ok: 'fin-ok', echec: 'fin-echec' } },
    'fin-ok': { type: 'fin', issue: 'reussite' },
    'fin-echec': { type: 'fin', issue: 'echec' },
  },
});
export const MACHINE_DEMO_GPU = machineGpu('demo-gpu', 'demo-gpu');
export const MACHINE_DEMO_GPU_MEMOIRE = machineGpu('demo-gpu-memoire', 'demo-gpu-memoire');
export const VRAM_DEMO_MO = 4000;

export const DUREE_IA_DEMO_MS = 3000;
export const DUREE_COMMANDE_DEMO_S = 12;

// Une ligne par seconde pendant NESTOR_DEMO_DUREE secondes, puis code 0.
const SCRIPT_TRAVAIL =
  "const n=Number(process.env.NESTOR_DEMO_DUREE)||5;let i=0;" +
  "const t=setInterval(()=>{i++;console.log('travail '+i+'/'+n);if(i>=n)clearInterval(t);},1000);";

export function commandesDemo(donnees: string): DeclarationsCommandes {
  const travail = {
    executable: process.execPath,
    args: ['-e', SCRIPT_TRAVAIL],
    dossier: path.join(donnees, 'moteur-demo'),
    delaiSecondes: 120,
    env: { NESTOR_DEMO_DUREE: String(DUREE_COMMANDE_DEMO_S) },
  };
  return {
    'demo-travail': travail,
    'demo-gpu': { ...travail, gpu: true },
    'demo-gpu-memoire': { ...travail, gpu: true, vramMinMo: VRAM_DEMO_MO },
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
