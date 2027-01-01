/**
 * Plan d'un lot (L1-06) : rendu par l'IA en YAML, contrôlé par Nestor (zod), écrit dans .nestor/lots/<id>.md.
 */
import YAML from 'yaml';
import { z } from 'zod';
import { raisonCheminInterdit } from '../patchs/chemins.js';
import { estExclu } from '../patchs/extraction.js';
import type { EnteteLot, FicheLot, RubriqueFiche } from '../projets/formats.js';

const texte = z.string().trim().min(1, 'texte vide');
const chemin = z.string().superRefine((c, ctx) => {
  const raison = raisonCheminInterdit(c);
  if (raison) ctx.addIssue({ code: 'custom', message: `chemin refusé : ${c} (${raison})` });
  else if (/^\.nestor(\/|$)/i.test(c)) ctx.addIssue({ code: 'custom', message: `chemin refusé : ${c} (.nestor/ est tenu par Nestor)` });
});

export const schemaPlan = z
  .object({
    specification: z.object({ objectif: texte, criteres: z.array(texte).min(1, "au moins un critère d'acceptation") }).strict(),
    /** Fichiers du projet créés ou modifiés (hors tests). */
    fichiers: z.array(chemin).min(1, 'au moins un fichier'),
    /** Fichiers de tests créés ou modifiés ; P1 les lance (vide : suite complète). */
    tests: z.array(chemin).default([]),
    /** Dépendances ajoutées ou changées (nom, version, raison) ; signalées à David à la validation du plan. */
    dependances: z.array(texte).default([]),
    taches: z.array(z.object({ titre: texte, fichiers: z.array(chemin).min(1) }).strict()).min(1, 'au moins une tâche'),
    checklist: z.array(z.object({ preparation: texte, manipulation: texte, attendu: texte }).strict()).min(1, 'au moins une ligne de checklist'),
  })
  .strict()
  .superRefine((p, ctx) => {
    const doublons = (l: string[]) => l.filter((x, i) => l.indexOf(x) !== i);
    for (const d of doublons([...p.fichiers, ...p.tests])) ctx.addIssue({ code: 'custom', path: ['fichiers'], message: `${d} en double (fichiers et tests)` });
    const tous = new Set([...p.fichiers, ...p.tests]);
    const couverts = new Set<string>();
    p.taches.forEach((t, i) => {
      for (const f of t.fichiers) {
        if (!tous.has(f)) ctx.addIssue({ code: 'custom', path: ['taches', i, 'fichiers'], message: `${f} absent de fichiers et de tests` });
        couverts.add(f);
      }
    });
    for (const f of tous) if (!couverts.has(f)) ctx.addIssue({ code: 'custom', path: ['taches'], message: `${f} n'est dans aucune tâche` });
  });

export type PlanLot = z.infer<typeof schemaPlan>;

/** Fichiers que les patchs du lot peuvent toucher : fichiers et tests du plan. */
export const fichiersDuPlan = (p: PlanLot): string[] => [...new Set([...p.fichiers, ...p.tests])];

/** Réponse entière dans un bloc ``` : contenu du bloc ; sinon le texte tel quel. */
export function sansBlocCode(reponse: string): string {
  const t = reponse.replace(/\r\n/g, '\n').trim();
  const m = /^```[a-zA-Z]*\n([\s\S]*?)\n```$/.exec(t);
  return m ? m[1] : t;
}

export type LecturePlan = { ok: true; plan: PlanLot } | { ok: false; problemes: string[] };

/** Lit le plan rendu par l'IA ; motifs : exclusions d'extraction (fichiers que l'IA ne verrait pas). */
export function lirePlan(reponse: string, motifsExclus: readonly string[] = []): LecturePlan {
  let brut: unknown;
  try {
    brut = YAML.parse(sansBlocCode(reponse));
  } catch (e) {
    return { ok: false, problemes: [`YAML illisible : ${(e as Error).message.split('\n')[0]}`] };
  }
  const r = schemaPlan.safeParse(brut);
  if (!r.success) return { ok: false, problemes: r.error.issues.map((i) => `${i.path.length ? i.path.join('.') + ' : ' : ''}${i.message}`) };
  const exclus = fichiersDuPlan(r.data).filter((f) => estExclu(f, motifsExclus));
  if (exclus.length) return { ok: false, problemes: exclus.map((f) => `${f} : fichier exclu de l'extraction (secret ou généré), interdit au plan`) };
  return { ok: true, plan: r.data };
}

export interface CommandesReelles {
  /** Scripts de package.json ; null sans package.json. */
  scripts: readonly string[] | null;
  /** Fichiers du dépôt (au commit) et fichiers du plan, relatifs à la racine, séparés par « / ». */
  fichiers: readonly string[];
}

const RE_NPM = /\bnpm(?:\.cmd)?\s+(?:run(?:-script)?\s+([^\s`"'«»]+)|(test|start)\b)/g;
const RE_SCRIPT_WINDOWS = /(?:^|[\s`"'«(])((?:\.?[\w.-]+[\\/])*[\w.-]+\.(?:cmd|bat|ps1))(?=$|[\s`"'».,;:)])/gi;
const normaliser = (c: string) => c.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

/**
 * Contrôle déterministe des commandes de la checklist (L1-07e) : « npm run x » (et npm test / start) doit être
 * un script de package.json ; un script .cmd, .bat ou .ps1 cité par un chemin relatif doit exister dans le dépôt
 * ou dans le plan (nom seul : comparé aux noms des fichiers). Non contrôlés : chemins absolus, sous-commandes
 * et options, clics. Si package.json est dans le plan, ses scripts peuvent changer : npm n'est pas contrôlé.
 */
export function problemesCommandes(plan: PlanLot, reelles: CommandesReelles): string[] {
  const problemes: string[] = [];
  const chemins = new Set(reelles.fichiers.map(normaliser));
  const noms = new Set(reelles.fichiers.map((f) => normaliser(f).split('/').pop()!));
  const npmLibre = fichiersDuPlan(plan).includes('package.json');
  plan.checklist.forEach((l, i) => {
    for (const champ of ['preparation', 'manipulation'] as const) {
      const texte = l[champ];
      if (!npmLibre) {
        for (const m of texte.matchAll(RE_NPM)) {
          const script = (m[1] ?? m[2]).replace(/[.,;:)]+$/, '');
          if (script.startsWith('-')) continue;
          if (reelles.scripts === null) problemes.push(`checklist, ligne ${i + 1} (${champ}) : « npm ${m[1] ? 'run ' : ''}${script} » cité, mais le projet n'a pas de package.json`);
          else if (!reelles.scripts.includes(script)) {
            problemes.push(`checklist, ligne ${i + 1} (${champ}) : script npm « ${script} » absent de package.json (scripts : ${reelles.scripts.join(', ') || 'aucun'})`);
          }
        }
      }
      for (const m of texte.matchAll(RE_SCRIPT_WINDOWS)) {
        const c = normaliser(m[1]);
        const trouve = c.includes('/') ? chemins.has(c) : noms.has(c);
        if (!trouve) problemes.push(`checklist, ligne ${i + 1} (${champ}) : script « ${m[1]} » absent du dépôt et du plan`);
      }
    }
  });
  return [...new Set(problemes)];
}

/** Plan en YAML (pour les consignes et les preuves). */
export const planEnYaml = (p: Partial<PlanLot>): string => YAML.stringify(p, { lineWidth: 0 });

/** Exemple donné à l'IA dans la consigne du plan. */
export const EXEMPLE_PLAN = `specification:
  objectif: Ajouter la commande « au revoir » à l'outil.
  criteres:
    - "node dist/index.js --au-revoir David affiche « Au revoir, David ! »"
    - Les tests Vitest de la fonction passent.
fichiers:
  - src/au-revoir.ts
  - src/index.ts
tests:
  - tests/au-revoir.test.ts
dependances: []
taches:
  - titre: Fonction auRevoir et ses tests
    fichiers: [src/au-revoir.ts, tests/au-revoir.test.ts]
  - titre: Option --au-revoir dans index.ts
    fichiers: [src/index.ts]
checklist:
  - preparation: Ouvrir une invite de commandes dans le dossier du lot et lancer npm run build.
    manipulation: Taper node dist/index.js --au-revoir David puis Entrée.
    attendu: La console affiche « Au revoir, David ! ».
`;

const liste = (l: readonly string[], vide: string) => (l.length ? l.map((x) => `- \`${x}\``).join('\n') : vide);

/** Rubriques du plan pour .nestor/lots/<id>.md. */
export function rubriquesDuPlan(p: PlanLot, demande: string): Pick<FicheLot['rubriques'], 'Spécification' | 'Plan' | 'Tâches' | 'Checklist fonctionnelle'> {
  const cite = demande.trim().split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
  return {
    Spécification: [
      'Demande de David :',
      '',
      cite,
      '',
      `Objectif : ${p.specification.objectif}`,
      '',
      "Critères d'acceptation :",
      '',
      ...p.specification.criteres.map((c) => `- ${c}`),
    ].join('\n'),
    Plan: [
      'Fichiers :',
      '',
      liste(p.fichiers, '- (aucun)'),
      '',
      'Tests :',
      '',
      liste(p.tests, '- aucun (P1 : suite complète du projet)'),
      ...(p.dependances.length ? ['', 'Dépendances ajoutées ou changées :', '', ...p.dependances.map((x) => `- ${x}`)] : []),
    ].join('\n'),
    Tâches: p.taches.map((t, i) => `${i + 1}. ${t.titre} (${t.fichiers.map((f) => `\`${f}\``).join(', ')})`).join('\n'),
    'Checklist fonctionnelle': p.checklist
      .map((c, i) => [`${i + 1}. Préparation : ${c.preparation}`, `   Manipulation : ${c.manipulation}`, `   Résultat attendu : ${c.attendu}`].join('\n'))
      .join('\n'),
  };
}

/** En-tête de la fiche d'après le plan. */
export function entetePlan(base: Omit<EnteteLot, 'fichiers' | 'tests'>, p: PlanLot): EnteteLot {
  return { ...base, fichiers: p.fichiers, tests: p.tests };
}

/** Rubriques de la fiche écrites par l'IA ; Preuves, Liens et Coût sont écrits par Nestor. */
export const schemaFicheIA = z
  .object({ objectif: texte, fait: texte, decisions: texte, limites: texte, verifier: texte })
  .strict();
export type FicheIA = z.infer<typeof schemaFicheIA>;
export const RUBRIQUES_IA: Record<keyof FicheIA, RubriqueFiche> = {
  objectif: 'Objectif',
  fait: 'Ce qui a été fait',
  decisions: 'Décisions',
  limites: 'Limites connues',
  verifier: 'Comment vérifier',
};

export type LectureFiche = { ok: true; fiche: FicheIA } | { ok: false; problemes: string[] };

export function lireFicheIA(reponse: string): LectureFiche {
  let brut: unknown;
  try {
    brut = YAML.parse(sansBlocCode(reponse));
  } catch (e) {
    return { ok: false, problemes: [`YAML illisible : ${(e as Error).message.split('\n')[0]}`] };
  }
  const r = schemaFicheIA.safeParse(brut);
  if (!r.success) return { ok: false, problemes: r.error.issues.map((i) => `${i.path.length ? i.path.join('.') + ' : ' : ''}${i.message}`) };
  // Un titre « ## » dans une rubrique casserait la fiche.
  const titres = Object.entries(r.data).filter(([, v]) => /^#{1,2}\s/m.test(v)).map(([k]) => k);
  if (titres.length) return { ok: false, problemes: titres.map((k) => `${k} : pas de titre « # » ou « ## » dans une rubrique (utiliser ### ou du gras)`) };
  return { ok: true, fiche: r.data };
}
