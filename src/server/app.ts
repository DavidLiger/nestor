import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { serveStatic } from '@hono/node-server/serve-static';
import { routesAccueil } from './api/accueil.js';
import { abonnerGpu } from './gpu/verrou.js';
import { routesFlux } from './api/flux.js';
import { routesLecture } from './api/lecture.js';
import { routesLots, type Decideur } from './api/lots.js';
import { routesPlan } from './api/plan.js';
import { creerFournisseur } from './ia/fabrique.js';
import type { FournisseurIA } from './ia/types.js';
import type { EntreeLot } from './lots/machine.js';
import { lireConfig } from './config.js';
import { Etat } from './etat.js';
import type { Journal } from './journal.js';
import { verifierMotDePasse } from './motdepasse.js';
import { FileTaches } from './moteur/file.js';
import type { Forge } from './projets/forge.js';
import type { ContexteLot } from './projets/git-lot.js';

const COOKIE = 'nestor_session';
const PORT_DEFAUT = 4317;

/**
 * Nom du cookie de session pour un port : un navigateur partage les cookies d'un hôte entre ses ports,
 * donc une 2e instance (essai, autre port) a son propre cookie, sans écraser la session de l'instance en service.
 */
export const nomCookie = (port: number) => (port === PORT_DEFAUT ? COOKIE : `${COOKIE}_${port}`);
const ECHECS_MAX = 5;
const BLOCAGE_MS = 60_000;

export type OptionsApp = {
  donnees: string;
  dossierWeb: string;
  version: string;
  journal: Journal;
  /** Nom du cookie de session (nomCookie(port)) ; nestor_session par défaut. */
  cookie?: string;
  /** File des tâches du serveur ; absente : une connexion de lecture propre à l'application. */
  file?: FileTaches;
  /** Décisions de David données au moteur du serveur (API des décisions) ; absent : décisions refusées. */
  decider?: Decideur;
  /** Retour arrière Git d'un lot annulé (remplaçable dans les tests). */
  annulerGit?: (c: ContexteLot, f: Forge | null) => Promise<string[]>;
  /** Fournisseur des demandes (remplaçable dans les tests). */
  ia?: FournisseurIA;
  /** Met un lot dans la file du moteur (onglet Plan). */
  lancer?: (e: EntreeLot) => number;
};

export function creerApp({ donnees, dossierWeb, version, journal, cookie = COOKIE, file, decider, annulerGit, ia, lancer }: OptionsApp) {
  const etat = new Etat(donnees);
  const fileLecture = file ?? new FileTaches(donnees);
  const demarreLe = new Date();
  // Nestor n'écoute que sur 127.0.0.1 (tailscale serve est en local) : un seul compteur global suffit.
  let echecs = 0;
  let bloqueJusqua = 0;

  const app = new Hono();
  app.use(secureHeaders());

  // HTTPS derrière tailscale serve ; en local (http://127.0.0.1) le cookie ne peut pas être « Secure ».
  const estHttps = (url: string, proto: string | undefined) =>
    proto === 'https' || new URL(url).protocol === 'https:' || !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(url).hostname);

  app.get('/api/sante', (c) => c.json({ ok: true }));

  app.post('/api/connexion', async (c) => {
    const maintenant = Date.now();
    if (maintenant < bloqueJusqua) {
      return c.json({ erreur: 'Trop de tentatives. Réessaie dans une minute.' }, 429);
    }
    const config = lireConfig(donnees);
    if (!config.motDePasse) {
      return c.json({ erreur: 'Mot de passe non défini : lancer definir-mot-de-passe.cmd sur le PC.' }, 503);
    }
    const corps = (await c.req.json().catch(() => ({}))) as { motDePasse?: unknown } | null;
    const motDePasse = typeof corps?.motDePasse === 'string' ? corps.motDePasse : '';
    if (!motDePasse || !(await verifierMotDePasse(motDePasse, config.motDePasse))) {
      echecs += 1;
      if (echecs >= ECHECS_MAX) {
        bloqueJusqua = maintenant + BLOCAGE_MS;
        echecs = 0;
        journal('ALERTE', `Connexion bloquée 60 s après ${ECHECS_MAX} échecs`);
      }
      journal('ALERTE', 'Échec de connexion');
      return c.json({ erreur: 'Mot de passe incorrect.' }, 401);
    }
    echecs = 0;
    const dureeMs = config.dureeSessionJours * 24 * 3600 * 1000;
    setCookie(c, cookie, etat.creerSession(dureeMs), {
      httpOnly: true,
      sameSite: 'Strict',
      secure: estHttps(c.req.url, c.req.header('x-forwarded-proto')),
      path: '/',
      maxAge: Math.floor(dureeMs / 1000),
    });
    journal('INFO', 'Connexion réussie');
    return c.json({ ok: true });
  });

  app.post('/api/deconnexion', (c) => {
    etat.supprimerSession(getCookie(c, cookie));
    deleteCookie(c, cookie, { path: '/' });
    return c.json({ ok: true });
  });

  // Tout le reste de /api demande une session.
  app.use('/api/*', async (c, suite) => {
    if (!etat.sessionValide(getCookie(c, cookie))) return c.json({ erreur: 'Non connecté.' }, 401);
    await suite();
  });

  // API de lecture : projets, lots, attentes, état de Nestor.
  app.route(
    '/api',
    routesLecture({
      file: fileLecture,
      config: () => lireConfig(donnees),
      systeme: () => ({
        nom: 'Nestor',
        version,
        enMarche: true,
        demarreLe: demarreLe.toISOString(),
        dureeSecondes: Math.round((Date.now() - demarreLe.getTime()) / 1000),
        node: process.version,
        plateforme: `${process.platform} ${process.arch}`,
        donnees,
      }),
    }),
  );

  // Accueil : projets, attentes, travail en cours, événements du jour.
  app.route('/api', routesAccueil({ file: fileLecture, config: () => lireConfig(donnees), donnees }));

  // Flux des changements (SSE) : l'interface relit ce qui a changé.
  app.route(
    '/api',
    routesFlux({
      bus: fileLecture.bus,
      resoudre: (id) => {
        const e = fileLecture.lire(id)?.entree as { projet?: unknown; lot?: unknown } | null | undefined;
        return {
          projet: typeof e?.projet === 'string' ? e.projet : undefined,
          lot: typeof e?.lot === 'string' ? e.lot : undefined,
        };
      },
    }),
  );

  // Une attente de la carte graphique commence, change ou finit : l'interface relit.
  const libererGpu = abonnerGpu(() => fileLecture.bus.emettre({ type: 'passage', tacheId: 0, machine: 'gpu', etape: 'attente', issue: 'attente' }));

  // Lots de l'écran « Lot en cours » : vue d'un lot, décisions de David, annulation.
  app.route('/api', routesLots({ file: fileLecture, config: () => lireConfig(donnees), etat, donnees, decider, annulerGit, journal }));

  // Onglet Plan : plan, demandes, écarts, lancement d'un lot.
  app.route('/api', routesPlan({ file: fileLecture, config: () => lireConfig(donnees), donnees, ia: () => ia ?? creerFournisseur(lireConfig(donnees), donnees, etat), lancer, journal }));

  app.all('/api/*', (c) => c.json({ erreur: 'Introuvable.' }, 404));

  // Interface (web app construite par Vite) ; repli sur index.html pour les routes de l'interface.
  // index.html, le service worker et son script d'enregistrement ne sont jamais gardés en cache HTTP :
  // une nouvelle version publiée est vue au prochain contrôle du service worker.
  app.use('/*', async (c, suite) => {
    await suite();
    if (/^\/(index\.html|sw\.js|registerSW\.js|workbox-[^/]*\.js|manifest\.webmanifest)?$/.test(c.req.path)) c.res.headers.set('Cache-Control', 'no-cache');
  });
  app.use('/*', serveStatic({ root: dossierWeb }));
  app.get('*', (c) => {
    const index = path.join(dossierWeb, 'index.html');
    if (!fs.existsSync(index)) return c.text('Interface non construite : lancer « npm run build ».', 500);
    return c.html(fs.readFileSync(index, 'utf8'));
  });

  return {
    app,
    fermer: () => {
      libererGpu();
      etat.fermer();
      if (!file) fileLecture.fermer();
    },
  };
}
