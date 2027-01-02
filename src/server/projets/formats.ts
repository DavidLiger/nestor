/**
 * Formats du dossier .nestor/ d'un projet (lot L1-05) :
 *   .nestor/projet.yaml      nom, capacités, profils de stack, fournisseur IA par type de tâche
 *   .nestor/modules.yaml     modules (id, titre, dépendances), sans les lots
 *   .nestor/plan.yaml        plan maître : phases, lots, tâches (plan-maitre.ts) ; PLAN.md en est généré
 *   .nestor/CONSTITUTION.md  présence obligatoire, contenu libre
 *   .nestor/lots/<id>.md     en-tête YAML (entre deux lignes « --- ») puis les rubriques du lot (plan),
 *                            suivies, une fois le lot fait, des rubriques de sa fiche (L1-06)
 *   .nestor/preuves/<lot>/   versionné, sauf les sorties complètes *.sortie.log
 *   .nestor/cache/           ignoré par Git
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import { raisonCheminInterdit } from '../patchs/chemins.js';
import { git } from '../patchs/git.js';
import { changerLotDansTexte, ETATS_LOT, lotsDuPlan, schemaPlanMaitre, trouverLot, TYPES_AVEC_ORIGINE, TYPES_LOT, type ChangementLot, type LotPlan, type PlanMaitre } from './plan-maitre.js';

export { ETATS_LOT, TYPES_AVEC_ORIGINE, TYPES_LOT, trouverLot };

/** Identifiant de module ou de lot : sert aussi de nom de dossier et de branche (nestor/<lot>). */
export const ID = /^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/;
const id = z.string().regex(ID, 'identifiant attendu : lettres, chiffres, séparés par - ou _ (ex. BAS-01)');
const texte = z.string().trim().min(1, 'texte vide');
const cheminRelatif = z.string().superRefine((c, ctx) => {
  const raison = raisonCheminInterdit(c);
  if (raison) ctx.addIssue({ code: 'custom', message: `chemin refusé (${raison})` });
});

export const RUBRIQUES_LOT = ['Spécification', 'Plan', 'Tâches', 'Checklist fonctionnelle'] as const;
/** Rubriques de la fiche, écrites par Nestor après le code (L1-06) : toutes, dans l'ordre, ou aucune. */
export const RUBRIQUES_FICHE = ['Objectif', 'Ce qui a été fait', 'Décisions', 'Limites connues', 'Comment vérifier', 'Preuves', 'Liens', 'Coût'] as const;
export type RubriqueLot = (typeof RUBRIQUES_LOT)[number];
export type RubriqueFiche = (typeof RUBRIQUES_FICHE)[number];
/** Fournisseur : « claude-cli » ou un nom déclaré dans config.yaml (ia.fournisseurs), contrôlé à l'appel. */
const choixIA = z.object({ fournisseur: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'nom de fournisseur attendu (ex. claude-cli, local)'), modele: texte }).strict();
export type ChoixIA = z.infer<typeof choixIA>;

export const schemaProjet = z
  .object({
    nom: texte,
    /** Document maître tenu hors de Nestor (ex. PLAN-LOTS.md) : Nestor affiche les écarts sans les écrire dans plan.yaml. */
    plan_maitre: texte.optional(),
    capacites: z
      .object({
        interface: texte,
        donnees: texte,
        plateformes: z.array(texte).min(1),
        livraison: texte,
        cibles: z.array(texte).min(1),
        taille: texte,
      })
      .strict(),
    profils: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'identifiant de profil attendu (ex. typescript)')).min(1),
    /** Type de tâche (plan, code, fiche…) → fournisseur + modèle. */
    ia: z
      .record(z.string().regex(/^[a-z][a-z0-9-]*$/, 'type de tâche attendu (ex. plan, code, fiche)'), choixIA)
      .refine((r) => Object.keys(r).length > 0, 'au moins un type de tâche'),
  })
  .strict();

/** Fournisseur et modèle d'un type de tâche ; type absent de projet.yaml : Claude. */
export const iaDuProjet = (projet: z.infer<typeof schemaProjet>, type: string): ChoixIA => projet.ia[type] ?? { fournisseur: 'claude-cli', modele: 'sonnet' };

const schemaModule = z
  .object({ id, titre: texte, dependances: z.array(id).default([]) })
  .strict();

export const schemaModules = z
  .object({ modules: z.array(schemaModule) })
  .strict()
  .superRefine((m, ctx) => {
    const ids = new Set<string>();
    for (const [i, mod] of m.modules.entries()) {
      if (ids.has(mod.id)) ctx.addIssue({ code: 'custom', path: ['modules', i, 'id'], message: `module ${mod.id} en double` });
      ids.add(mod.id);
    }
    for (const [i, mod] of m.modules.entries()) {
      for (const d of mod.dependances) {
        if (d === mod.id) ctx.addIssue({ code: 'custom', path: ['modules', i, 'dependances'], message: `${mod.id} dépend de lui-même` });
        else if (!ids.has(d)) ctx.addIssue({ code: 'custom', path: ['modules', i, 'dependances'], message: `dépendance inconnue : ${d}` });
      }
    }
    // Cycle de dépendances (parcours en profondeur).
    const deps = new Map(m.modules.map((mod) => [mod.id, mod.dependances]));
    const etat = new Map<string, 'encours' | 'fini'>();
    const visiter = (x: string, pile: string[]): string[] | null => {
      if (etat.get(x) === 'fini') return null;
      if (etat.get(x) === 'encours') return [...pile.slice(pile.indexOf(x)), x];
      etat.set(x, 'encours');
      for (const d of deps.get(x) ?? []) {
        if (d === x || !deps.has(d)) continue;
        const cycle = visiter(d, [...pile, x]);
        if (cycle) return cycle;
      }
      etat.set(x, 'fini');
      return null;
    };
    for (const mod of m.modules) {
      const cycle = visiter(mod.id, []);
      if (cycle) {
        ctx.addIssue({ code: 'custom', path: ['modules'], message: `dépendances en cycle : ${cycle.join(' → ')}` });
        break;
      }
    }
  });

export const schemaEnteteLot = z
  .object({
    id,
    module: id,
    type: z.enum(TYPES_LOT),
    etat: z.enum(ETATS_LOT),
    /** Lot d'origine (reprise : obligatoire, contrôlé au lancement ; correctif : facultatif). */
    origine: id.optional(),
    /** Fichiers prévus (relatifs à la racine du projet, séparés par « / »). */
    fichiers: z.array(cheminRelatif).default([]),
    /** Tests prévus. */
    tests: z.array(cheminRelatif).default([]),
  })
  .strict();

export type Projet = z.infer<typeof schemaProjet>;
export type Modules = z.infer<typeof schemaModules>;
export type EnteteLot = z.infer<typeof schemaEnteteLot>;

export interface FicheLot {
  entete: EnteteLot;
  /** Texte de chaque rubrique (sans son titre) ; celles de la fiche seulement si elle est écrite. */
  rubriques: Record<RubriqueLot, string> & Partial<Record<RubriqueFiche, string>>;
}

/** Raison pour laquelle ce lot ne peut pas être lancé par Nestor ; undefined : il peut l'être. */
export function raisonNonLancable(idLot: string, lot: LotPlan | undefined): string | undefined {
  if (!lot) return `Lot ${idLot} absent de .nestor/plan.yaml : un lot hors du plan ne se lance pas`;
  if (!ID.test(idLot)) return `Lot ${idLot} : identifiant refusé pour un dossier de travail et une branche (point interdit)`;
  if (!lot.module) return `Lot ${idLot} sans module dans plan.yaml`;
  if (lot.etat === 'abandonne') return `Lot ${idLot} abandonné`;
  return undefined;
}

/** Fichier .nestor/ invalide : liste des problèmes, chacun préfixé du fichier. */
export class ErreurFormatNestor extends Error {
  constructor(readonly problemes: string[]) {
    super(problemes.join('\n'));
    this.name = 'ErreurFormatNestor';
  }
}

function problemesZod(fichier: string, erreur: z.ZodError): string[] {
  return erreur.issues.map((i) => `${fichier} : ${i.path.length ? i.path.join('.') + ' : ' : ''}${i.message}`);
}

function valider<T extends z.ZodType>(schema: T, brut: unknown, fichier: string): z.infer<T> {
  const r = schema.safeParse(brut);
  if (!r.success) throw new ErreurFormatNestor(problemesZod(fichier, r.error));
  return r.data;
}

function lireYaml(texteYaml: string, fichier: string): unknown {
  try {
    return YAML.parse(texteYaml);
  } catch (e) {
    throw new ErreurFormatNestor([`${fichier} : YAML illisible (${(e as Error).message.split('\n')[0]})`]);
  }
}

export const lireProjet = (texteYaml: string, fichier = 'projet.yaml'): Projet => valider(schemaProjet, lireYaml(texteYaml, fichier), fichier);
export const lirePlanMaitre = (texteYaml: string, fichier = 'plan.yaml'): PlanMaitre => valider(schemaPlanMaitre, lireYaml(texteYaml, fichier), fichier);
export const lireModules = (texteYaml: string, fichier = 'modules.yaml'): Modules => valider(schemaModules, lireYaml(texteYaml, fichier), fichier);

/**
 * Fiche de lot : en-tête YAML entre deux lignes « --- », puis les rubriques « ## … » dans l'ordre, sans autre :
 * celles du plan, suivies (ou non) de toutes celles de la fiche.
 */
export function lireFicheLot(contenu: string, fichier = 'lot.md'): FicheLot {
  const lignes = contenu.replace(/\r\n/g, '\n').split('\n');
  if (lignes[0] !== '---') throw new ErreurFormatNestor([`${fichier} : l'en-tête doit commencer par une ligne « --- »`]);
  const fin = lignes.indexOf('---', 1);
  if (fin < 0) throw new ErreurFormatNestor([`${fichier} : en-tête non fermé (ligne « --- » attendue)`]);
  const entete = valider(schemaEnteteLot, lireYaml(lignes.slice(1, fin).join('\n'), fichier), fichier);

  const problemes: string[] = [];
  const titres: { titre: string; ligne: number }[] = [];
  for (let i = fin + 1; i < lignes.length; i++) {
    const m = /^##\s+(.+?)\s*$/.exec(lignes[i]);
    if (m) titres.push({ titre: m[1], ligne: i });
    else if (!titres.length && lignes[i].trim() !== '') {
      problemes.push(`${fichier} : texte avant la première rubrique (ligne ${i + 1})`);
      break;
    }
  }
  const trouves = titres.map((t) => t.titre).join('|');
  if (trouves !== RUBRIQUES_LOT.join('|') && trouves !== [...RUBRIQUES_LOT, ...RUBRIQUES_FICHE].join('|')) {
    problemes.push(
      `${fichier} : rubriques attendues, dans l'ordre : ${RUBRIQUES_LOT.join(', ')}, puis éventuellement ${RUBRIQUES_FICHE.join(', ')} ` +
        `(trouvées : ${trouves.replace(/\|/g, ', ') || 'aucune'})`,
    );
  }
  if (problemes.length) throw new ErreurFormatNestor(problemes);
  const rubriques = {} as FicheLot['rubriques'];
  titres.forEach((t, k) => {
    const jusqua = k + 1 < titres.length ? titres[k + 1].ligne : lignes.length;
    rubriques[t.titre as RubriqueLot] = lignes.slice(t.ligne + 1, jusqua).join('\n').trim();
  });
  return { entete, rubriques };
}

/** Texte d'une fiche de lot (LF), relisible par lireFicheLot. */
export function ecrireFicheLot(f: FicheLot): string {
  const e = f.entete;
  const entete = { id: e.id, module: e.module, type: e.type, etat: e.etat, ...(e.origine ? { origine: e.origine } : {}), fichiers: e.fichiers, tests: e.tests };
  const parties = ['---', YAML.stringify(entete, { lineWidth: 0 }).trimEnd(), '---', ''];
  const avecFiche = RUBRIQUES_FICHE.every((r) => f.rubriques[r] !== undefined);
  for (const r of [...RUBRIQUES_LOT, ...(avecFiche ? RUBRIQUES_FICHE : [])]) {
    parties.push(`## ${r}`, '', (f.rubriques[r] ?? '').trim(), '');
  }
  const texte = parties.join('\n');
  lireFicheLot(texte); // contrôle : jamais de fiche illisible écrite par Nestor
  return texte;
}

/** plan.yaml avec des champs du lot changés ; le résultat est relu avant d'être rendu. */
export function changerLotPlan(texteYaml: string, idLot: string, champs: ChangementLot, fichier = 'plan.yaml'): string {
  if (!trouverLot(lirePlanMaitre(texteYaml, fichier), idLot)) throw new ErreurFormatNestor([`${fichier} : lot ${idLot} absent`]);
  const texte = changerLotDansTexte(texteYaml, idLot, champs);
  lirePlanMaitre(texte, fichier);
  return texte;
}

export interface DossierNestor {
  projet: Projet;
  modules: Modules;
  plan: PlanMaitre;
  lots: FicheLot[];
}

export type RapportNestor = { ok: true; nestor: DossierNestor } | { ok: false; problemes: string[] };

/** Lit et contrôle le dossier .nestor/ d'un projet (sur le disque). */
export function verifierNestor(racineProjet: string): RapportNestor {
  const dossier = path.join(racineProjet, '.nestor');
  const problemes: string[] = [];
  const lire = (nom: string): string | null => {
    const f = path.join(dossier, nom);
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) {
      problemes.push(`.nestor/${nom} : absent`);
      return null;
    }
    return fs.readFileSync(f, 'utf8');
  };
  const essayer = <T>(f: () => T): T | null => {
    try {
      return f();
    } catch (e) {
      if (e instanceof ErreurFormatNestor) problemes.push(...e.problemes);
      else throw e;
      return null;
    }
  };

  if (!fs.existsSync(dossier)) return { ok: false, problemes: ['.nestor/ : absent'] };
  const tProjet = lire('projet.yaml');
  const tModules = lire('modules.yaml');
  const tPlan = lire('plan.yaml');
  lire('CONSTITUTION.md');
  const projet = tProjet === null ? null : essayer(() => lireProjet(tProjet, '.nestor/projet.yaml'));
  const modules = tModules === null ? null : essayer(() => lireModules(tModules, '.nestor/modules.yaml'));
  const plan = tPlan === null ? null : essayer(() => lirePlanMaitre(tPlan, '.nestor/plan.yaml'));
  if (plan && modules) {
    const connus = new Set(modules.modules.map((m) => m.id));
    for (const l of lotsDuPlan(plan)) {
      if (l.module && !connus.has(l.module)) problemes.push(`.nestor/plan.yaml : lot ${l.id} : module ${l.module} absent de modules.yaml`);
    }
  }

  const lots: FicheLot[] = [];
  const dossierLots = path.join(dossier, 'lots');
  if (fs.existsSync(dossierLots)) {
    for (const nom of fs.readdirSync(dossierLots).sort()) {
      if (!nom.endsWith('.md')) continue;
      const rel = `.nestor/lots/${nom}`;
      const fiche = essayer(() => lireFicheLot(fs.readFileSync(path.join(dossierLots, nom), 'utf8'), rel));
      if (!fiche) continue;
      const e = fiche.entete;
      if (`${e.id}.md` !== nom) problemes.push(`${rel} : id ${e.id} différent du nom du fichier`);
      if (plan) {
        const l = trouverLot(plan, e.id);
        if (!l) problemes.push(`${rel} : lot absent de plan.yaml`);
        else {
          for (const cle of ['module', 'type', 'etat'] as const) {
            if (l[cle] !== e[cle]) problemes.push(`${rel} : ${cle} « ${e[cle]} », plan.yaml dit « ${l[cle]} »`);
          }
        }
        if (e.origine && (e.origine === e.id || !trouverLot(plan, e.origine))) problemes.push(`${rel} : origine ${e.origine} inconnue de plan.yaml`);
        if (l?.origine && e.origine && l.origine !== e.origine) problemes.push(`${rel} : origine « ${e.origine} », plan.yaml dit « ${l.origine} »`);
      }
      lots.push(fiche);
    }
  }
  if (problemes.length || !projet || !modules || !plan) return { ok: false, problemes };
  return { ok: true, nestor: { projet, modules, plan, lots } };
}

/** Règles Git du dossier .nestor/ : cache ignoré, preuves versionnées sauf *.sortie.log. Rend les problèmes. */
export async function controlerIgnores(racineProjet: string): Promise<string[]> {
  const attendus: [string, boolean][] = [
    ['.nestor/cache/essai.json', true],
    ['.nestor/preuves/LOT-01/tests.sortie.log', true],
    ['.nestor/preuves/LOT-01/tests.resultat.json', false],
    ['.nestor/lots/LOT-01.md', false],
  ];
  const problemes: string[] = [];
  for (const [chemin, ignore] of attendus) {
    const r = await git(racineProjet, ['check-ignore', '-q', '--no-index', '--', chemin]);
    if (r.code > 1) throw new Error(`git check-ignore : ${r.erreur}`);
    if ((r.code === 0) !== ignore) problemes.push(`${chemin} : devrait être ${ignore ? 'ignoré' : 'versionné'} par Git (.gitignore)`);
  }
  return problemes;
}
