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

const schemaPatchs = z.object({
  /** Réponse « fichier entier » permise pour un fichier existant de ce nombre de lignes au plus. */
  seuilFichierEntier: z.number().int().min(0).max(100000).default(300),
  /** Fichier plus gros : exclu de l'extraction. */
  tailleMaxExtractionKo: z.number().int().min(1).max(10240).default(256),
});

export const schemaConfig = z.object({
  port: z.number().int().min(1024).max(65535).default(4317),
  motDePasse: z.string().startsWith('scrypt$').optional(),
  dureeSessionJours: z.number().int().min(1).max(365).default(30),
  ia: z
    .object({
      fournisseur: z.enum(['claude-cli']).default('claude-cli'),
      claudeCli: schemaClaudeCli.prefault({}),
    })
    .prefault({}),
  patchs: schemaPatchs.prefault({}),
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
