/**
 * Nouvelle demande (L1-07d) : un appel IA propose sa place dans le plan (nouveau lot, ou ajout au contenu d'un
 * lot à venir). Nestor choisit l'identifiant et n'écrit rien avant l'accord de David.
 */
import YAML from 'yaml';
import { z } from 'zod';
import { lotsDuPlan, trouverLot, type PlanMaitre, type Proposition } from '../projets/plan-maitre.js';

export const SYSTEME_DEMANDE = [
  'Tu places une demande dans le plan d\'un projet. Tu réponds par un document YAML seul, sans texte autour.',
  'Soit un nouveau lot :',
  'type: nouveau',
  'phase: <identifiant de phase existant>',
  'module: <identifiant de module existant>',
  'titre: <titre court>',
  'contenu: <ce que le lot doit faire, sans rien ajouter à la demande>',
  'preuve: <comment vérifier que c\'est fait>',
  'Soit un ajout à un lot « a-venir » qui couvre déjà ce sujet :',
  'type: ajout',
  'lot: <identifiant du lot>',
  'ajout: <ce qui s\'ajoute à son contenu>',
].join('\n');

export function consigneDemande(plan: PlanMaitre, modules: { id: string; titre: string }[], demande: string): string {
  return [
    '## Modules',
    ...modules.map((m) => `- ${m.id} : ${m.titre}`),
    '## Plan',
    ...plan.phases.flatMap((p) => [
      `Phase ${p.id} : ${p.titre}`,
      ...p.lots.map((l) => `- ${l.id} [${l.module ?? '—'}, ${l.etat}] ${l.titre}${l.etat === 'a-venir' && l.contenu ? ` : ${l.contenu}` : ''}`),
    ]),
    '## Demande',
    demande,
  ].join('\n');
}

/** Identifiant suivant : préfixe du dernier lot numéroté du module, numéro le plus haut de ce préfixe + 1. */
export function identifiantSuivant(plan: PlanMaitre, module: string): string {
  const lots = lotsDuPlan(plan);
  const numero = /^(.*?[-_])(\d+)[a-z]?$/;
  const dernier = [...lots].reverse().find((l) => l.module === module && numero.test(l.id));
  const prefixe = dernier ? numero.exec(dernier.id)![1]! : `${module}-`;
  const vus = lots.flatMap((l) => {
    const m = numero.exec(l.id);
    return m && m[1] === prefixe ? [m[2]!] : [];
  });
  const largeur = Math.max(2, ...vus.map((n) => n.length));
  return `${prefixe}${String(Math.max(0, ...vus.map(Number)) + 1).padStart(largeur, '0')}`;
}

const champ = z.coerce.string().trim().min(1);
const schemaReponse = z.discriminatedUnion('type', [
  z.object({ type: z.literal('nouveau'), phase: champ, module: champ, titre: champ, contenu: champ, preuve: champ.optional() }),
  z.object({ type: z.literal('ajout'), lot: champ, ajout: champ }),
]);

export function ajoutAuContenu(plan: PlanMaitre, idLot: string, ajout: string): Proposition {
  const l = trouverLot(plan, idLot);
  if (!l || l.etat !== 'a-venir') throw new Error(`Lot ${idLot} : ajout possible à un lot à venir seulement`);
  const avant = l.contenu ?? '';
  return { type: 'champ', lot: idLot, champ: 'contenu', avant, apres: avant ? `${avant} ; ${ajout}` : ajout };
}

export function lireReponseDemande(reponse: string, plan: PlanMaitre, modules: { id: string }[]): Proposition {
  const yaml = reponse.replace(/^\s*```[a-z]*\n?|```\s*$/g, '');
  const r = schemaReponse.parse(YAML.parse(yaml));
  if (r.type === 'ajout') return ajoutAuContenu(plan, r.lot, r.ajout);
  if (!plan.phases.some((p) => p.id === r.phase)) throw new Error(`Phase ${r.phase} inconnue`);
  if (!modules.some((m) => m.id === r.module)) throw new Error(`Module ${r.module} inconnu`);
  return {
    type: 'nouveau-lot',
    phase: r.phase,
    lot: { id: identifiantSuivant(plan, r.module), titre: r.titre, module: r.module, contenu: r.contenu, ...(r.preuve ? { preuve: r.preuve } : {}) },
  };
}
