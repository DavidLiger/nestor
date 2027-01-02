// config.yaml des données d'essai (instance-essai.cmd) : port d'essai, mot de passe et réglages IA repris de la
// config réelle, lue seulement. Les autres clés déjà présentes dans la config d'essai (projets suivis) sont gardées.
//   node scripts/preparer-essai.mjs <données réelles> <données d'essai> <port>
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

const [reelles, essai, port] = process.argv.slice(2);
if (!reelles || !essai || !/^\d+$/.test(port ?? '')) {
  console.error("usage : node scripts/preparer-essai.mjs <données réelles> <données d'essai> <port>");
  process.exitCode = 2;
} else {
  const lire = (f) => (fs.existsSync(f) ? (YAML.parse(fs.readFileSync(f, 'utf8')) ?? {}) : {});
  const reelle = lire(path.join(reelles, 'config.yaml'));
  const fichier = path.join(essai, 'config.yaml');
  const config = { projets: [], ...lire(fichier), port: Number(port) };
  const reprises = ['nom', 'motDePasse', 'dureeSessionJours', 'ia', 'gpu', 'patchs', 'lots'].filter((cle) => reelle[cle] !== undefined);
  for (const cle of reprises) config[cle] = reelle[cle];
  fs.mkdirSync(essai, { recursive: true });
  fs.writeFileSync(fichier, YAML.stringify(config), 'utf8');
  console.log(`${fichier} : port ${port}, repris de la config réelle : ${reprises.join(', ') || 'rien'} ; projets suivis : ${config.projets.length}`);
}
