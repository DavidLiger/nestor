import fs from 'node:fs';
import path from 'node:path';

export type Journal = (niveau: 'INFO' | 'ALERTE' | 'ERREUR', message: string) => void;

/** Journal dans <donnees>/logs/nestor-AAAA-MM-JJ.log, et sur la console. */
export function creerJournal(donnees: string, console_ = true): Journal {
  const dossier = path.join(donnees, 'logs');
  fs.mkdirSync(dossier, { recursive: true });
  return (niveau, message) => {
    const maintenant = new Date();
    const jour = maintenant.toISOString().slice(0, 10);
    const ligne = `${maintenant.toISOString()} ${niveau} ${message}`;
    fs.appendFileSync(path.join(dossier, `nestor-${jour}.log`), ligne + '\n', 'utf8');
    if (console_) console.log(ligne);
  };
}
