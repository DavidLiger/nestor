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

const schemaPhase = z.object({ id, titre: texte, objectif: z.string().optional(), lots: z.array(schemaLot).default([]) }).strict();

export const schemaPlanMaitre = z
  .object({ phases: z.array(schemaPhase) })
  .strict()
  .superRefine((p, ctx) => {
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

export const lotsDuPlan = (p: PlanMaitre): (LotPlan & { phase: string })[] => p.phases.flatMap((ph) => ph.lots.map((l) => ({ ...l, phase: ph.id })));

export const trouverLot = (p: PlanMaitre, idLot: string): (LotPlan & { phase: string }) | undefined => lotsDuPlan(p).find((l) => l.id === idLot);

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
  return lignes.join('\n') + '\n';
}
