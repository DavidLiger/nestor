import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';

const schemaClaudeCli = z.object({
  /** « claude » (cherché dans le PATH) ou chemin complet de l'exécutable. */
  executable: z.string().min(1).default('claude'),
  modeleParDefaut: z.string().min(1).default('sonnet'),
  delaiSecondes: z.number().int().min(10).max(3600).default(300),
});

/** Fournisseur d'IA joint par une API compatible OpenAI (L2-01). */
const schemaFournisseur = z
  .object({
    /** Type d'API ; un autre type demande son adaptateur (ia/fabrique.ts). */
    type: z.literal('openai'),
    adresse: z
      .url({ protocol: /^https?$/, error: 'adresse http(s) attendue' })
      .refine((a) => !/^[a-z]+:\/\/[^/]*@/i.test(a), 'aucun identifiant dans l\'adresse')
      .transform((a) => a.replace(/\/+$/, '')),
    /** Nom de la clé dans le coffre de Windows, jamais la clé. */
    cle: z.string().min(1).optional(),
    modeleParDefaut: z.string().min(1),
    /** Nom court (utilisé dans projet.yaml) : identifiant attendu par le serveur. */
    modeles: z.record(z.string(), z.string().min(1)).default({}),
    /** Contexte effectif, en tokens (entrée + sortie). */
    contexte: z.number().int().min(1024),
    sortieMax: z.number().int().min(256).default(16384),
    delaiSecondes: z.number().int().min(10).max(7200).default(1800),
    /** Champs ajoutés à la demande (ex. reasoning_effort: low). */
    parametres: z.record(z.string(), z.unknown()).default({}),
    /** Modèle sur la carte graphique de ce PC : ses appels passent par le verrou GPU. */
    gpu: z.boolean().default(false),
    /** Mémoire vidéo libre exigée avant un appel, en Mio ; absente : verrou seul. */
    vramMinMo: z.number().int().min(1).optional(),
    /** Lancement du serveur quand il ne répond pas. */
    commande: z
      .object({ executable: z.string().min(1), arguments: z.array(z.string()).default([]), attenteSecondes: z.number().int().min(1).max(1800).default(180) })
      .strict()
      .optional(),
  })
  .strict()
  .refine((f) => f.sortieMax < f.contexte, 'sortieMax doit être plus petit que contexte');

const schemaPatchs = z.object({
  /** Réponse « fichier entier » permise pour un fichier existant de ce nombre de lignes au plus. */
  seuilFichierEntier: z.number().int().min(0).max(100000).default(300),
  /** Fichier plus gros : exclu de l'extraction. */
  tailleMaxExtractionKo: z.number().int().min(1).max(10240).default(256),
});

/** Réglages de la machine de lot (L1-06). */
const schemaLots = z.object({
  /** Appels de correction après un échec de porte (P0, P1) ; échec suivant : lot bloqué. */
  correctionsPortes: z.number().int().min(0).max(20).default(3),
  /** Réponses BESOIN acceptées par lot ; au-delà : lot bloqué. */
  besoinsMax: z.number().int().min(0).max(20).default(3),
  /** Réponses refusées (format, refus de Git, plan ou fiche illisible) de suite pour un même appel ; au-delà : lot bloqué. */
  correctionsFormat: z.number().int().min(0).max(20).default(3),
  /** Lot « petit » (tout le code en un appel) : fichiers du plan de ce nombre de lignes au plus, en tout. */
  lignesLotPetit: z.number().int().min(0).max(100000).default(400),
  /** Lot petit : nombre de tâches au plus. */
  tachesLotPetit: z.number().int().min(1).max(100).default(4),
});

export type ReglagesLots = z.infer<typeof schemaLots>;

/** Projet suivi par Nestor (clé projets de config.yaml). */
const schemaProjetSuivi = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    /** Racine du dépôt du projet (copie principale). */
    dossier: z.string().min(1),
    /** Forge des demandes de fusion (glab viendra plus tard). */
    forge: z.enum(['github']).default('github'),
  })
  .strict();

export type ProjetSuivi = z.infer<typeof schemaProjetSuivi>;

export const schemaConfig = z.object({
  port: z.number().int().min(1024).max(65535).default(4317),
  motDePasse: z.string().startsWith('scrypt$').optional(),
  dureeSessionJours: z.number().int().min(1).max(365).default(30),
  /** Prénom affiché dans le bandeau de l'Accueil. */
  nom: z.string().trim().max(60).optional(),
  ia: z
    .object({
      /** Fournisseur des appels qui n'en nomment pas (les projets nomment le leur dans projet.yaml). */
      fournisseur: z.string().default('claude-cli'),
      claudeCli: schemaClaudeCli.prefault({}),
      fournisseurs: z
        .record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/), schemaFournisseur)
        .default({})
        .refine((f) => !Object.hasOwn(f, 'claude-cli'), 'claude-cli se règle dans claudeCli'),
    })
    .refine((ia) => ia.fournisseur === 'claude-cli' || Object.hasOwn(ia.fournisseurs, ia.fournisseur), { path: ['fournisseur'], message: 'fournisseur non déclaré' })
    .prefault({}),
  /** Verrou GPU (L2-02). */
  gpu: z.object({ attenteMaxMinutes: z.number().int().min(1).max(1440).default(30) }).strict().prefault({}),
  patchs: schemaPatchs.prefault({}),
  lots: schemaLots.prefault({}),
  projets: z
    .array(schemaProjetSuivi)
    .default([])
    .refine((l) => new Set(l.map((p) => p.id)).size === l.length, 'projet en double dans projets'),
});

export type Config = z.infer<typeof schemaConfig>;

export function cheminConfig(donnees: string): string {
  return path.join(donnees, 'config.yaml');
}

export function lireConfig(donnees: string): Config {
  const fichier = cheminConfig(donnees);
  const brut = fs.existsSync(fichier) ? YAML.parse(fs.readFileSync(fichier, 'utf8')) : {};
  return schemaConfig.parse(brut ?? {});
}

/** Met à jour config.yaml en gardant les autres clés et les commentaires. */
export function ecrireCleConfig(donnees: string, cle: string, valeur: unknown): void {
  fs.mkdirSync(donnees, { recursive: true });
  const fichier = cheminConfig(donnees);
  const doc = fs.existsSync(fichier) ? YAML.parseDocument(fs.readFileSync(fichier, 'utf8')) : new YAML.Document({});
  doc.set(cle, valeur);
  schemaConfig.parse(doc.toJS() ?? {});
  fs.writeFileSync(fichier, doc.toString(), 'utf8');
}
