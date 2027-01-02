/**
 * API de l'Accueil (L1-07b2), derrière la connexion, lecture seule :
 *   GET /accueil   projets (phase, avancement, lot actif), attentes, travail en cours et file, événements du jour
 * Les changements arrivent par le flux SSE : l'interface relit. Générique : aucun projet ni stack particulier.
 */
import fs from 'node:fs';
import { Hono } from 'hono';
import type { Config } from '../config.js';
import { attentesGpu, raisonAttente } from '../gpu/verrou.js';
import { avancementDe, donneesDe, etatLot, evenementDe, lotActif, phasePlanDe, phasesDe, type Evenement, type LotSuivi } from '../lots/accueil.js';
import { NOM_MACHINE_LOT } from '../lots/machine.js';
import { lireControle } from '../lots/supervision.js';
import type { FileTaches, Tache } from '../moteur/file.js';
import { avancement, lireNestor, lotsDe } from './lecture.js';

export interface OptionsAccueil {
  file: FileTaches;
  config: () => Config;
  /** Données de Nestor : dernier contrôle de supervision de chaque projet. */
  donnees: string;
  /** Horloge (tests). */
  maintenant?: () => number;
}

const EVENEMENTS_MAX = 40;

const entreeDe = (t: Tache) => {
  const e = (t.entree ?? {}) as { projet?: unknown; lot?: unknown };
  return { projet: typeof e.projet === 'string' ? e.projet : null, lot: typeof e.lot === 'string' ? e.lot : null };
};

export function routesAccueil({ file, config, donnees, maintenant = Date.now }: OptionsAccueil): Hono {
  const api = new Hono();

  api.get('/accueil', async (c) => {
    const taches = file.liste(1000);
    /** Tâche la plus récente de chaque lot (la file rend les plus récentes d'abord). */
    const parLot = new Map<string, Tache>();
    for (const t of taches) {
      const { projet, lot } = entreeDe(t);
      if (t.machine !== NOM_MACHINE_LOT || !projet || !lot) continue;
      if (!parLot.has(`${projet}\0${lot}`)) parLot.set(`${projet}\0${lot}`, t);
    }

    const noms = new Map<string, string>();
    const titres = new Map<string, string>();
    const projets = [];
    for (const p of config().projets) {
      const nestor = await lireNestor(p.dossier);
      const nom = nestor?.projet.nom ?? p.id;
      noms.set(p.id, nom);
      const tacheDe = (lot: string) => parLot.get(`${p.id}\0${lot}`);
      const lots: LotSuivi[] = lotsDe(nestor?.plan).map((l) => {
        titres.set(`${p.id}\0${l.id}`, l.titre);
        return { id: l.id, titre: l.titre, type: l.type, phase: l.phase, etat: etatLot(l.etat, tacheDe(l.id), (d) => fs.existsSync(d)) };
      });
      const actif = lotActif(lots, tacheDe);
      const t = actif && tacheDe(actif.id);
      projets.push({
        id: p.id,
        nom,
        phases: phasesDe(lots, actif),
        ...avancementDe(lots),
        phasePlan: phasePlanDe(lots),
        lotActif: actif
          ? { id: actif.id, titre: actif.titre, etat: actif.etat, tache: t && t.etat !== 'finie' ? { etat: t.etat, etape: t.etape, ...avancement(t) } : null, mene: !!t }
          : null,
      });
    }

    const coherence = config()
      .projets.flatMap((p) => {
        const x = lireControle(donnees, p.id);
        return x ? [{ projet: p.id, nomProjet: noms.get(p.id) ?? p.id, lot: x.lot, le: x.le, ecarts: x.ecarts.length, nonControle: x.nonControle.length }] : [];
      })
      .sort((a, b) => b.le - a.le);

    const commun = (t: Tache) => {
      const { projet, lot } = entreeDe(t);
      return {
        tacheId: t.id,
        projet,
        nomProjet: projet ? (noms.get(projet) ?? projet) : null,
        lot,
        titre: (projet && lot && titres.get(`${projet}\0${lot}`)) || donneesDe(t)?.titre || null,
        etape: t.etape,
      };
    };

    const attentes = taches
      .filter((t) => t.etat === 'attente')
      .sort((a, b) => a.majLe - b.majLe || a.id - b.id)
      .map((t) => ({ ...commun(t), depuis: t.majLe, nbTests: donneesDe(t)?.plan?.checklist.length ?? null }));

    const enCours = taches.filter((t) => t.etat === 'en-cours').at(-1);
    const travail = enCours ? { ...commun(enCours), ...avancement(enCours) } : null;
    const suite = taches
      .filter((t) => t.etat === 'en-file')
      .sort((a, b) => a.id - b.id)
      .map(commun);

    const minuit = new Date(maintenant()).setHours(0, 0, 0, 0);
    const evenements: (Evenement & { id: number; le: number; nomProjet: string; lot: string })[] = [];
    for (const t of taches) {
      const { projet, lot } = entreeDe(t);
      if (t.machine !== NOM_MACHINE_LOT || !projet || !lot || t.majLe < minuit) continue;
      for (const p of file.passages(t.id)) {
        const le = p.fin ?? p.debut;
        const e = le >= minuit ? evenementDe(p) : null;
        if (e) evenements.push({ ...e, id: p.id, le, nomProjet: noms.get(projet) ?? projet, lot });
      }
    }
    evenements.sort((a, b) => b.le - a.le || b.id - a.id);

    const gpu = attentesGpu().map((a) => ({ id: a.id, libelle: a.libelle, motif: a.motif, raison: raisonAttente(a), depuis: a.depuis }));

    return c.json({ nom: config().nom ?? null, gpu, projets, attentes, travail, suite, coherence, evenements: evenements.slice(0, EVENEMENTS_MAX) });
  });

  return api;
}
