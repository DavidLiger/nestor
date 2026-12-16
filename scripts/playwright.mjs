// Lance la CLI Playwright avec les navigateurs rangés hors de C: :
// <dossier du dépôt>/../outils/ms-playwright (D:\dev\nestor\outils\ms-playwright), sauf si PLAYWRIGHT_BROWSERS_PATH est déjà défini.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = {
  ...process.env,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.resolve(racine, '..', 'outils', 'ms-playwright'),
};
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
console.log(`Navigateurs Playwright : ${env.PLAYWRIGHT_BROWSERS_PATH}`);
const resultat = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit', env, cwd: racine });
process.exit(resultat.status ?? 1);
