/** Serveur d'IA lancé par la commande déclarée dans config.yaml, quand il ne répond pas. */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { lancer, resoudreExecutable } from './executable.js';
import { ErreurIA } from './types.js';

export interface CommandeServeur {
  executable: string;
  arguments: string[];
  /** Temps laissé au serveur pour répondre (chargement du modèle compris). */
  attenteSecondes: number;
}

/** Toute réponse HTTP, même une erreur : le serveur écoute. */
export function serveurRepond(adresse: string, delaiMs = 3000): Promise<boolean> {
  return new Promise((resoudre) => {
    const url = new URL(`${adresse}/models`);
    const req = (url.protocol === 'https:' ? https : http).get(url, { timeout: delaiMs }, (rep) => {
      rep.resume();
      resoudre(true);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resoudre(false));
  });
}

const lancements = new Map<string, Promise<void>>();

/** Lance le serveur et attend sa réponse ; deux appels en même temps : un seul lancement. */
export function lancerServeur(nom: string, adresse: string, commande: CommandeServeur): Promise<void> {
  let p = lancements.get(adresse);
  if (!p) {
    p = demarrer(nom, adresse, commande).finally(() => lancements.delete(adresse));
    lancements.set(adresse, p);
  }
  return p;
}

async function demarrer(nom: string, adresse: string, c: CommandeServeur): Promise<void> {
  if (await serveurRepond(adresse)) return; // lancé entre-temps par un autre appel
  const executable = resoudreExecutable(c.executable);
  if (!executable) throw new ErreurIA('executable', `Serveur « ${nom} » : programme introuvable : ${c.executable}`);
  let echec: string | undefined;
  try {
    // Détaché, sans sortie : il continue pour les appels suivants, même après un outil en ligne de commande.
    const cwd = path.isAbsolute(executable) ? path.dirname(fs.realpathSync(executable)) : undefined;
    const enfant = lancer(executable, c.arguments, { cwd, detached: true, stdio: 'ignore', windowsHide: true });
    enfant.on('error', (e) => (echec = e.message));
    enfant.on('exit', (code) => {
      if (code) echec = `arrêté avec le code ${code}`;
    });
    enfant.unref();
  } catch (e) {
    echec = (e as Error).message;
  }
  const fin = Date.now() + c.attenteSecondes * 1000;
  while (!echec && Date.now() < fin) {
    if (await serveurRepond(adresse)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new ErreurIA('executable', `Serveur « ${nom} » : ${echec ?? `aucune réponse sur ${adresse} après ${c.attenteSecondes} s`}`);
}
