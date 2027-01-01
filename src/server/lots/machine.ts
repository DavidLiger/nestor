/**
 * Machine de lot (L1-06) : de la demande de David à la demande de fusion, sur le moteur de L1-04.
 *
 *   preparer → plan → [valider-plan] → code ⟲ → p0 → p1 → [checklist] → fiche ⟲ → [valider-lot] → livrer → fin
 *   (p0 : verrou des dépendances du profil si un déclencheur a changé, puis build)
 *   (entre crochets : attentes de David). Échecs : code ← p0/p1 (correction), code ← checklist KO,
 *   code ← validation refusée, plan ← plan refusé. Limites atteintes ou erreur : [bloque] → reprendre.
 *
 * Les données de travail (plan, compteurs, fichiers touchés…) sont dans le contexte de la tâche,
 * écrit avec la fin de chaque passage : une étape interrompue reprend depuis son début.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { BilanAppels, BilanEtape, Etat } from '../etat.js';
import { ErreurIA, type FournisseurIA, type ReponseIA } from '../ia/types.js';
import type { Journal } from '../journal.js';
import { Executeur } from '../moteur/commandes.js';
import type { FileTaches, Passage, Tache } from '../moteur/file.js';
import type { DefinitionMachine } from '../moteur/machine.js';
import type { ContexteEtape, Gestionnaire, ResultatEtape } from '../moteur/moteur.js';
import { appliquerReponse } from '../patchs/application.js';
import { extraire } from '../patchs/extraction.js';
import { git, racineDepot } from '../patchs/git.js';
import { ecrireFicheLot, ErreurFormatNestor, ID, lireFicheLot, raisonNonLancable, RUBRIQUES_FICHE, trouverLot, verifierNestor, type DossierNestor } from '../projets/formats.js';
import { creerForge, depotDuRemote, type DemandeFusion, type Forge } from '../projets/forge.js';
import { brancheLot, commiterLot, fichiersChanges, messageCommit, ouvrirLot, pousserLot } from '../projets/git-lot.js';
import {
  chargerProfil,
  COMMANDE_VERROU,
  declarationsProfil,
  declencheursTouches,
  finsDeLigneNeufs,
  manquantsDetection,
  motifsExclus,
  type Profil,
} from '../projets/profils.js';
import { masquerSecrets } from '../projets/secrets.js';
import { appelerSupervision, controlesPlan, enregistrerEcarts, lireReponseSupervision, noterControle, trancherEcart, type DecisionEcart } from './supervision.js';
import { raisonBlocageEcart, type Ecart } from '../projets/plan-maitre.js';
import { consigneCode, consigneFiche, consignePlan, systemeLot, type InfosLot, type Travail } from './consignes.js';
import { entetePlan, fichiersDuPlan, lireFicheIA, lirePlan, problemesCommandes, RUBRIQUES_IA, rubriquesDuPlan, type PlanLot } from './plan.js';
import {
  arbreTravail,
  carteDepot,
  differences,
  diffDuLot,
  ecrireEnGardantFins,
  ecrireEtatLot,
  ecrirePlanLot,
  estFichierNestorDuLot,
  fichiersDepot,
  fichiersNestorDuLot,
  restaurerTravail,
  scriptsNpm,
  type EtatLot,
} from './travail.js';

export const NOM_MACHINE_LOT = 'lot';

export const MACHINE_LOT: DefinitionMachine = {
  nom: NOM_MACHINE_LOT,
  depart: 'preparer',
  etapes: {
    preparer: { type: 'lot-preparer', suite: { ok: 'plan', bloque: 'bloque' } },
    plan: { type: 'lot-plan', suite: { ok: 'valider-plan', suite: 'plan', bloque: 'bloque' } },
    'valider-plan': { type: 'attente', question: 'Valider le plan du lot (non : nouveau plan, avec le commentaire) ?', suite: { oui: 'code', non: 'plan' } },
    code: { type: 'lot-code', suite: { ok: 'p0', suite: 'code', 'hors-plan': 'hors-plan', bloque: 'bloque' } },
    'hors-plan': { type: 'attente', question: 'La réponse touche des fichiers hors du plan : les autoriser ?', suite: { oui: 'code', non: 'code' } },
    p0: { type: 'lot-porte', porte: 'P0', suite: { ok: 'p1', echec: 'code', bloque: 'bloque' } },
    p1: { type: 'lot-porte', porte: 'P1', suite: { ok: 'checklist', echec: 'code', bloque: 'bloque' } },
    checklist: { type: 'attente', question: 'Checklist fonctionnelle : chaque ligne OK ou KO (avec commentaire) ?', suite: { oui: 'fiche', non: 'code' } },
    fiche: { type: 'lot-fiche', suite: { ok: 'supervision', suite: 'fiche', bloque: 'bloque' } },
    supervision: { type: 'lot-supervision', suite: { ok: 'valider-lot', ecarts: 'trancher', suite: 'supervision', bloque: 'bloque' } },
    trancher: { type: 'attente', question: 'Écarts de supervision : les trancher (oui), ou les laisser ouverts (non) ?', suite: { oui: 'appliquer', non: 'appliquer' } },
    appliquer: { type: 'lot-supervision', suite: { ok: 'valider-lot', bloque: 'bloque' } },
    'valider-lot': { type: 'attente', question: 'Valider le lot (oui : commit, push, demande de fusion ; non : retour au code, avec le motif) ?', suite: { oui: 'livrer', non: 'code' } },
    livrer: { type: 'lot-livrer', suite: { ok: 'fin-ok', bloque: 'bloque' } },
    bloque: { type: 'attente', question: 'Lot bloqué : reprendre (oui, avec une consigne éventuelle) ou abandonner (non) ?', suite: { oui: 'reprendre', non: 'fin-abandon' } },
    reprendre: { type: 'lot-reprendre', suite: { preparer: 'preparer', plan: 'plan', code: 'code', fiche: 'fiche', supervision: 'supervision', livrer: 'livrer' } },
    'fin-ok': { type: 'fin', issue: 'reussite' },
    'fin-abandon': { type: 'fin', issue: 'echec' },
  },
};

export const TYPES_ETAPES_LOT = ['lot-preparer', 'lot-plan', 'lot-code', 'lot-porte', 'lot-fiche', 'lot-supervision', 'lot-livrer', 'lot-reprendre'] as const;

export const schemaEntreeLot = z
  .object({
    projet: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    lot: z.string().regex(ID),
    demande: z.string().trim().min(1, 'demande vide'),
    origine: z.string().regex(ID).optional(),
    /** Une tâche par appel, même pour un petit lot (lot lancer --par-tache, L1-07e). */
    parTache: z.boolean().optional(),
  })
  .strict();
export type EntreeLot = z.infer<typeof schemaEntreeLot>;

export type Reprise = 'preparer' | 'plan' | 'code' | 'fiche' | 'supervision' | 'livrer';
export type Porte = 'P0' | 'P1';

export interface LigneChecklist {
  /** Numéro de la ligne (à partir de 1). */
  n: number;
  ok: boolean;
  commentaire: string;
}

export interface ResumePorte {
  commande: string;
  statut: string;
  code: number | null;
  dureeMs: number;
  /** Résultat de la commande, relatif au dossier du lot. */
  preuve: string;
}

/** Contexte de la tâche de lot (JSON dans la file). */
export interface DonneesLot {
  entree: EntreeLot;
  depot?: string;
  worktree?: string;
  base?: string;
  titre?: string;
  module?: string;
  type?: string;
  origine?: string;
  nomProjet?: string;
  profil?: string;
  etat?: EtatLot;
  /** Instantané du dossier de travail après la dernière étape qui l'a changé. */
  arbre?: string;
  plan?: PlanLot;
  versionsPlan: number;
  refusPlan?: { plan: PlanLot; commentaire: string };
  /** Travail que la prochaine étape « code » doit faire (absent : rien à coder). */
  travail?: Travail;
  /** Réponse refusée à renvoyer à l'IA avec le même travail. */
  relance?: { etape: 'plan' | 'code' | 'fiche' | 'supervision'; motif: string; detail: string; problemes: string[]; reponse: string };
  consigneDavid?: string;
  besoins: string[];
  nbBesoins: number;
  refusSuite: number;
  correctionsPortes: number;
  horsPlanAutorises: string[];
  horsPlan?: { chemins: string[]; reponse: string };
  /** Fichiers du plan touchés par les patchs : seuls fichiers du projet que le commit peut prendre. */
  touches: string[];
  portes: Partial<Record<Porte, ResumePorte>>;
  /** Dernier verrou des dépendances réussi : empreinte des déclencheurs, fichiers de verrou (permis au commit). */
  verrou?: { empreinte: string; fichiers: string[]; declencheurs: string[] };
  checklists: { lignes: LigneChecklist[]; ok: boolean; le: string }[];
  /** Décisions de David, dans l'ordre (pour la fiche). */
  decisions: string[];
  blocage?: { raison: string; reprise: Reprise; etat: EtatLot };
  livraison?: { commit?: string; demande?: DemandeFusion };
  /** Dernière supervision du lot (M14) ; maitre : écarts affichés, à reporter à la main. */
  supervision?: { ecarts: Ecart[]; nonControle: string[]; maitre?: string };
}

export function donneesInitiales(entree: EntreeLot): DonneesLot {
  return {
    entree, versionsPlan: 0, besoins: [], nbBesoins: 0, refusSuite: 0, correctionsPortes: 0,
    horsPlanAutorises: [], touches: [], portes: {}, checklists: [], decisions: [],
  };
}

/** Données de la tâche (copie modifiable) ; au premier passage, d'après son entrée. */
export function lireDonneesLot(t: Tache): DonneesLot {
  const c = t.contexte as Partial<DonneesLot> | null;
  if (c && typeof c === 'object' && c.entree) return structuredClone(c) as DonneesLot;
  return donneesInitiales(schemaEntreeLot.parse(t.entree));
}

export interface Decision {
  oui: boolean;
  commentaire: string;
  details: unknown;
}

export function decisionDe(p: Passage | undefined): Decision | undefined {
  if (!p || p.type !== 'attente' || (p.issue !== 'oui' && p.issue !== 'non')) return undefined;
  const s = (p.sortie ?? {}) as { commentaire?: unknown; details?: unknown };
  return { oui: p.issue === 'oui', commentaire: typeof s.commentaire === 'string' ? s.commentaire.trim() : '', details: s.details };
}

/** Lignes de checklist données par David : une par ligne du plan, KO avec commentaire. Rend les problèmes. */
export function problemesChecklist(plan: PlanLot, lignes: unknown): string[] {
  if (!Array.isArray(lignes)) return ['réponse de checklist absente'];
  const p: string[] = [];
  const attendues = plan.checklist.length;
  const vues = new Set<number>();
  for (const l of lignes as Partial<LigneChecklist>[]) {
    if (!l || !Number.isInteger(l.n) || (l.n as number) < 1 || (l.n as number) > attendues) p.push(`ligne ${l?.n} : numéro hors checklist (1 à ${attendues})`);
    else if (vues.has(l.n as number)) p.push(`ligne ${l.n} : en double`);
    else vues.add(l.n as number);
    if (typeof l?.ok !== 'boolean') p.push(`ligne ${l?.n} : OK ou KO attendu`);
    if (l?.ok === false && !(typeof l.commentaire === 'string' && l.commentaire.trim())) p.push(`ligne ${l.n} : KO sans commentaire`);
  }
  for (let n = 1; n <= attendues; n++) if (!vues.has(n)) p.push(`ligne ${n} : sans réponse`);
  return p;
}

export interface DependancesLot {
  donnees: string;
  /** Fournisseur journalisé (appels_ia) : le coût du lot en est tiré. */
  ia: FournisseurIA;
  etat: Etat;
  /** Lue à chaque étape (réglages et projets suivis à jour). */
  config: () => Config;
  forge?: (nom: 'github') => Forge;
  profil?: (id: string) => Profil;
  journal?: Journal;
}

const preuvesDuLot = (d: DonneesLot) => path.join(d.worktree!, ...fichiersNestorDuLot(d.entree.lot).preuves.split('/'));
const nomPreuve = (ctx: ContexteEtape, suffixe?: string) => `${String(ctx.passage).padStart(4, '0')}-${ctx.etape}${suffixe ? `-${suffixe}` : ''}`;
export const prefixeMotif = (projet: string, lot: string, tache: number) => `lot ${projet}/${lot} tâche ${tache} `;

/** Coût par appel d'une étape (fiche et lot voir, L1-07e). */
export function texteEtapeCout(e: BilanEtape): string {
  const nb = (x: number) => x.toLocaleString('fr-FR');
  return `${e.etape} : ${e.appels} appel(s), par appel ${nb(e.cacheCreationMoyen)} écrits en cache (max ${nb(e.cacheCreationMax)}), ${nb(e.cacheLectureMoyen)} lus en cache, ${nb(e.sortieMoyenne)} de sortie`;
}
const lireLF = (f: string) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const message = (e: unknown) => masquerSecrets(e instanceof Error ? `${e.name} : ${e.message}` : String(e));

function nestorDuLot(d: DonneesLot): DossierNestor {
  const r = verifierNestor(d.worktree!);
  if (!r.ok) throw new ErreurFormatNestor(r.problemes);
  return r.nestor;
}

/** Fichiers que les patchs du lot peuvent toucher. */
export const fichiersPermis = (d: DonneesLot): string[] => [...new Set([...(d.plan ? fichiersDuPlan(d.plan) : []), ...d.horsPlanAutorises])];

/** Empreinte du contenu des déclencheurs du verrou (absent compris). */
function empreinteDeclencheurs(dossier: string, declencheurs: readonly string[]): string {
  const h = createHash('sha256');
  for (const f of [...declencheurs].sort()) {
    const chemin = path.join(dossier, ...f.split('/'));
    h.update(`${f}\0`);
    h.update(fs.existsSync(chemin) ? fs.readFileSync(chemin) : Buffer.from('(absent)'));
    h.update('\0');
  }
  return h.digest('hex');
}

/** Tâches du plan du lot, telles qu'écrites dans plan.yaml : les « faites » premières sont cochées. */
const tachesDuPlan = (plan: PlanLot, faites: number) => plan.taches.map((t, i) => ({ titre: t.titre, fait: i < faites, sous_taches: [] }));

export function gestionnairesLot(deps: DependancesLot): Record<(typeof TYPES_ETAPES_LOT)[number], Gestionnaire> {
  const journal = deps.journal ?? (() => {});
  const profilDe = deps.profil ?? ((id: string) => chargerProfil(id));
  const forgeDe = deps.forge ?? creerForge;

  /**
   * Lot bloqué : état écrit (sauf ecrireEtat false : fichiers déjà commités), raison gardée, étape de reprise notée.
   */
  function bloquer(d: DonneesLot, raison: string, reprise: Reprise, ecrireEtat = true): ResultatEtape {
    const etat: EtatLot = d.etat && d.etat !== 'bloque' ? d.etat : (d.blocage?.etat ?? 'en-cours');
    d.blocage = { raison: masquerSecrets(raison), reprise, etat };
    if (d.worktree && ecrireEtat) {
      try {
        ecrireEtatLot(d.worktree, d.entree.lot, 'bloque');
        d.etat = 'bloque';
      } catch (e) {
        d.blocage.raison += ` (état « bloque » non écrit : ${message(e)})`;
      }
    }
    journal('ALERTE', `Lot ${d.entree.projet}/${d.entree.lot} bloqué (${reprise}) : ${d.blocage.raison}`);
    return { issue: 'bloque', sortie: { raison: d.blocage.raison, reprise }, contexte: d };
  }

  /** Erreur imprévue : lot bloqué, données d'avant l'étape gardées. */
  const proteger =
    (reprise: Reprise, f: (ctx: ContexteEtape, d: DonneesLot) => Promise<ResultatEtape>): Gestionnaire =>
    async (ctx) => {
      try {
        return await f(ctx, lireDonneesLot(ctx.tache));
      } catch (e) {
        return bloquer(lireDonneesLot(ctx.tache), `${ctx.etape} : ${message(e)}`, reprise);
      }
    };

  const setEtat = (d: DonneesLot, etat: EtatLot) => {
    if (d.etat === etat) return;
    ecrireEtatLot(d.worktree!, d.entree.lot, etat);
    d.etat = etat;
  };

  const resetCompteurs = (d: DonneesLot) => {
    d.correctionsPortes = 0;
    d.refusSuite = 0;
  };

  /** Nouveau travail de l'étape code : les fichiers lus par BESOIN ne valaient que pour le travail précédent (L1-07e). */
  const nouveauTravail = (d: DonneesLot, t: Travail) => {
    d.travail = t;
    d.besoins = [];
  };

  function infos(d: DonneesLot, n: DossierNestor): InfosLot {
    return {
      projet: d.entree.projet,
      nomProjet: n.projet.nom,
      lot: d.entree.lot,
      titre: d.titre!,
      type: d.type!,
      module: d.module!,
      demande: d.entree.demande,
      constitution: lireLF(path.join(d.worktree!, '.nestor', 'CONSTITUTION.md')),
      projetYaml: lireLF(path.join(d.worktree!, '.nestor', 'projet.yaml')),
      dossierLot: d.worktree!,
      plateformes: n.projet.capacites.plateformes,
    };
  }

  async function appelerIA(ctx: ContexteEtape, d: DonneesLot, n: DossierNestor, type: 'plan' | 'code' | 'fiche', consigne: string): Promise<ReponseIA> {
    fs.writeFileSync(path.join(ctx.dossierPreuves, 'consigne.txt'), consigne, 'utf8');
    // Prompt système : partie fixe du lot, la même à chaque étape (relue en cache) ; consigne : partie variable.
    const systeme = systemeLot(infos(d, n));
    fs.writeFileSync(path.join(ctx.dossierPreuves, 'systeme.txt'), systeme, 'utf8');
    return deps.ia.appeler({ systeme, consigne, modele: n.projet.ia[type]?.modele ?? 'sonnet', motif: `${prefixeMotif(d.entree.projet, d.entree.lot, ctx.tache.id)}${ctx.etape}` });
  }

  /** Réponse refusée : relance du même appel, ou blocage après trop de refus de suite. */
  function relancer(d: DonneesLot, etape: 'plan' | 'code' | 'fiche' | 'supervision', motif: string, detail: string, problemes: string[], reponse: string): ResultatEtape {
    d.refusSuite++;
    if (d.refusSuite > deps.config().lots.correctionsFormat) {
      d.relance = undefined;
      return bloquer(d, `${etape} : ${d.refusSuite} réponses refusées de suite (${motif}) : ${detail || problemes.join(' ; ')}`.slice(0, 2000), etape);
    }
    d.relance = { etape, motif, detail, problemes, reponse };
    return { issue: 'suite', sortie: { refus: motif, detail: (detail || problemes.join(' ; ')).slice(0, 2000) }, contexte: d };
  }

  // ----- Préparer : dossier de travail, contrôles, installation du profil -----
  const preparer = proteger('preparer', async (ctx, d) => {
    const e = d.entree;
    const suivi = deps.config().projets.find((p) => p.id === e.projet);
    if (!suivi) return bloquer(d, `Projet ${e.projet} absent de config.yaml (projets)`, 'preparer');
    const depot = await racineDepot(suivi.dossier);
    const rp = verifierNestor(depot);
    if (!rp.ok) return bloquer(d, `.nestor/ du projet invalide : ${rp.problemes.join(' ; ')}`, 'preparer');
    const l = trouverLot(rp.nestor.plan, e.lot);
    const refus = raisonNonLancable(e.lot, l);
    if (refus || !l) return bloquer(d, refus ?? `Lot ${e.lot} absent du plan`, 'preparer');
    if (!d.worktree && (l.etat === 'valide' || l.etat === 'livre')) return bloquer(d, `Lot ${e.lot} déjà ${l.etat}`, 'preparer');

    const ouvert = await ouvrirLot({ depot, donnees: deps.donnees, projet: e.projet, lot: e.lot });
    d.depot = depot;
    d.worktree = ouvert.chemin;
    d.base = ouvert.base;
    const n = nestorDuLot(d);
    const lw = trouverLot(n.plan, e.lot)!;
    const fiche = n.lots.find((f) => f.entete.id === e.lot);
    const origine = e.origine ?? fiche?.entete.origine ?? lw.origine;
    if (lw.type === 'reprise' && !origine) return bloquer(d, `Lot ${e.lot} de type reprise : origine obligatoire (--origine <lot>)`, 'preparer');
    if (origine && (origine === e.lot || !trouverLot(n.plan, origine))) return bloquer(d, `Origine ${origine} inconnue de plan.yaml`, 'preparer');
    const ecart = raisonBlocageEcart(n.plan, e.lot);
    if (ecart) return bloquer(d, ecart, 'preparer');
    if (n.projet.profils.length !== 1) return bloquer(d, `Un seul profil de stack attendu (projet : ${n.projet.profils.join(', ')})`, 'preparer');
    const profil = profilDe(n.projet.profils[0]);
    const manquants = manquantsDetection(profil, d.worktree);
    if (manquants.length) return bloquer(d, `Profil ${profil.id} non reconnu, absents : ${manquants.join(', ')}`, 'preparer');
    Object.assign(d, { titre: lw.titre, module: lw.module, type: lw.type, origine, nomProjet: n.projet.nom, profil: profil.id });

    const r = await new Executeur(declarationsProfil(profil, d.worktree)).executer('installation', preuvesDuLot(d), nomPreuve(ctx, 'installation'));
    if (r.statut !== 'ok') return bloquer(d, `Installation en échec : ${r.texteIA}`, 'preparer');
    setEtat(d, d.etat && d.etat !== 'bloque' ? d.etat : 'en-cours');
    d.arbre = await arbreTravail(d.worktree, e.lot);
    return { issue: 'ok', sortie: { worktree: d.worktree, branche: ouvert.branche, base: d.base, cree: ouvert.cree }, contexte: d };
  });

  // ----- Plan : appel IA → plan YAML contrôlé → .nestor/lots/<id>.md -----
  const plan = proteger('plan', async (ctx, d) => {
    const dec = decisionDe(ctx.precedent);
    if (ctx.precedent?.etape === 'valider-plan' && dec && !dec.oui && d.plan) {
      d.refusPlan = { plan: d.plan, commentaire: dec.commentaire };
      d.decisions.push(`Plan v${d.versionsPlan} refusé : ${dec.commentaire || '(sans commentaire)'}`);
      d.relance = undefined;
      d.refusSuite = 0;
    }
    const n = nestorDuLot(d);
    const profil = profilDe(d.profil!);
    const lot = d.entree.lot;
    const ficheOrigine = d.origine ? path.join(d.worktree!, '.nestor', 'lots', `${d.origine}.md`) : null;
    const relance = d.relance?.etape === 'plan' ? d.relance : undefined;
    const scripts = scriptsNpm(d.worktree!);
    const consigne = consignePlan({
      infos: infos(d, n),
      carte: await carteDepot(d.worktree!),
      scriptsNpm: scripts,
      origine: d.origine ? { id: d.origine, fiche: ficheOrigine && fs.existsSync(ficheOrigine) ? lireLF(ficheOrigine) : null } : undefined,
      refus: d.refusPlan,
      relance: relance && { problemes: relance.problemes, reponse: relance.reponse },
      consigneDavid: d.consigneDavid,
    });
    let rep: ReponseIA;
    try {
      rep = await appelerIA(ctx, d, n, 'plan', consigne);
    } catch (e) {
      if (e instanceof ErreurIA) return bloquer(d, `IA (plan) : ${e.code} : ${e.message}`, 'plan');
      throw e;
    }
    fs.mkdirSync(preuvesDuLot(d), { recursive: true });
    fs.writeFileSync(path.join(preuvesDuLot(d), `${nomPreuve(ctx)}.reponse.txt`), rep.texte, 'utf8');
    const lu = lirePlan(rep.texte, motifsExclus([profil]));
    if (!lu.ok) return relancer(d, 'plan', 'plan illisible ou invalide', '', lu.problemes, rep.texte);
    const commandes = problemesCommandes(lu.plan, { scripts, fichiers: [...(await fichiersDepot(d.worktree!)), ...fichiersDuPlan(lu.plan)] });
    if (commandes.length) return relancer(d, 'plan', 'checklist invalide', '', commandes, rep.texte);
    const declencheurs = declencheursTouches(profil, fichiersDuPlan(lu.plan));
    if (profil.verrou && lu.plan.dependances.length && !declencheurs.length) {
      const probleme = `dependances annoncées sans fichier de dépendances dans fichiers (${profil.verrou.declencheurs.join(', ')})`;
      return relancer(d, 'plan', 'plan invalide', '', [probleme], rep.texte);
    }

    const fichier = path.join(d.worktree!, ...fichiersNestorDuLot(lot).fiche.split('/'));
    let texte: string;
    try {
      texte = ecrireFicheLot({
        entete: entetePlan({ id: lot, module: d.module!, type: d.type as never, etat: d.etat ?? 'en-cours', origine: d.origine }, lu.plan),
        rubriques: rubriquesDuPlan(lu.plan, d.entree.demande),
      });
    } catch (e) {
      if (e instanceof ErreurFormatNestor) return relancer(d, 'plan', 'plan impossible à écrire dans la fiche', '', e.problemes, rep.texte);
      throw e;
    }
    ecrireEnGardantFins(fichier, texte);
    nestorDuLot(d);
    d.plan = lu.plan;
    d.versionsPlan++;
    d.refusPlan = undefined;
    d.relance = undefined;
    d.refusSuite = 0;
    d.consigneDavid = undefined;
    return {
      issue: 'ok',
      sortie: {
        version: d.versionsPlan, fichiers: fichiersDuPlan(lu.plan), taches: lu.plan.taches.length, checklist: lu.plan.checklist.length,
        ...(declencheurs.length || lu.plan.dependances.length ? { dependances: { declencheurs, annoncees: lu.plan.dependances } } : {}),
      },
      contexte: d,
    };
  });

  /**
   * Dossier de travail conforme à l'instantané ? Après une étape interrompue, les fichiers permis
   * sont remis en état ; tout autre écart est une dérive. Rend les chemins en écart.
   */
  async function ecartsTravail(ctx: ContexteEtape, d: DonneesLot): Promise<string[]> {
    const lot = d.entree.lot;
    if (!d.arbre) {
      d.arbre = await arbreTravail(d.worktree!, lot);
      return [];
    }
    let courant = await arbreTravail(d.worktree!, lot);
    if (courant === d.arbre) return [];
    if (ctx.reprise) {
      const permis = new Set([...fichiersPermis(d), ...d.besoins]);
      const aRemettre = (await differences(d.worktree!, d.arbre, courant)).filter((c) => permis.has(c));
      if (aRemettre.length) {
        journal('ALERTE', `Lot ${d.entree.projet}/${lot} : étape interrompue, fichiers remis en état : ${aRemettre.join(', ')}`);
        await restaurerTravail(d.worktree!, d.arbre, aRemettre);
        courant = await arbreTravail(d.worktree!, lot);
      }
    }
    return courant === d.arbre ? [] : differences(d.worktree!, d.arbre, courant);
  }

  // ----- Code : une tâche (ou tout le lot) par appel, corrections, BESOIN, hors plan -----
  const code = proteger('code', async (ctx, d) => {
    const lot = d.entree.lot;
    const plan = d.plan!;
    const cfg = deps.config();
    const profil = profilDe(d.profil!);
    const motifs = motifsExclus([profil]);
    const dec = decisionDe(ctx.precedent);
    let reponseDirecte: string | undefined;

    if (dec && ctx.precedent) {
      switch (ctx.precedent.etape) {
        case 'valider-plan': {
          const ext = await extraire({ dossier: d.worktree!, fichiers: fichiersDuPlan(plan), source: 'travail', motifsExclus: motifs });
          const lignes = ext.fichiers.reduce((s, f) => s + (f.etat === 'present' ? f.lignes : 0), 0);
          const petit = !d.entree.parTache && lignes <= cfg.lots.lignesLotPetit && plan.taches.length <= cfg.lots.tachesLotPetit;
          nouveauTravail(d, petit ? { mode: 'tout' } : { mode: 'tache', index: 0 });
          d.relance = undefined;
          resetCompteurs(d);
          ecrirePlanLot(d.worktree!, lot, { taches: tachesDuPlan(plan, 0) });
          d.decisions.push(`Plan v${d.versionsPlan} validé${dec.commentaire ? ` : ${dec.commentaire}` : ''} (${petit ? 'tout le lot en un appel' : `${plan.taches.length} tâches, une par appel${d.entree.parTache ? ', demandé au lancement' : ''}`})`);
          break;
        }
        case 'hors-plan':
          if (!d.horsPlan) break;
          if (dec.oui) {
            d.horsPlanAutorises = [...new Set([...d.horsPlanAutorises, ...d.horsPlan.chemins])];
            reponseDirecte = d.horsPlan.reponse;
            d.decisions.push(`Fichiers hors plan autorisés : ${d.horsPlan.chemins.join(', ')}${dec.commentaire ? ` (${dec.commentaire})` : ''}`);
          } else {
            d.relance = {
              etape: 'code',
              motif: 'David refuse les fichiers hors du plan',
              detail: `Fichiers refusés : ${d.horsPlan.chemins.join(', ')}.${dec.commentaire ? `\nCommentaire de David : ${dec.commentaire}` : ''}\nNe touche qu'aux fichiers permis.`,
              problemes: [],
              reponse: d.horsPlan.reponse,
            };
            d.decisions.push(`Fichiers hors plan refusés : ${d.horsPlan.chemins.join(', ')}${dec.commentaire ? ` (${dec.commentaire})` : ''}`);
          }
          d.horsPlan = undefined;
          break;
        case 'checklist': {
          const lignes = (dec.details as LigneChecklist[]) ?? [];
          d.checklists.push({ lignes, ok: false, le: new Date().toISOString() });
          const ko = lignes.filter((l) => !l.ok).sort((a, b) => a.n - b.n);
          const texte = [
            'Lignes KO de la checklist fonctionnelle de David :',
            ...ko.map((l) => {
              const c = plan.checklist[l.n - 1];
              return `- Ligne ${l.n} : préparation « ${c?.preparation} », manipulation « ${c?.manipulation} », attendu « ${c?.attendu} ».\n  Commentaire de David : ${l.commentaire}`;
            }),
            `Lignes OK : ${lignes.filter((l) => l.ok).map((l) => l.n).join(', ') || 'aucune'} (à ne pas casser).`,
          ].join('\n');
          nouveauTravail(d, { mode: 'correction', motif: 'la checklist fonctionnelle de David a des lignes KO', texte });
          d.relance = undefined;
          resetCompteurs(d);
          d.decisions.push(`Checklist n° ${d.checklists.length} : KO ${ko.map((l) => `ligne ${l.n} (${l.commentaire})`).join(', ')}`);
          setEtat(d, 'en-cours');
          break;
        }
        case 'valider-lot':
          nouveauTravail(d, { mode: 'correction', motif: 'David a refusé la validation du lot', texte: `Motif de David : ${dec.commentaire || '(aucun motif donné)'}` });
          d.relance = undefined;
          resetCompteurs(d);
          d.decisions.push(`Validation du lot refusée : ${dec.commentaire || '(sans motif)'}`);
          setEtat(d, 'en-cours');
          break;
      }
    }
    if (!d.travail && !reponseDirecte) return { issue: 'ok', sortie: { rien: 'aucun travail en attente' }, contexte: d };

    const ecarts = await ecartsTravail(ctx, d);
    if (ecarts.length) return bloquer(d, `Dérive : fichiers changés depuis la dernière étape de Nestor : ${ecarts.join(', ')}`, 'code');

    const permis = fichiersPermis(d);
    let texteReponse: string;
    let modele: string | undefined;
    const fournis = new Set<string>(d.besoins);
    if (reponseDirecte !== undefined) texteReponse = reponseDirecte;
    else {
      const n = nestorDuLot(d);
      const t = d.travail!;
      // Paquet limité (L1-07e) : une tâche = ses fichiers ; une correction = les fichiers touchés par le lot ;
      // tout le lot = tous les fichiers permis. Les autres se lisent par BESOIN.
      const touchesPermis = d.touches.filter((f) => permis.includes(f));
      const extraits = t.mode === 'tache' ? plan.taches[t.index].fichiers : t.mode === 'correction' && touchesPermis.length ? touchesPermis : permis;
      for (const f of extraits) fournis.add(f);
      const extraction = await extraire({
        dossier: d.worktree!,
        fichiers: [...new Set([...extraits, ...d.besoins])],
        source: 'travail',
        seuilFichierEntier: cfg.patchs.seuilFichierEntier,
        tailleMaxOctets: cfg.patchs.tailleMaxExtractionKo * 1024,
        motifsExclus: motifs,
      });
      const relance = d.relance?.etape === 'code' ? d.relance : undefined;
      const consigne = consigneCode({
        infos: infos(d, n),
        plan,
        travail: t,
        permis,
        joints: [...new Set([...extraits, ...d.besoins])],
        extraction: extraction.texte,
        besoins: d.besoins,
        relance: relance && { motif: relance.motif, detail: relance.detail, reponse: relance.reponse },
        consigneDavid: d.consigneDavid,
      });
      try {
        const rep = await appelerIA(ctx, d, n, 'code', consigne);
        texteReponse = rep.texte;
        modele = rep.modele;
      } catch (e) {
        if (e instanceof ErreurIA) return bloquer(d, `IA (code) : ${e.code} : ${e.message}`, 'code');
        throw e;
      }
    }

    const r = await appliquerReponse({
      dossier: d.worktree!,
      plan: permis,
      reponse: texteReponse,
      dossierPreuves: preuvesDuLot(d),
      nom: nomPreuve(ctx, reponseDirecte !== undefined ? 'hors-plan' : undefined),
      seuilFichierEntier: cfg.patchs.seuilFichierEntier,
      tailleMaxOctets: cfg.patchs.tailleMaxExtractionKo * 1024,
      motifsExclus: motifs,
      finsDeLigneNeufs: finsDeLigneNeufs([profil]),
      sourceExtraction: 'travail',
      lecture: d.besoins,
    });
    const sortie = { statut: r.statut, modele, travail: d.travail?.mode };
    switch (r.statut) {
      case 'applique': {
        d.touches = [...new Set([...d.touches, ...r.fichiers])].sort();
        d.arbre = await arbreTravail(d.worktree!, lot);
        d.relance = undefined;
        d.refusSuite = 0;
        d.consigneDavid = undefined;
        const t = d.travail;
        if (t?.mode === 'tache') ecrirePlanLot(d.worktree!, lot, { taches: tachesDuPlan(plan, t.index + 1) });
        else if (t?.mode === 'tout') ecrirePlanLot(d.worktree!, lot, { taches: tachesDuPlan(plan, plan.taches.length) });
        if (t?.mode === 'tache' && t.index + 1 < plan.taches.length) {
          nouveauTravail(d, { mode: 'tache', index: t.index + 1 });
          return { issue: 'suite', sortie: { ...sortie, fichiers: r.fichiers, tacheFaite: t.index + 1 }, contexte: d };
        }
        d.travail = undefined;
        return { issue: 'ok', sortie: { ...sortie, fichiers: r.fichiers }, contexte: d };
      }
      case 'besoin': {
        d.nbBesoins++;
        if (d.nbBesoins > cfg.lots.besoinsMax) return bloquer(d, `Plus de ${cfg.lots.besoinsMax} BESOIN dans le lot (dernier : ${r.chemins.join(', ')})`, 'code');
        const neufs = r.chemins.filter((c) => !fournis.has(c));
        if (!neufs.length) {
          return relancer(d, 'code', 'BESOIN de fichiers déjà fournis', `Fichiers demandés : ${r.chemins.join(', ')} ; ils sont déjà dans l'extraction (ou exclus).`, [], texteReponse);
        }
        d.besoins = [...d.besoins, ...neufs];
        d.relance = undefined;
        return { issue: 'suite', sortie: { ...sortie, besoins: neufs }, contexte: d };
      }
      case 'format':
        return relancer(d, 'code', 'réponse hors format', `Erreur : ${r.message}`, [], texteReponse);
      case 'refus-git':
        return relancer(d, 'code', 'Git a refusé le patch', `Erreur exacte de Git :\n\n${r.erreurGit}`, [], texteReponse);
      case 'hors-plan':
        d.horsPlan = { chemins: r.chemins, reponse: texteReponse };
        return { issue: 'hors-plan', sortie: { ...sortie, chemins: r.chemins }, contexte: d };
      case 'chemin-interdit':
        return bloquer(d, `Chemins interdits dans la réponse : ${r.chemins.map((c) => `${c.chemin} (${c.raison})`).join(', ')}`, 'code');
    }
  });

  /** Échec d'une porte (ou du verrou) : retour au code avec le texte de l'erreur, ou blocage après trop de corrections. */
  function echecPorte(d: DonneesLot, motif: string, enEchec: string, texteIA: string, sortie: Record<string, unknown>): ResultatEtape {
    nouveauTravail(d, { mode: 'correction', motif, texte: texteIA });
    d.relance = undefined;
    const max = deps.config().lots.correctionsPortes;
    if (d.correctionsPortes >= max) {
      return bloquer(d, `${enEchec} en échec après ${d.correctionsPortes} correction(s) : ${texteIA.slice(0, 1500)}`, 'code');
    }
    d.correctionsPortes++;
    return { issue: 'echec', sortie: { ...sortie, correction: d.correctionsPortes }, contexte: d };
  }

  /**
   * Verrou des dépendances (profil) : si un déclencheur touché par le lot a changé depuis le dernier verrou,
   * commande verrou puis installation (le build voit les nouvelles dépendances). Rend un échec, ou undefined.
   */
  async function verrou(ctx: ContexteEtape, d: DonneesLot, profil: Profil): Promise<ResultatEtape | undefined> {
    const v = profil.verrou;
    const touches = v ? declencheursTouches(profil, d.touches) : [];
    if (!v || !touches.length) return undefined;
    const empreinte = empreinteDeclencheurs(d.worktree!, v.declencheurs);
    if (d.verrou?.empreinte === empreinte) return undefined;
    const executeur = new Executeur(declarationsProfil(profil, d.worktree!));
    for (const commande of [COMMANDE_VERROU, 'installation']) {
      const r = await executeur.executer(commande, preuvesDuLot(d), nomPreuve(ctx, commande));
      if (r.statut !== 'ok') {
        const motif = commande === COMMANDE_VERROU ? `la mise à jour du verrou des dépendances (déclencheurs : ${touches.join(', ')}) échoue` : "l'installation des dépendances échoue";
        return echecPorte(d, motif, `Porte P0 (${commande})`, r.texteIA ?? '', { porte: 'P0', commande, statut: r.statut, code: r.code, dureeMs: r.dureeMs });
      }
    }
    d.verrou = { empreinte, fichiers: [...v.fichiers], declencheurs: touches };
    d.arbre = await arbreTravail(d.worktree!, d.entree.lot);
    journal('INFO', `Lot ${d.entree.projet}/${d.entree.lot} : verrou des dépendances mis à jour (${v.fichiers.join(', ')})`);
    return undefined;
  }

  // ----- Portes : P0 (verrou des dépendances si besoin) build, P1 tests du plan (suite complète si le plan n'en a pas) -----
  const porte = proteger('code', async (ctx, d) => {
    const nom = ctx.definition.porte as Porte;
    if (nom !== 'P0' && nom !== 'P1') throw new Error(`Porte inconnue : ${String(nom)}`);
    const profil = profilDe(d.profil!);
    if (nom === 'P0') {
      const echec = await verrou(ctx, d, profil);
      if (echec) return echec;
    }
    const tests = d.plan?.tests ?? [];
    const commande = nom === 'P0' ? 'build' : tests.length ? 'tests-cibles' : 'tests';
    const executeur = new Executeur(declarationsProfil(profil, d.worktree!, { fichiersCibles: tests }));
    const r = await executeur.executer(commande, preuvesDuLot(d), nomPreuve(ctx, commande));
    d.portes[nom] = {
      commande, statut: r.statut, code: r.code, dureeMs: r.dureeMs,
      preuve: path.relative(d.worktree!, r.fichierResultat).split(path.sep).join('/'),
    };
    const sortie = {
      porte: nom, commande, statut: r.statut, code: r.code, dureeMs: r.dureeMs,
      ...(nom === 'P0' && d.verrou ? { verrou: d.verrou.fichiers } : {}),
    };
    if (r.statut === 'ok') {
      if (nom === 'P1') setEtat(d, 'a-tester');
      return { issue: 'ok', sortie, contexte: d };
    }
    return echecPorte(d, `la porte ${nom} (${commande}) échoue`, `Porte ${nom} (${commande})`, r.texteIA ?? '', sortie);
  });

  // ----- Fiche : appel IA (5 rubriques) + Preuves, Liens, Coût écrits par Nestor -----
  const fiche = proteger('fiche', async (ctx, d) => {
    const dec = decisionDe(ctx.precedent);
    if (ctx.precedent?.etape === 'checklist' && dec?.oui) {
      d.checklists.push({ lignes: (dec.details as LigneChecklist[]) ?? [], ok: true, le: new Date().toISOString() });
      d.decisions.push(`Checklist n° ${d.checklists.length} : toutes les lignes OK${dec.commentaire ? ` (${dec.commentaire})` : ''}`);
    }
    setEtat(d, 'en-revue');
    const n = nestorDuLot(d);
    const lot = d.entree.lot;
    const plan = d.plan!;
    const arbre = await arbreTravail(d.worktree!, lot);
    const portes = (['P0', 'P1'] as const)
      .map((p) => d.portes[p] && `- ${p} : ${d.portes[p]!.commande} ${d.portes[p]!.statut} (code ${d.portes[p]!.code}, ${(d.portes[p]!.dureeMs / 1000).toFixed(1)} s), ${d.correctionsPortes} correction(s) depuis le dernier retour au code`)
      .filter(Boolean)
      .join('\n');
    const checklists = d.checklists
      .map((c, i) => `Passage ${i + 1} : ${c.ok ? 'tout OK' : 'KO'}\n${c.lignes.map((l) => `- ligne ${l.n} ${l.ok ? 'OK' : 'KO'}${l.commentaire ? ` : ${l.commentaire}` : ''}`).join('\n')}`)
      .join('\n\n');
    const relance = d.relance?.etape === 'fiche' ? d.relance : undefined;
    const consigne = consigneFiche({
      infos: infos(d, n),
      plan,
      diff: await diffDuLot(d.worktree!, arbre, undefined, d.verrou?.fichiers ?? []),
      portes: portes || '(aucune)',
      checklists: checklists || '(aucun passage)',
      decisions: d.decisions.map((x) => `- ${x}`).join('\n'),
      relance: relance && { problemes: relance.problemes, reponse: relance.reponse },
      consigneDavid: d.consigneDavid,
    });
    let rep: ReponseIA;
    try {
      rep = await appelerIA(ctx, d, n, 'fiche', consigne);
    } catch (e) {
      if (e instanceof ErreurIA) return bloquer(d, `IA (fiche) : ${e.code} : ${e.message}`, 'fiche');
      throw e;
    }
    fs.mkdirSync(preuvesDuLot(d), { recursive: true });
    fs.writeFileSync(path.join(preuvesDuLot(d), `${nomPreuve(ctx)}.reponse.txt`), rep.texte, 'utf8');
    const lu = lireFicheIA(rep.texte);
    if (!lu.ok) return relancer(d, 'fiche', 'fiche illisible ou incomplète', '', lu.problemes, rep.texte);

    const rubriques: Record<string, string> = { ...rubriquesDuPlan(plan, d.entree.demande) };
    for (const [cle, titre] of Object.entries(RUBRIQUES_IA)) rubriques[titre] = lu.fiche[cle as keyof typeof RUBRIQUES_IA].trim();
    rubriques['Preuves'] = texteePreuves(d);
    rubriques['Liens'] = await texteLiens(d);
    rubriques['Coût'] = texteCout(d, ctx.tache);
    let texte: string;
    try {
      texte = ecrireFicheLot({
        entete: entetePlan({ id: lot, module: d.module!, type: d.type as never, etat: 'en-revue', origine: d.origine }, plan),
        rubriques: rubriques as never,
      });
    } catch (e) {
      if (e instanceof ErreurFormatNestor) return relancer(d, 'fiche', 'fiche impossible à écrire', '', e.problemes, rep.texte);
      throw e;
    }
    const relue = lireFicheLot(texte);
    const vides = RUBRIQUES_FICHE.filter((r) => !relue.rubriques[r]?.trim());
    if (vides.length) return relancer(d, 'fiche', 'rubriques vides', '', vides.map((v) => `rubrique « ${v} » vide`), rep.texte);
    ecrireEnGardantFins(path.join(d.worktree!, ...fichiersNestorDuLot(lot).fiche.split('/')), texte);
    nestorDuLot(d);
    d.relance = undefined;
    d.refusSuite = 0;
    d.consigneDavid = undefined;
    const bilan = deps.etat.bilanAppelsIA(prefixeMotif(d.entree.projet, lot, ctx.tache.id));
    return { issue: 'ok', sortie: { fiche: fichiersNestorDuLot(lot).fiche, appels: bilan.appels, tokens: bilan.totalEntree + bilan.sortie }, contexte: d };
  });

  // ----- Supervision (M14) : contrôles déterministes puis appel de cohérence ; décisions de David appliquées au plan -----
  const supervision = proteger('supervision', async (ctx, d) => {
    const lot = d.entree.lot;
    const dossier = d.worktree!;
    if (ctx.etape === 'appliquer') {
      const dec = decisionDe(ctx.precedent);
      const decisions = dec?.oui ? ((dec.details as DecisionEcart[] | undefined) ?? []) : [];
      const refus: string[] = [];
      for (const x of decisions) {
        try {
          const e = trancherEcart(dossier, x);
          d.decisions.push(`Écart ${e.id} ${e.etat === 'accepte' ? 'accepté' : 'refusé'}${e.motif ? ` : ${e.motif}` : ''}`);
        } catch (err) {
          refus.push(`${x.id} : ${message(err)}`);
        }
      }
      // Seuls les écarts encore ouverts restent à afficher et à compter.
      const registre = nestorDuLot(d).plan.ecarts;
      d.supervision!.ecarts = d.supervision!.ecarts.filter((e) => registre.find((r) => r.id === e.id)?.etat === 'ouvert');
      noterDernier(d);
      d.arbre = await arbreTravail(dossier, lot);
      return { issue: 'ok', sortie: { tranches: decisions.length - refus.length, ouverts: d.supervision!.ecarts.length, ...(refus.length ? { refus } : {}) }, contexte: d };
    }

    const n = nestorDuLot(d);
    const controles = await controlesPlan(dossier, lot);
    const plan = d.plan!;
    const derniere = d.checklists.at(-1);
    for (const p of ['P0', 'P1'] as const) if (d.portes[p]?.statut !== 'ok') controles.ecarts.push(`Preuve absente : porte ${p} non passée`);
    if (!derniere?.ok) controles.ecarts.push('Preuve absente : checklist de David non validée');
    const permis = new Set([...fichiersPermis(d), ...(d.verrou?.fichiers ?? [])]);
    const hors = (await fichiersChanges(dossier)).filter((f) => !permis.has(f) && !estFichierNestorDuLot(lot, f));
    if (hors.length) controles.ecarts.push(`Fichiers changés hors du plan du lot : ${hors.join(', ')}`);

    const fiche = lireFicheLot(lireLF(path.join(dossier, ...fichiersNestorDuLot(lot).fiche.split('/'))));
    const rubriques = ['Ce qui a été fait', 'Décisions', 'Limites connues', 'Comment vérifier'].map((r) => `### ${r}\n${(fiche.rubriques as Record<string, string | undefined>)[r] ?? ''}`);
    const arbre = await arbreTravail(dossier, lot);
    const diff = await diffDuLot(dossier, arbre, undefined, [...(d.verrou?.fichiers ?? []), '.nestor']);
    let reponse: string;
    try {
      reponse = await appelerSupervision(
        deps.ia,
        dossier,
        lot,
        {
          demande: d.entree.demande,
          rapport: [...rubriques, `Fichiers du plan du lot : ${fichiersDuPlan(plan).join(', ')}`, `Checklist : ${derniere?.ok ? 'tout OK' : 'non validée'}`].join('\n\n'),
          diff: `${diff.stat}\n\n${diff.diff}`,
        },
        `${prefixeMotif(d.entree.projet, lot, ctx.tache.id)}supervision`,
        ctx.dossierPreuves,
      );
    } catch (e) {
      if (e instanceof ErreurIA) return bloquer(d, `IA (supervision) : ${e.code} : ${e.message}`, 'supervision');
      throw e;
    }
    fs.writeFileSync(path.join(preuvesDuLot(d), `${nomPreuve(ctx)}.reponse.txt`), reponse, 'utf8');
    const lu = lireReponseSupervision(reponse, n);
    if (!lu.ok) return relancer(d, 'supervision', 'réponse de supervision illisible', '', lu.problemes, reponse);
    const constats = [...controles.ecarts.map((texte) => ({ source: 'controle' as const, texte, lots: [] })), ...lu.constats];
    const ecarts = enregistrerEcarts(dossier, lot, constats, new Date().toISOString().slice(0, 10));
    const maitre = n.projet.plan_maitre;
    d.supervision = { ecarts, nonControle: controles.nonControle, ...(maitre ? { maitre } : {}) };
    d.relance = undefined;
    d.refusSuite = 0;
    noterDernier(d);
    d.arbre = await arbreTravail(dossier, lot);
    const sortie = { ecarts: ecarts.length ? ecarts.map((e) => `${e.id} : ${e.texte}`) : 'rien ne dérive' };
    return { issue: ecarts.length && !maitre ? 'ecarts' : 'ok', sortie, contexte: d };
  });

  function noterDernier(d: DonneesLot): void {
    const s = d.supervision!;
    noterControle(deps.donnees, d.entree.projet, {
      lot: d.entree.lot, le: Date.now(), ecarts: s.ecarts.map((e) => ({ id: e.id, texte: e.texte })), nonControle: s.nonControle,
    });
  }

  function texteePreuves(d: DonneesLot): string {
    const dossier = preuvesDuLot(d);
    const rel = fichiersNestorDuLot(d.entree.lot).preuves;
    const fichiers = fs.existsSync(dossier) ? fs.readdirSync(dossier).filter((f) => !f.endsWith('.sortie.log')).sort() : [];
    const portes = (['P0', 'P1'] as const).filter((p) => d.portes[p]).map((p) => `- ${p} : \`${d.portes[p]!.preuve}\` (${d.portes[p]!.statut})`);
    return [
      `Dossier \`${rel}/\` (versionné avec le lot) : ${fichiers.length} fichier(s) — réponses de l'IA (\`*.reponse.txt\`), patchs appliqués (\`*.patch\`), résultats des commandes (\`*.resultat.json\`).`,
      'Les sorties complètes des commandes (`*.sortie.log`) restent sur le PC (non versionnées).',
      '',
      'Dernières portes :',
      '',
      ...(portes.length ? portes : ['- (aucune)']),
      '',
      `Checklist fonctionnelle : ${d.checklists.length} passage(s), dernier ${d.checklists.at(-1)?.ok ? 'tout OK' : 'KO'}.`,
    ].join('\n');
  }

  async function texteLiens(d: DonneesLot): Promise<string> {
    const branche = brancheLot(d.entree.lot);
    let depot = '';
    try {
      const slug = await depotDuRemote(d.worktree!);
      depot = ` — https://github.com/${slug}/tree/${branche}`;
    } catch {
      // remote absent ou hors GitHub : pas de lien
    }
    return [
      `- Branche : \`${branche}\` vers \`${d.base}\`${depot}`,
      `- Demande de fusion : ouverte par Nestor après la validation du lot (son adresse est donnée par \`npm run projet -- lot voir\`)`,
      d.origine ? `- Lot d'origine : ${d.origine} (\`.nestor/lots/${d.origine}.md\`)` : `- Lot d'origine : aucun (type ${d.type})`,
    ].join('\n');
  }

  function texteCout(d: DonneesLot, tache: Tache): string {
    const lignesParEtape = (b: BilanAppels) => b.parEtape.map((e) => `- ${texteEtapeCout(e)}`);
    const b = deps.etat.bilanAppelsIA(prefixeMotif(d.entree.projet, d.entree.lot, tache.id));
    const nb = (x: number) => x.toLocaleString('fr-FR');
    const duree = (ms: number) => {
      const s = Math.round(ms / 1000);
      return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
    };
    return [
      `- Appels d'IA : ${b.appels} (${b.parModele.map((m) => `${m.modele} : ${m.appels}`).join(', ') || 'aucun'}), dont ${b.erreurs} en erreur`,
      `- Tokens d'entrée : ${nb(b.totalEntree)} (${nb(b.entree)} nouveaux, ${nb(b.cacheCreation)} écrits en cache, ${nb(b.cacheLecture)} lus en cache)`,
      `- Tokens de sortie : ${nb(b.sortie)}`,
      `- Total : ${nb(b.totalEntree + b.sortie)} tokens`,
      ...lignesParEtape(b),
      `- Durée des appels d'IA : ${duree(b.dureeMs)} ; durée du lot, attentes de David comprises : ${duree(Date.now() - tache.creeLe)}`,
      `- Coût indiqué par Claude Code : ${b.coutUsd === null ? 'inconnu' : `${b.coutUsd.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`} (abonnement : indicatif)`,
      '',
      `Relevé par Nestor dans la table appels_ia (motif « ${prefixeMotif(d.entree.projet, d.entree.lot, tache.id).trim()} … »), jusqu'à l'écriture de cette fiche.`,
    ].join('\n');
  }

  // ----- Livrer : contrôle de dérive, état valide, commit sans attribution, push, demande de fusion -----
  const livrerSansCommit = proteger('livrer', async (_ctx, d) => {
    if (d.livraison?.commit) return { issue: 'ok', contexte: d };
    const lot = d.entree.lot;
    const dossier = d.worktree!;
    const n = nestorDuLot(d);
    const suivi = deps.config().projets.find((p) => p.id === d.entree.projet);
    if (!suivi) return bloquer(d, `Projet ${d.entree.projet} absent de config.yaml`, 'livrer');
    d.livraison ??= {};
    // Fichiers touchés par les patchs, fichiers de verrou mis à jour par Nestor, fichiers .nestor/ du lot.
    const touches = new Set([...d.touches, ...(d.verrou?.fichiers ?? [])]);
    const permis = (f: string) => touches.has(f) || estFichierNestorDuLot(lot, f);
    const n2 = fichiersNestorDuLot(lot);
    const duPlan = (f: string) => f === n2.plan || f === n2.planMd;
    let changes = await fichiersChanges(dossier);
    const hors = changes.filter((f) => !permis(f));
    if (hors.length) return bloquer(d, `Dérive : fichiers changés hors du lot (ni touchés par les patchs, ni preuves) : ${hors.join(', ')}`, 'livrer');
    // Étape relancée (arrêt de Nestor) : le commit du code, voire celui du plan, peuvent déjà être faits.
    const journalGit = await git(dossier, ['log', '-2', '--format=%H %s']);
    const [tete, avant] = journalGit.sortie.toString('utf8').trim().split('\n').map((l) => ({ sha: l.slice(0, 40), sujet: l.slice(41) }));
    const planCommite = tete?.sujet.startsWith(`${lot} : plan, commit `) ?? false;
    let code = planCommite ? avant?.sha : tete?.sujet.startsWith(`${lot} : `) && changes.every(duPlan) ? tete.sha : undefined;
    if (!code) {
      if (!changes.length) return bloquer(d, 'Rien à commiter et aucun commit du lot sur la branche', 'livrer');
      setEtat(d, 'valide');
      const titre = trouverLot(n.plan, lot)?.titre ?? d.titre!;
      code = (await commiterLot(dossier, (f) => messageCommit(lot, titre, f), { permis })).commit;
    }
    d.etat = 'valide';
    d.livraison.commit = code;
    // Second commit : le hash du commit du code écrit dans le plan (un commit ne peut pas contenir son propre hash).
    if (!planCommite) {
      ecrirePlanLot(dossier, lot, { commit: code.slice(0, 7) });
      changes = await fichiersChanges(dossier);
      if (changes.length) await commiterLot(dossier, () => `${lot} : plan, commit ${code.slice(0, 7)}\n`, { permis: duPlan });
    }
    return { issue: 'ok', contexte: d };
  });

  /** Après le commit : un échec bloque le lot sans toucher aux fichiers commités (état « valide » gardé). */
  const livrer: Gestionnaire = async (ctx) => {
    const r = await livrerSansCommit(ctx);
    if (r.issue !== 'ok') return r;
    const d = r.contexte as DonneesLot;
    try {
      return await pousserEtDemander(d);
    } catch (e) {
      return bloquer(d, `livrer (commit ${d.livraison!.commit!.slice(0, 7)} fait) : ${message(e)}`, 'livrer', false);
    }
  };

  async function pousserEtDemander(d: DonneesLot): Promise<ResultatEtape> {
    const lot = d.entree.lot;
    const dossier = d.worktree!;
    const suivi = deps.config().projets.find((p) => p.id === d.entree.projet);
    if (!suivi) throw new Error(`Projet ${d.entree.projet} absent de config.yaml`);
    await pousserLot({ depot: d.depot!, donnees: deps.donnees, projet: d.entree.projet, lot });
    const forge = forgeDe(suivi.forge);
    const branche = brancheLot(lot);
    let demande = await forge.demandeDeBranche(dossier, branche);
    if (demande?.etat !== 'ouverte') {
      const f = lireFicheLot(lireLF(path.join(dossier, ...fichiersNestorDuLot(lot).fiche.split('/'))));
      const corps = [
        `Demande de fusion créée par Nestor : lot ${lot} (module ${d.module}, type ${d.type}), branche \`${branche}\` vers \`${d.base}\`.`,
        '',
        '## Objectif',
        '',
        f.rubriques['Objectif'] ?? '',
        '',
        '## Comment vérifier',
        '',
        f.rubriques['Comment vérifier'] ?? '',
        '',
        '## Coût',
        '',
        f.rubriques['Coût'] ?? '',
        '',
        `Fiche complète : \`${fichiersNestorDuLot(lot).fiche}\``,
        '',
      ].join('\n');
      demande = await forge.creerDemande({ depot: dossier, branche, base: d.base!, titre: `${lot} : ${d.titre}`, corps });
    }
    d.livraison!.demande = demande;
    d.decisions.push(`Lot validé : commit ${d.livraison!.commit!.slice(0, 7)}, demande #${demande.numero}`);
    return { issue: 'ok', sortie: { commit: d.livraison!.commit, demande }, contexte: d };
  }

  // ----- Reprendre après un blocage (oui de David, consigne éventuelle) -----
  const reprendre = proteger('code', async (ctx, d) => {
    const dec = decisionDe(ctx.precedent);
    const b = d.blocage ?? { raison: '(inconnue)', reprise: (d.plan ? 'code' : d.worktree ? 'plan' : 'preparer') as Reprise, etat: d.etat ?? 'en-cours' };
    const commentaire = dec?.commentaire ?? '';
    d.decisions.push(`Lot débloqué (${b.raison.slice(0, 300)})${commentaire ? ` : ${commentaire}` : ''}`);
    resetCompteurs(d);
    d.nbBesoins = 0;
    if (b.reprise === 'code' && !d.travail && !d.relance && !d.horsPlan && commentaire) {
      nouveauTravail(d, { mode: 'correction', motif: 'David demande une correction', texte: commentaire });
    } else if (commentaire) d.consigneDavid = commentaire;
    if (d.worktree && fs.existsSync(d.worktree) && d.arbre) {
      // Le dossier de travail est pris tel que David l'a laissé : ses changements dans les fichiers permis sont gardés.
      const courant = await arbreTravail(d.worktree, d.entree.lot);
      if (courant !== d.arbre) {
        const ecarts = await differences(d.worktree, d.arbre, courant);
        const permis = new Set(fichiersPermis(d));
        d.touches = [...new Set([...d.touches, ...ecarts.filter((e) => permis.has(e))])].sort();
        d.decisions.push(`Changements du dossier de travail gardés à la reprise : ${ecarts.join(', ')}`);
        d.arbre = courant;
      }
    }
    if (d.worktree && d.etat === 'bloque') setEtat(d, b.etat);
    d.blocage = undefined;
    return { issue: b.reprise, sortie: { reprise: b.reprise }, contexte: d };
  });

  return {
    'lot-preparer': preparer,
    'lot-plan': plan,
    'lot-code': code,
    'lot-porte': porte,
    'lot-fiche': fiche,
    'lot-supervision': supervision,
    'lot-livrer': livrer,
    'lot-reprendre': reprendre,
  };
}

/** Gestionnaires inertes : outils en ligne de commande (ajout de tâche, décisions), jamais le travailleur. */
export function gestionnairesLotInertes(): Record<(typeof TYPES_ETAPES_LOT)[number], Gestionnaire> {
  const inerte: Gestionnaire = async () => {
    throw new Error("Étape de lot lancée hors du serveur de Nestor : seul le travailleur de Nestor fait avancer les lots");
  };
  return Object.fromEntries(TYPES_ETAPES_LOT.map((t) => [t, inerte])) as Record<(typeof TYPES_ETAPES_LOT)[number], Gestionnaire>;
}

/** Annulation d'un lot : sa tâche en attente de David est terminée (elle ne compte plus dans « À faire pour moi »). Rend son numéro. */
export function terminerAttenteLot(file: FileTaches, projet: string, lot: string): number | undefined {
  const tache = file.liste(1000).find((t) => {
    const e = t.entree as { projet?: string; lot?: string } | null;
    return t.machine === NOM_MACHINE_LOT && t.etat === 'attente' && e?.projet === projet && e?.lot === lot;
  });
  if (!tache) return undefined;
  file.terminerAttente(tache.id, `Lot ${projet}/${lot} annulé`);
  return tache.id;
}
