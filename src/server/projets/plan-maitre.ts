/**
 * Plan maître d'un projet (M14, lot L1-07c1) : .nestor/plan.yaml (phases > lots > tâches > sous-tâches),
 * et .nestor/PLAN.md généré. États et commits y sont écrits par Nestor, jamais à la main.
 * Un lot qui n'est pas dans le plan ne se lance pas.
 */
import YAML from 'yaml';
import { z } from 'zod';

export const TYPES_LOT = ['nouveau', 'reprise', 'correctif', 'conception'] as const;
/** à venir, en cours, à tester, en revue, bloqué, validé, livré, abandonné. */
export const ETATS_LOT = ['a-venir', 'en-cours', 'a-tester', 'en-revue', 'bloque', 'valide', 'livre', 'abandonne'] as const;
export type EtatLot = (typeof ETATS_LOT)[number];
export const MENEURS = ['conversation', 'nestor', 'supervision'] as const;
/** Types de lot pour lesquels l'origine (lot repris ou corrigé) a un sens ; obligatoire pour une reprise. */
export const TYPES_AVEC_ORIGINE = ['reprise', 'correctif'] as const;

/** Identifiant d'un lot du plan : le point est permis (L1-06.1), mais un tel lot ne se lance pas (voir ID). */
export const ID_PLAN = /^[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*$/;
const id = z.string().regex(ID_PLAN, 'identifiant attendu : lettres, chiffres, séparés par - _ ou . (ex. BAS-01)');
const texte = z.string().trim().min(1, 'texte vide');

const schemaSousTache = z.object({ titre: texte, fait: z.boolean().default(false) }).strict();
const schemaTache = z.object({ titre: texte, fait: z.boolean().default(false), sous_taches: z.array(schemaSousTache).default([]) }).strict();

const schemaLot = z
  .object({
    id,
    titre: texte,
    /** Module de modules.yaml ; obligatoire pour lancer le lot. */
    module: id.optional(),
    type: z.enum(TYPES_LOT).default('nouveau'),
    origine: id.optional(),
    mene: z.enum(MENEURS).optional(),
    etat: z.enum(ETATS_LOT),
    commit: z.string().regex(/^[0-9a-f]{7,40}$/, 'hash de commit attendu').optional(),
    contenu: z.string().optional(),
    ecrans: z.string().optional(),
    preuve: z.string().optional(),
    taches: z.array(schemaTache).default([]),
  })
  .strict();

/** Champs d'un lot qu'une proposition de la supervision peut changer (jamais l'état, le commit ni les tâches). */
export const CHAMPS_PROPOSABLES = ['titre', 'contenu', 'preuve'] as const;
export const ETATS_ECART = ['ouvert', 'accepte', 'refuse'] as const;

export const schemaProposition = z.discriminatedUnion('type', [
  z.object({ type: z.literal('champ'), lot: id, champ: z.enum(CHAMPS_PROPOSABLES), avant: z.string(), apres: texte }).strict(),
  z.object({ type: z.literal('nouveau-lot'), phase: id, lot: z.object({ id, titre: texte, module: id, contenu: texte, preuve: texte.optional() }).strict() }).strict(),
]);

/** Registre des écarts (M14) : un écart « ouvert » bloque les lots qu'il nomme. */
const schemaEcart = z
  .object({
    id: texte,
    le: texte,
    /** Lot dont la supervision a relevé l'écart. */
    lot: id,
    source: z.enum(['controle', 'coherence']),
    texte,
    preuve: z.string().optional(),
    lots: z.array(id).default([]),
    proposition: schemaProposition.optional(),
    etat: z.enum(ETATS_ECART),
    motif: z.string().optional(),
  })
  .strict();

const schemaPhase = z.object({ id, titre: texte, objectif: z.string().optional(), lots: z.array(schemaLot).default([]) }).strict();

export const schemaPlanMaitre = z
  .object({ phases: z.array(schemaPhase), ecarts: z.array(schemaEcart).default([]) })
  .strict()
  .superRefine((p, ctx) => {
    const ecarts = new Set<string>();
    p.ecarts.forEach((e, i) => {
      if (ecarts.has(e.id)) ctx.addIssue({ code: 'custom', path: ['ecarts', i, 'id'], message: `écart ${e.id} en double` });
      ecarts.add(e.id);
    });
    const phases = new Set<string>();
    const lots = new Set<string>();
    p.phases.forEach((ph, i) => {
      if (phases.has(ph.id)) ctx.addIssue({ code: 'custom', path: ['phases', i, 'id'], message: `phase ${ph.id} en double` });
      phases.add(ph.id);
      ph.lots.forEach((l, j) => {
        if (lots.has(l.id)) ctx.addIssue({ code: 'custom', path: ['phases', i, 'lots', j, 'id'], message: `lot ${l.id} en double` });
        lots.add(l.id);
      });
    });
    p.phases.forEach((ph, i) =>
      ph.lots.forEach((l, j) => {
        if (l.origine === undefined) return;
        const ici = ['phases', i, 'lots', j, 'origine'];
        if (!(TYPES_AVEC_ORIGINE as readonly string[]).includes(l.type)) ctx.addIssue({ code: 'custom', path: ici, message: `origine sans objet pour un lot ${l.type} (${TYPES_AVEC_ORIGINE.join(', ')} seulement)` });
        else if (l.origine === l.id || !lots.has(l.origine)) ctx.addIssue({ code: 'custom', path: ici, message: `origine ${l.origine} inconnue` });
      }),
    );
  });

export type PlanMaitre = z.infer<typeof schemaPlanMaitre>;
export type LotPlan = z.infer<typeof schemaLot>;
export type TachePlan = z.infer<typeof schemaTache>;
export type Ecart = z.infer<typeof schemaEcart>;
export type Proposition = z.infer<typeof schemaProposition>;

export const lotsDuPlan = (p: PlanMaitre): (LotPlan & { phase: string })[] => p.phases.flatMap((ph) => ph.lots.map((l) => ({ ...l, phase: ph.id })));

export const trouverLot = (p: PlanMaitre, idLot: string): (LotPlan & { phase: string }) | undefined => lotsDuPlan(p).find((l) => l.id === idLot);

/** Écarts non tranchés qui concernent un lot. */
export const ecartsBloquants = (p: PlanMaitre, idLot: string): Ecart[] => p.ecarts.filter((e) => e.etat === 'ouvert' && e.lots.includes(idLot));

export function raisonBlocageEcart(p: PlanMaitre, idLot: string): string | undefined {
  const b = ecartsBloquants(p, idLot);
  return b.length ? `Lot ${idLot} bloqué par ${b.length} écart(s) non tranché(s) : ${b.map((e) => `${e.id} (${e.texte})`).join(' ; ')}` : undefined;
}

/** Une ligne qui dit ce que ferait une proposition. */
export function texteProposition(p: Proposition): string {
  if (p.type === 'champ') return `${p.lot}, ${p.champ} : « ${p.avant} » → « ${p.apres} »`;
  return `nouveau lot ${p.lot.id} en phase ${p.phase} (module ${p.lot.module}) : ${p.lot.titre} — ${p.lot.contenu}`;
}

/**
 * Registre des écarts récrit dans plan.yaml (texte LF), forme du reste gardée. `proposition` : appliquée au plan
 * dans le même texte (écart accepté) ; refusée si le champ a changé depuis que l'écart a été relevé.
 */
export function ecrireEcartsDansTexte(texteYaml: string, ecarts: Ecart[], appliquees: Proposition[] = []): string {
  const doc = YAML.parseDocument(texteYaml.replace(/\r\n/g, '\n'));
  for (const p of appliquees) {
    const brut = doc.toJS() as { phases: { id: unknown; lots?: Record<string, unknown>[] }[] };
    if (p.type === 'champ') {
      const i = brut.phases.findIndex((ph) => (ph.lots ?? []).some((l) => String(l.id) === p.lot));
      if (i < 0) throw new Error(`lot ${p.lot} absent du plan`);
      const j = brut.phases[i].lots!.findIndex((l) => String(l.id) === p.lot);
      if (String(brut.phases[i].lots![j][p.champ] ?? '').trim() !== p.avant.trim()) throw new Error(`${p.champ} du lot ${p.lot} a changé depuis la proposition`);
      doc.setIn(['phases', i, 'lots', j, p.champ], p.apres);
    } else {
      const i = brut.phases.findIndex((ph) => String(ph.id) === p.phase);
      if (i < 0) throw new Error(`phase ${p.phase} absente du plan`);
      if (brut.phases.some((ph) => (ph.lots ?? []).some((l) => String(l.id) === p.lot.id))) throw new Error(`lot ${p.lot.id} déjà dans le plan`);
      const { preuve, ...lot } = p.lot;
      doc.addIn(['phases', i, 'lots'], doc.createNode({ ...lot, type: 'nouveau', etat: 'a-venir', ...(preuve ? { preuve } : {}) }));
    }
  }
  if (ecarts.length) doc.set('ecarts', doc.createNode(ecarts));
  else doc.delete('ecarts');
  return doc.toString({ lineWidth: 0 });
}

/** Champs d'un lot que Nestor écrit. */
export type ChangementLot = Partial<Pick<LotPlan, 'etat' | 'commit' | 'origine' | 'taches'>>;

/** plan.yaml (texte LF) avec des champs d'un lot changés ; le reste du texte (forme, commentaires) est gardé. */
export function changerLotDansTexte(texteYaml: string, idLot: string, champs: ChangementLot): string {
  const doc = YAML.parseDocument(texteYaml.replace(/\r\n/g, '\n'));
  const brut = doc.toJS() as { phases?: { lots?: { id?: string }[] }[] };
  let chemin: (string | number)[] | undefined;
  (brut.phases ?? []).forEach((ph, i) =>
    (ph.lots ?? []).forEach((l, j) => {
      if (String(l.id) === idLot) chemin = ['phases', i, 'lots', j];
    }),
  );
  if (!chemin) throw new Error(`lot ${idLot} absent du plan`);
  const lot = doc.getIn(chemin) as YAML.YAMLMap;
  for (const [cle, valeur] of Object.entries(champs)) {
    if (valeur !== undefined) lot.set(cle, Array.isArray(valeur) ? doc.createNode(valeur) : valeur);
  }
  return doc.toString({ lineWidth: 0 });
}

const MARQUES: Record<EtatLot, string> = { 'a-venir': '[ ]', 'en-cours': '[~]', 'a-tester': '[~]', 'en-revue': '[~]', bloque: '[~]', valide: '[x]', livre: '[x]', abandonne: '[-]' };
const FAITS: readonly string[] = ['valide', 'livre'];
const cellule = (t: string | undefined) => (t?.trim() ? t.trim().replace(/\r?\n/g, ' ').replace(/\|/g, '\\|') : '—');

/** Texte de PLAN.md (LF). */
export function genererPlanMd(plan: PlanMaitre, nom: string): string {
  const lignes = [
    `# ${nom} — Plan des lots`,
    '',
    '> Généré par Nestor depuis `plan.yaml` : ne pas modifier à la main.',
    '> États : `[x]` validé · `[~]` en cours · `[ ]` à venir · `[-]` abandonné.',
    '',
    '## Vue d’ensemble',
    '',
    '| Phase | Objectif | Lots validés |',
    '|---|---|---|',
  ];
  for (const ph of plan.phases) {
    const comptes = ph.lots.filter((l) => l.etat !== 'abandonne');
    lignes.push(`| ${ph.id} — ${cellule(ph.titre)} | ${cellule(ph.objectif)} | ${comptes.filter((l) => FAITS.includes(l.etat)).length} / ${comptes.length} |`);
  }
  for (const ph of plan.phases) {
    lignes.push('', `## Phase ${ph.id} — ${ph.titre}`, '', '| | Lot | Titre | Contenu | Écrans | Preuve | Mené par | Commit |', '|---|---|---|---|---|---|---|---|');
    for (const l of ph.lots) {
      const commit = l.commit ? `\`${l.commit}\`` : '—';
      lignes.push(`| ${MARQUES[l.etat]} | ${l.id} | ${cellule(l.titre)} | ${cellule(l.contenu)} | ${cellule(l.ecrans)} | ${cellule(l.preuve)} | ${l.mene ?? '—'} | ${commit} |`);
    }
    for (const l of ph.lots.filter((x) => x.taches.length)) {
      lignes.push('', `### Tâches de ${l.id}`, '');
      for (const t of l.taches) {
        lignes.push(`- [${t.fait ? 'x' : ' '}] ${t.titre}`);
        for (const s of t.sous_taches) lignes.push(`  - [${s.fait ? 'x' : ' '}] ${s.titre}`);
      }
    }
  }
  if (plan.ecarts.length) {
    lignes.push('', '## Registre des écarts', '', '| Écart | Date | Lot | Constat | Lots concernés | Proposition | État |', '|---|---|---|---|---|---|---|');
    for (const e of plan.ecarts) {
      const etat = { ouvert: 'ouvert', accepte: 'accepté', refuse: 'refusé' }[e.etat] + (e.motif ? ` : ${e.motif}` : '');
      lignes.push(`| ${cellule(e.id)} | ${cellule(e.le)} | ${e.lot} | ${cellule(e.texte)} | ${e.lots.join(', ') || '—'} | ${cellule(e.proposition && texteProposition(e.proposition))} | ${cellule(etat)} |`);
    }
  }
  return lignes.join('\n') + '\n';
}
