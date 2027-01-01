/**
 * Données de l'Accueil (L1-07b2) : avancement et phase de chaque projet d'après ses lots, attentes de David,
 * événements du jour d'après les passages du moteur. Fonctions pures, sans lecture de fichier ni de base.
 * Rien n'est estimé ni inventé.
 */
import type { Passage, Tache } from '../moteur/file.js';
import { lireDonneesLot, NOM_MACHINE_LOT } from './machine.js';

export const PHASES = ['Conception', 'Développement', 'Tests', 'Livraison'] as const;
export type EtatPhase = 'faite' | 'courante' | 'a-venir';

export interface LotSuivi {
  id: string;
  titre: string;
  type: string;
  etat: string;
  /** Phase du plan maître. */
  phase?: string;
}

const FAITS = ['valide', 'livre'];
const EN_TEST = ['a-tester', 'en-revue'];
const EN_ROUTE = ['en-cours', 'a-tester', 'en-revue', 'bloque'];

export const donneesDe = (t: Tache) => {
  if (t.machine !== NOM_MACHINE_LOT) return undefined;
  try {
    return lireDonneesLot(t);
  } catch {
    return undefined;
  }
};

/**
 * État réel d'un lot : celui de sa tâche tant qu'elle n'est pas finie (Nestor l'écrit dans le dossier de travail,
 * pas encore dans la copie principale) ; validé après une réussite tant que le dossier de travail existe
 * (un lot annulé n'en a plus) ; sinon celui de plan.yaml.
 */
export function etatLot(etatPlan: string, t: Tache | undefined, dossierPresent: (dossier: string) => boolean): string {
  const d = t && donneesDe(t);
  if (!t || !d) return etatPlan;
  if (t.etat !== 'finie') return d.etat ?? (etatPlan === 'a-venir' ? 'en-cours' : etatPlan);
  if (t.issue === 'reussite' && d.worktree && dossierPresent(d.worktree)) return etatPlan === 'livre' ? 'livre' : 'valide';
  return etatPlan;
}

/**
 * Phase sur 4 points, d'après les lots : aucun lot, ou aucun commencé : Conception ; tous validés : Livraison
 * (tous livrés : les 4 faites) ; lot actif à tester : Tests ; lot actif de conception : Conception ; sinon Développement.
 */
export function phasesDe(tous: LotSuivi[], actif: LotSuivi | undefined): { nom: string; etat: EtatPhase }[] {
  const lots = tous.filter((l) => l.etat !== 'abandonne');
  let courante: number;
  if (lots.length && lots.every((l) => l.etat === 'livre')) courante = PHASES.length;
  else if (lots.length && lots.every((l) => FAITS.includes(l.etat))) courante = 3;
  else if (actif) courante = actif.type === 'conception' ? 0 : EN_TEST.includes(actif.etat) ? 2 : 1;
  else courante = lots.some((l) => l.etat !== 'a-venir') ? 1 : 0;
  return PHASES.map((nom, i) => ({ nom, etat: i < courante ? 'faite' : i === courante ? 'courante' : 'a-venir' }));
}

/** Phase courante du plan : la première qui a un lot à faire (sinon la dernière), avec ses comptes. */
export function phasePlanDe(lots: LotSuivi[]): { id: string; valides: number; total: number } | null {
  const comptes = lots.filter((l) => l.etat !== 'abandonne');
  const courant = comptes.find((l) => !FAITS.includes(l.etat)) ?? comptes.at(-1);
  if (!courant?.phase) return null;
  const dela = comptes.filter((l) => l.phase === courant.phase);
  return { id: courant.phase, valides: dela.filter((l) => FAITS.includes(l.etat)).length, total: dela.length };
}

/** Les lots abandonnés ne comptent pas. */
export function avancementDe(tous: LotSuivi[]) {
  const lots = tous.filter((l) => l.etat !== 'abandonne');
  const valides = lots.filter((l) => FAITS.includes(l.etat)).length;
  return {
    total: lots.length,
    valides,
    aVenir: lots.filter((l) => l.etat === 'a-venir').length,
    pourcent: lots.length ? Math.round((valides * 100) / lots.length) : null,
  };
}

const PRIORITE: Record<string, number> = { attente: 0, 'en-cours': 1, 'en-file': 2 };

/** Lot actif : celui dont la tâche n'est pas finie (attente d'abord), sinon le premier lot en route. */
export function lotActif<L extends LotSuivi>(lots: L[], tacheDe: (lot: string) => Tache | undefined): L | undefined {
  const ouverts = lots
    .map((l) => ({ l, t: tacheDe(l.id) }))
    .filter((x) => x.t && x.t.etat !== 'finie')
    .sort((a, b) => PRIORITE[a.t!.etat]! - PRIORITE[b.t!.etat]! || a.t!.id - b.t!.id);
  return ouverts[0]?.l ?? lots.find((l) => EN_ROUTE.includes(l.etat));
}

export type TonEvenement = 'ok' | 'ko' | 'toi' | 'info';

export interface Evenement {
  texte: string;
  ton: TonEvenement;
}

const ATTENTES: Record<string, string> = {
  'valider-plan': 'plan prêt, il attend ta validation',
  checklist: 'à toi de tester',
  'hors-plan': 'fichiers hors du plan, ton autorisation est attendue',
  'valider-lot': 'il attend ta validation',
  trancher: 'écarts de supervision à trancher',
  bloque: 'lot bloqué',
};

const FINIS: Record<string, Record<string, [string, TonEvenement]>> = {
  preparer: { ok: ['lot lancé', 'info'] },
  plan: { ok: ['plan écrit', 'info'] },
  'valider-plan': { oui: ['plan validé par toi', 'ok'], non: ['nouveau plan demandé', 'toi'] },
  code: { ok: ['code écrit', 'info'] },
  'hors-plan': { oui: ['fichiers hors du plan autorisés', 'ok'], non: ['fichiers hors du plan refusés', 'toi'] },
  p0: { ok: ['build OK', 'ok'], echec: ['build en échec, je corrige', 'ko'] },
  p1: { ok: ['tests OK', 'ok'], echec: ['tests en échec, je corrige', 'ko'] },
  checklist: { oui: ['tes tests sont OK', 'ok'], non: ['au moins un de tes tests est KO', 'ko'] },
  fiche: { ok: ['fiche écrite', 'info'] },
  'valider-lot': { oui: ['lot validé par toi', 'ok'], non: ['lot refusé, retour au code', 'toi'] },
  supervision: { ok: ['supervision faite', 'info'], ecarts: ['supervision : écarts relevés', 'toi'] },
  trancher: {},
  appliquer: { ok: ['décisions sur les écarts notées', 'ok'] },
  livrer: { ok: ['commit, push et demande de fusion', 'ok'] },
  reprendre: {},
  'fin-abandon': { echec: ['lot abandonné', 'ko'] },
};

/** Ce qu'un passage de la machine de lot raconte à David ; null : rien à raconter (étape en cours, relance). */
export function evenementDe(p: Passage): Evenement | null {
  if (p.fin === null) return p.type === 'attente' && ATTENTES[p.etape] ? { texte: ATTENTES[p.etape]!, ton: p.etape === 'bloque' ? 'ko' : 'toi' } : null;
  if (p.issue === 'annule') return { texte: 'lot annulé', ton: 'ko' };
  if (p.issue === 'bloque') return { texte: 'lot bloqué', ton: 'ko' };
  const connu = FINIS[p.etape]?.[p.issue ?? ''];
  if (!connu) return null;
  const numero = p.etape === 'livrer' ? (p.sortie as { demande?: { numero?: number } } | null)?.demande?.numero : undefined;
  return { texte: numero ? `${connu[0]} #${numero}` : connu[0], ton: connu[1] };
}
