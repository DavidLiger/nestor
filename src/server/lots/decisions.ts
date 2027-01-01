/**
 * Décisions de David sur un lot et annulation d'un lot, communes à la ligne de commande (lot decider, lot annuler)
 * et à l'interface (API des décisions, L1-07b1) : mêmes contrôles, mêmes effets.
 */
import type { FileTaches, Tache } from '../moteur/file.js';
import type { Forge } from '../projets/forge.js';
import { annulerLot, type ContexteLot } from '../projets/git-lot.js';
import { lireDonneesLot, NOM_MACHINE_LOT, problemesChecklist, terminerAttenteLot, type LigneChecklist } from './machine.js';

export type CodeErreurDecision = 'invalide' | 'pas-en-attente' | 'occupe';

export class ErreurDecision extends Error {
  constructor(
    readonly code: CodeErreurDecision,
    message: string,
  ) {
    super(message);
    this.name = 'ErreurDecision';
  }
}

/** Tâche la plus récente d'un lot (la file rend les tâches des plus récentes aux plus anciennes). */
export function tacheDuLot(file: FileTaches, projet: string, lot: string): Tache | undefined {
  return file.liste(1000).find((t) => {
    const e = t.entree as { projet?: string; lot?: string } | null;
    return t.machine === NOM_MACHINE_LOT && e?.projet === projet && e?.lot === lot;
  });
}

/**
 * Contrôle une décision sur la tâche d'un lot en attente ; rend les détails à donner au moteur
 * (checklist : une ligne par ligne du plan ; « oui » sans lignes : toutes OK).
 */
export function preparerDecision(t: Tache, oui: boolean, commentaire: string, lignes: LigneChecklist[] = []): LigneChecklist[] | undefined {
  // Les écarts se tranchent un par un (lot suivre, lot decider --ecart) : un « oui » global n'en tranche aucun.
  if (t.etat === 'attente' && t.etape === 'trancher' && oui) throw new ErreurDecision('invalide', 'Écarts de supervision : à trancher en ligne de commande (lot suivre)');
  if (t.etat !== 'attente') throw new ErreurDecision('pas-en-attente', `Tâche ${t.id} : pas en attente (${t.etat}, étape ${t.etape})`);
  let details: LigneChecklist[] | undefined;
  if (t.etape === 'checklist') {
    const d = lireDonneesLot(t);
    if (!d.plan) throw new ErreurDecision('invalide', 'Checklist : plan absent');
    details = lignes.length ? lignes : oui ? d.plan.checklist.map((_, i) => ({ n: i + 1, ok: true, commentaire: '' })) : [];
    const p = problemesChecklist(d.plan, details);
    if (p.length) throw new ErreurDecision('invalide', `Checklist : ${p.join(' ; ')}`);
    const tousOk = details.every((l) => l.ok);
    if (tousOk !== oui) throw new ErreurDecision('invalide', `Checklist : « ${oui ? 'oui' : 'non'} » ne va pas avec les lignes (${tousOk ? 'toutes OK' : 'au moins un KO'})`);
  } else if (lignes.length) throw new ErreurDecision('invalide', 'Lignes de checklist seulement pour la checklist');
  if (!oui && !commentaire.trim() && (t.etape === 'valider-plan' || t.etape === 'valider-lot')) throw new ErreurDecision('invalide', 'non : commentaire obligatoire');
  return details;
}

/** Écarts d'un lot tranchés depuis l'interface (mêmes contrôles que « lot decider --ecart »). */
export function preparerEcarts(t: Tache, oui: boolean, decisions: { id: string; accepte: boolean; motif: string }[]) {
  if (t.etat !== 'attente' || t.etape !== 'trancher') throw new ErreurDecision('pas-en-attente', `Tâche ${t.id} : aucun écart à trancher (étape ${t.etape})`);
  const connus = new Set((lireDonneesLot(t).supervision?.ecarts ?? []).map((e) => e.id));
  for (const x of decisions) {
    if (!connus.has(x.id)) throw new ErreurDecision('invalide', `Écart ${x.id} inconnu pour ce lot`);
    if (!x.accepte && !x.motif.trim()) throw new ErreurDecision('invalide', `Écart ${x.id} : motif obligatoire pour refuser`);
  }
  if (oui !== decisions.length > 0) throw new ErreurDecision('invalide', 'Écarts : « oui » avec au moins une décision, « non » sans aucune');
  return decisions;
}

export interface OptionsAnnulation {
  file: FileTaches;
  contexte: ContexteLot;
  forge: Forge | null;
  /** Retour arrière Git (remplaçable dans les tests). */
  annulerGit?: (c: ContexteLot, f: Forge | null) => Promise<string[]>;
}

/**
 * Annulation d'un lot : sa tâche en attente de David est terminée (elle ne compte plus dans « À faire pour moi »),
 * puis retour arrière Git (MR fermée, branches et dossier de travail retirés). Refusée pendant que Nestor travaille sur le lot.
 */
export async function annulerLotEtTache(o: OptionsAnnulation): Promise<{ tache?: number; etapes: string[] }> {
  const { projet, lot } = o.contexte;
  const t = tacheDuLot(o.file, projet, lot);
  if (t && (t.etat === 'en-cours' || t.etat === 'en-file'))
    throw new ErreurDecision('occupe', `Nestor travaille sur le lot ${lot} (tâche ${t.id}, étape « ${t.etape} ») : annulation possible quand il attend une décision`);
  const tache = terminerAttenteLot(o.file, projet, lot);
  const etapes = await (o.annulerGit ?? annulerLot)(o.contexte, o.forge);
  return { tache, etapes };
}
