import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { creerApp, nomCookie } from './app.js';
import { dossierDonnees, dossierWeb, racineDepot } from './chemins.js';
import { lireConfig } from './config.js';
import { creerJournal } from './journal.js';
import { NOM_MACHINE_LOT } from './lots/machine.js';
import { creerMoteurNestor } from './moteur/nestor.js';

const HOTE = '127.0.0.1'; // jamais 0.0.0.0 : l'accès distant passe par tailscale serve

const donnees = dossierDonnees();
// Console seulement en interactif : lancé par la tâche planifiée, tout va dans le fichier du jour.
const journal = creerJournal(donnees, !!process.stdout.isTTY);
const version = JSON.parse(fs.readFileSync(path.join(racineDepot, 'package.json'), 'utf8')).version as string;

let config;
try {
  config = lireConfig(donnees);
} catch (err) {
  journal('ERREUR', `config.yaml invalide : ${(err as Error).message}`);
  process.exit(2);
}
if (!config.motDePasse) journal('ALERTE', 'Aucun mot de passe défini : lancer definir-mot-de-passe.cmd');

const moteur = creerMoteurNestor(donnees, { config, journal });
// L'interface lit la file du moteur et lui donne les décisions de David (API des décisions).
const { app, fermer } = creerApp({
  donnees,
  dossierWeb,
  version,
  journal,
  cookie: nomCookie(config.port),
  file: moteur.file,
  decider: (id, oui, commentaire, details) => moteur.decider(id, oui, commentaire, details),
  lancer: (e) => moteur.ajouter(NOM_MACHINE_LOT, e),
});
const fichierPid = path.join(donnees, 'etat', 'nestor.pid');

const serveur = serve({ fetch: app.fetch, hostname: HOTE, port: config.port }, (info) => {
  journal('INFO', `Nestor ${version} démarré sur http://${HOTE}:${info.port} (données : ${donnees}, pid ${process.pid})`);
  // Après l'ouverture du port seulement : une 2e instance (port pris) ne touche ni au pid ni à la file.
  fs.writeFileSync(fichierPid, String(process.pid), 'utf8');
  const reprises = moteur.demarrer();
  journal('INFO', `Moteur démarré (${reprises.length} étape(s) interrompue(s) relancée(s))`);
});

serveur.on('error', (err: NodeJS.ErrnoException) => {
  journal('ERREUR', err.code === 'EADDRINUSE' ? `Port ${config.port} déjà utilisé (Nestor déjà lancé ?)` : String(err));
  process.exit(3);
});

// Arrêt demandé : l'étape en cours n'est pas attendue ; elle sera relancée au prochain démarrage.
const arreter = () => {
  journal('INFO', 'Arrêt de Nestor');
  serveur.close();
  fermer();
  try {
    if (fs.readFileSync(fichierPid, 'utf8') === String(process.pid)) fs.rmSync(fichierPid);
  } catch {
    // pas de fichier
  }
  process.exit(0);
};
process.on('SIGINT', arreter);
process.on('SIGTERM', arreter);
