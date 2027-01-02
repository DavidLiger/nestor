/**
 * Profils de stack (profils/<id>.yaml dans le dépôt de Nestor) : détection, prérequis, commandes par OS,
 * verrou des dépendances, exclusions d'extraction, fins de ligne des fichiers neufs.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import { racineDepot } from '../chemins.js';
import type { DeclarationsCommandes } from '../moteur/commandes.js';
import { raisonCheminInterdit } from '../patchs/chemins.js';
import { MOTIFS_EXCLUS_DEFAUT } from '../patchs/extraction.js';
import type { FinsDeLigne } from '../patchs/git.js';
import { ErreurFormatNestor } from './formats.js';

export const dossierProfils = path.join(racineDepot, 'profils');
export const COMMANDES_PROFIL = ['installation', 'build', 'tests', 'tests-cibles', 'lancement'] as const;
export type CommandeProfil = (typeof COMMANDES_PROFIL)[number];
export type Plateforme = 'windows' | 'linux' | 'macos';
/** Argument remplacé par la liste des fichiers ciblés (commande tests-cibles). */
export const ARG_FICHIERS = '{fichiers}';
/** Commande déclarée du verrou des dépendances (profil avec une clé verrou). */
export const COMMANDE_VERROU = 'verrou';

const texte = z.string().trim().min(1);
const schemaCommandeOS = z
  .object({
    executable: texte,
    args: z.array(z.string()).default([]),
    delaiSecondes: z.number().positive().max(24 * 3600),
    env: z.record(z.string(), z.string()).default({}),
    /** Commande qui utilise la carte graphique (verrou GPU), et mémoire vidéo libre exigée en Mio. */
    gpu: z.boolean().optional(),
    vramMinMo: z.number().int().min(1).optional(),
  })
  .strict();
const schemaParOS = z.object({ windows: schemaCommandeOS, linux: schemaCommandeOS.optional(), macos: schemaCommandeOS.optional() }).strict();
const idCommande = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);

export const schemaProfil = z
  .object({
    id: idCommande,
    nom: texte,
    detection: z.object({ fichiers: z.array(texte).min(1) }).strict(),
    prerequis: z.array(z.object({ id: idCommande, nom: texte, commande: schemaParOS }).strict()).default([]),
    commandes: z.object(Object.fromEntries(COMMANDES_PROFIL.map((c) => [c, schemaParOS])) as Record<CommandeProfil, typeof schemaParOS>).strict(),
    /**
     * Verrou des dépendances : quand un fichier déclencheur a changé dans le lot, Nestor lance la commande
     * (avant le build de P0) ; les fichiers de verrou entrent dans le commit du lot.
     */
    verrou: z.object({ declencheurs: z.array(texte).min(1), commande: schemaParOS, fichiers: z.array(texte).min(1) }).strict().optional(),
    exclusions: z.array(texte).default([]),
    finsDeLigne: z.record(z.string().regex(/^\.[a-z0-9]+$/, 'extension attendue en minuscules (ex. .cmd)'), z.enum(['lf', 'crlf'])).default({}),
  })
  .strict()
  .superRefine((p, ctx) => {
    for (const [os, c] of Object.entries(p.commandes['tests-cibles'])) {
      if (c && c.args.filter((a) => a === ARG_FICHIERS).length !== 1) {
        ctx.addIssue({ code: 'custom', path: ['commandes', 'tests-cibles', os, 'args'], message: `un seul argument ${ARG_FICHIERS} attendu` });
      }
    }
  });

export type Profil = z.infer<typeof schemaProfil>;
type CommandeOS = z.infer<typeof schemaCommandeOS>;

export function plateformeCourante(): Plateforme {
  return process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
}

export function lireProfil(texteYaml: string, fichier = 'profil.yaml'): Profil {
  let brut: unknown;
  try {
    brut = YAML.parse(texteYaml);
  } catch (e) {
    throw new ErreurFormatNestor([`${fichier} : YAML illisible (${(e as Error).message.split('\n')[0]})`]);
  }
  const r = schemaProfil.safeParse(brut);
  if (!r.success) throw new ErreurFormatNestor(r.error.issues.map((i) => `${fichier} : ${i.path.join('.')} : ${i.message}`));
  return r.data;
}

export function chargerProfil(id: string, dossier = dossierProfils): Profil {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new ErreurFormatNestor([`profil ${id} : identifiant invalide`]);
  const fichier = path.join(dossier, `${id}.yaml`);
  if (!fs.existsSync(fichier)) throw new ErreurFormatNestor([`profil ${id} : profils/${id}.yaml absent du dépôt de Nestor`]);
  const p = lireProfil(fs.readFileSync(fichier, 'utf8'), `profils/${id}.yaml`);
  if (p.id !== id) throw new ErreurFormatNestor([`profils/${id}.yaml : id « ${p.id} » différent du nom du fichier`]);
  return p;
}

/** Fichiers de détection absents de la racine du projet (liste vide : profil reconnu). */
export function manquantsDetection(profil: Profil, racineProjet: string): string[] {
  return profil.detection.fichiers.filter((f) => !fs.existsSync(path.join(racineProjet, f)));
}

function pourOS(par: z.infer<typeof schemaParOS>, plateforme: Plateforme, quoi: string): CommandeOS {
  const c = par[plateforme];
  if (!c) throw new ErreurFormatNestor([`${quoi} : aucune commande déclarée pour ${plateforme}`]);
  return c;
}

export interface OptionsDeclarations {
  plateforme?: Plateforme;
  /** Fichiers de tests-cibles ; sans eux, la commande tests-cibles n'est pas déclarée. */
  fichiersCibles?: readonly string[];
}

/**
 * Commandes déclarées de l'Executeur (L1-04) pour ce profil, lancées dans dossierTravail
 * (dossier de travail du lot) : prerequis-<id>, installation, build, tests, tests-cibles, lancement, verrou.
 */
export function declarationsProfil(profil: Profil, dossierTravail: string, o: OptionsDeclarations = {}): DeclarationsCommandes {
  const plateforme = o.plateforme ?? plateformeCourante();
  const decl = (c: CommandeOS, args = c.args) => ({
    executable: c.executable,
    args,
    dossier: dossierTravail,
    delaiSecondes: c.delaiSecondes,
    env: c.env,
    ...(c.gpu ? { gpu: true, vramMinMo: c.vramMinMo } : {}),
  });
  const r: DeclarationsCommandes = {};
  for (const p of profil.prerequis) r[`prerequis-${p.id}`] = decl(pourOS(p.commande, plateforme, `${profil.id} prérequis ${p.id}`));
  for (const nom of COMMANDES_PROFIL) {
    const c = pourOS(profil.commandes[nom], plateforme, `${profil.id} ${nom}`);
    if (nom !== 'tests-cibles') {
      r[nom] = decl(c);
      continue;
    }
    const fichiers = o.fichiersCibles ?? [];
    if (!fichiers.length) continue;
    for (const f of fichiers) {
      const raison = raisonCheminInterdit(f);
      if (raison) throw new ErreurFormatNestor([`tests-cibles : fichier refusé ${f} (${raison})`]);
    }
    r[nom] = decl(c, c.args.flatMap((a) => (a === ARG_FICHIERS ? [...fichiers] : [a])));
  }
  if (profil.verrou) r[COMMANDE_VERROU] = decl(pourOS(profil.verrou.commande, plateforme, `${profil.id} verrou`));
  return r;
}

/** Déclencheurs du verrou touchés par ces fichiers (chemins relatifs, séparés par « / »). */
export function declencheursTouches(profil: Profil, fichiers: readonly string[]): string[] {
  const d = new Set(profil.verrou?.declencheurs ?? []);
  return [...new Set(fichiers.filter((f) => d.has(f)))].sort();
}

/** Exclusions d'extraction : celles de L1-03 plus celles des profils (fichiers de verrou compris : jamais écrits par l'IA). */
export function motifsExclus(profils: readonly Profil[]): string[] {
  return [...new Set([...MOTIFS_EXCLUS_DEFAUT, ...profils.flatMap((p) => [...p.exclusions, ...(p.verrou?.fichiers ?? [])])])];
}

/** Fins de ligne des fichiers neufs, par extension ; deux profils en désaccord : erreur. */
export function finsDeLigneNeufs(profils: readonly Profil[]): Record<string, FinsDeLigne> {
  const r: Record<string, FinsDeLigne> = {};
  for (const p of profils) {
    for (const [ext, fins] of Object.entries(p.finsDeLigne)) {
      if (r[ext] && r[ext] !== fins) throw new ErreurFormatNestor([`fins de ligne de ${ext} : profils en désaccord`]);
      r[ext] = fins;
    }
  }
  return r;
}
