import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { creerApp } from './app.js';
import { dossierDonnees, dossierWeb, racineDepot } from './chemins.js';
import { lireConfig } from './config.js';
import { creerJournal } from './journal.js';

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

const { app, fermer } = creerApp({ donnees, dossierWeb, version, journal });
const serveur = serve({ fetch: app.fetch, hostname: HOTE, port: config.port }, (info) =>
  journal('INFO', `Nestor ${version} démarré sur http://${HOTE}:${info.port} (données : ${donnees})`),
);

serveur.on('error', (err: NodeJS.ErrnoException) => {
  journal('ERREUR', err.code === 'EADDRINUSE' ? `Port ${config.port} déjà utilisé (Nestor déjà lancé ?)` : String(err));
  process.exit(3);
});

const arreter = () => {
  journal('INFO', 'Arrêt de Nestor');
  serveur.close();
  fermer();
  process.exit(0);
};
process.on('SIGINT', arreter);
process.on('SIGTERM', arreter);
