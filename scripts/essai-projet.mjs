// Lanceur d'essai (scripts\windows\essai-projet.cmd) : « npm run projet -- <arguments> » depuis le dossier de travail
// d'un lot de Nestor, avec les données d'essai. Les arguments sont passés en tableau, sans shell ni npm :
// un argument entre guillemets avec des espaces (--demande "…") reste un seul argument.
//   node scripts/essai-projet.mjs <données réelles> <données d'essai> <lot> <arguments…>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [reelles, essai, lot, ...args] = process.argv.slice(2);
if (!reelles || !essai || !lot || !args.length) {
  console.error("usage : node scripts/essai-projet.mjs <données réelles> <données d'essai> <lot> <arguments…>");
  process.exitCode = 2;
} else {
  const dossier = path.join(reelles, 'worktrees', 'nestor', lot);
  const cli = path.join(dossier, 'dist', 'server', 'cli', 'projet.js');
  if (!fs.existsSync(cli)) {
    console.error(`Dossier de travail du lot absent ou non construit : ${cli} (instance-essai.cmd ${lot} le construit)`);
    process.exitCode = 2;
  } else {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, ...args], {
      cwd: dossier,
      stdio: 'inherit',
      env: { ...process.env, NESTOR_DONNEES: essai },
    });
    process.exitCode = r.status ?? 1;
  }
}
