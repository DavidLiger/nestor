import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const surWindows = process.platform === 'win32';

/**
 * Trouve un programme dans le PATH. Sous Windows, .exe d'abord, puis le reste de PATHEXT
 * (un .cmd de npm ne se lance pas sans cmd.exe).
 */
export function resoudreExecutable(nom: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (nom.includes('/') || nom.includes('\\')) return fs.existsSync(nom) ? nom : undefined;
  const dossiers = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  const extensions = surWindows
    ? ['.exe', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter((e) => e && e !== '.exe')]
    : [''];
  for (const dossier of dossiers) {
    for (const ext of extensions) {
      const candidat = path.join(dossier, nom + ext);
      try {
        fs.accessSync(candidat, surWindows ? fs.constants.F_OK : fs.constants.X_OK);
        if (fs.statSync(candidat).isFile()) return candidat;
      } catch {
        // suivant
      }
    }
  }
  return undefined;
}

/** Lance un programme sans shell ; un .cmd/.bat passe par cmd.exe avec des arguments vérifiés. */
export function lancer(executable: string, args: string[], options: SpawnOptions): ChildProcess {
  if (surWindows && /\.(cmd|bat)$/i.test(executable)) {
    for (const a of [executable, ...args]) {
      if (/["%!^&|<>\r\n]/.test(a)) throw new Error(`Argument refusé pour cmd.exe : ${a}`);
    }
    const ligne = [executable, ...args].map((a) => `"${a}"`).join(' ');
    return spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${ligne}"`], {
      ...options,
      windowsVerbatimArguments: true,
    });
  }
  return spawn(executable, args, options);
}

/** Arrête le processus et ses enfants. */
export function arreterArbre(enfant: ChildProcess): void {
  if (enfant.pid === undefined || enfant.exitCode !== null) return;
  if (surWindows) {
    spawn('taskkill', ['/pid', String(enfant.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    enfant.kill('SIGKILL');
  }
}
