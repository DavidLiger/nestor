/**
 * Vue d'un lot pour l'interface (écran « Lot en cours », L1-07b1) et la ligne de commande :
 * frise des étapes de la machine de lot, passages résumés, données de la tâche utiles à David.
 * Lecture seule ; seules les vraies données de la tâche, jamais d'exemple.
 */
import type { Passage, Tache } from '../moteur/file.js';
import type { EtapeAttente } from '../moteur/machine.js';
import { texteProposition } from '../projets/plan-maitre.js';
import { masquerSecrets } from '../projets/secrets.js';
import { lireDonneesLot, MACHINE_LOT, type DonneesLot } from './machine.js';

/** Étapes de la frise, chacune regroupant des étapes de la machine de lot, dans l'ordre de la machine. */
export const FRISE_LOT = [
  { id: 'preparation', titre: 'Préparation', etapes: ['preparer'] },
  { id: 'plan', titre: 'Plan', etapes: ['plan', 'valider-plan'] },
  { id: 'code', titre: 'Code', etapes: ['code', 'hors-plan'] },
  { id: 'controles', titre: 'Contrôles', etapes: ['p0', 'p1'] },
  { id: 'tests', titre: 'Tes tests', etapes: ['checklist'] },
  { id: 'fiche', titre: 'Fiche', etapes: ['fiche'] },
  { id: 'supervision', titre: 'Supervision', etapes: ['supervision', 'trancher', 'appliquer'] },
  { id: 'validation', titre: 'Validation', etapes: ['valider-lot'] },
  { id: 'livraison', titre: 'Commit et MR', etapes: ['livrer'] },
] as const;

/** Étapes de la machine hors frise (elles se rattachent à une étape de la frise d'après le contexte). */
export const HORS_FRISE = ['bloque', 'reprendre', 'fin-ok', 'fin-abandon'];

export type EtatEtapeFrise = 'fait' | 'courant' | 'a-toi' | 'bloque' | 'arrete' | 'a-venir';

export interface EtapeFrise {
  id: string;
  titre: string;
  etat: EtatEtapeFrise;
}

const indexFrise = (etape: string | undefined) => FRISE_LOT.findIndex((f) => (f.etapes as readonly string[]).includes(etape ?? ''));

/** Frise du lot d'après sa tâche (absente : tout à venir). */
export function friseLot(t: Tache | undefined, passages: Passage[] = []): EtapeFrise[] {
  const avec = (courant: number, etat: EtatEtapeFrise) =>
    FRISE_LOT.map((f, i) => ({ id: f.id, titre: f.titre, etat: i < courant ? 'fait' : i === courant ? etat : 'a-venir' }) as EtapeFrise);
  if (!t) return avec(-1, 'a-venir');
  if (t.etape === 'fin-ok' || (t.etat === 'finie' && t.issue === 'reussite')) return avec(FRISE_LOT.length, 'fait');
  const d = lireDonneesLot(t);
  if (t.etape === 'bloque' || t.etape === 'reprendre') return avec(Math.max(0, indexFrise(d.blocage?.reprise)), t.etape === 'bloque' ? 'bloque' : 'courant');
  if (t.etat === 'finie') {
    const derniere = [...passages].reverse().find((p) => indexFrise(p.etape) >= 0)?.etape;
    return avec(Math.max(0, indexFrise(derniere ?? d.blocage?.reprise)), 'arrete');
  }
  return avec(Math.max(0, indexFrise(t.etape)), t.etat === 'attente' ? 'a-toi' : 'courant');
}

/** Résumé d'une sortie de passage en une ligne (secrets masqués). */
export function resumeSortie(p: Passage): string {
  const s = (p.sortie ?? {}) as Record<string, unknown>;
  const parties: string[] = [];
  for (const cle of ['statut', 'commande', 'version', 'fichiers', 'ecarts', 'tranches', 'ouverts', 'verrou', 'dependances', 'besoins', 'chemins', 'refus', 'raison', 'tokens', 'decision', 'commentaire', 'reprise']) {
    const v = s[cle];
    if (v === undefined || v === null || v === '') continue;
    parties.push(`${cle} ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
  }
  const demande = s.demande as { numero?: number; url?: string } | undefined;
  if (demande?.url) parties.push(`demande #${demande.numero} ${demande.url}`);
  return masquerSecrets(parties.join(' ; ')).slice(0, 400);
}

export interface PassageVu {
  id: number;
  etape: string;
  type: string;
  issue: string | null;
  debut: number;
  fin: number | null;
  resume: string;
}

export const passagesVus = (passages: Passage[]): PassageVu[] =>
  passages.map((p) => ({ id: p.id, etape: p.etape, type: p.type, issue: p.issue ?? null, debut: p.debut, fin: p.fin ?? null, resume: resumeSortie(p) }));

/** Question posée à David (tâche en attente), sinon null. */
export function questionDe(t: Tache | undefined): string | null {
  if (!t || t.etat !== 'attente') return null;
  const def = MACHINE_LOT.etapes[t.etape] as EtapeAttente | undefined;
  return def?.type === 'attente' ? def.question : null;
}

/** Données de la tâche utiles à l'écran (sans chemins de preuves ni réponses de l'IA). */
export function donneesVues(d: DonneesLot) {
  const p = d.plan;
  return {
    demande: masquerSecrets(d.entree.demande),
    origine: d.origine ?? d.entree.origine ?? null,
    worktree: d.worktree ?? null,
    branche: d.worktree ? `nestor/${d.entree.lot}` : null,
    base: d.base ?? null,
    etatLot: d.etat ?? null,
    plan: p
      ? {
          version: d.versionsPlan,
          objectif: p.specification.objectif,
          criteres: p.specification.criteres,
          fichiers: p.fichiers,
          tests: p.tests,
          dependances: p.dependances,
          taches: p.taches.map((t) => ({ titre: t.titre, fichiers: t.fichiers })),
          checklist: p.checklist.map((c) => ({ preparation: c.preparation, manipulation: c.manipulation, attendu: c.attendu })),
        }
      : null,
    refusPlan: d.refusPlan?.commentaire ?? null,
    portes: d.portes,
    correctionsPortes: d.correctionsPortes,
    horsPlan: d.horsPlan?.chemins ?? null,
    blocage: d.blocage ? { raison: masquerSecrets(d.blocage.raison), reprise: d.blocage.reprise } : null,
    supervision: d.supervision
      ? {
          maitre: d.supervision.maitre ?? null,
          nonControle: d.supervision.nonControle,
          ecarts: d.supervision.ecarts.map((e) => ({ id: e.id, texte: e.texte, lots: e.lots, proposition: e.proposition ? texteProposition(e.proposition) : null })),
        }
      : null,
    touches: d.touches,
    decisions: d.decisions,
    livraison: d.livraison ? { commit: d.livraison.commit ?? null, demande: d.livraison.demande ?? null } : null,
  };
}
