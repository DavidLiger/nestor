/**
 * API de lecture de l'interface (générique, lecture seule : GET seulement).
 * Elle rend les projets suivis, les lots de chaque projet avec leur état et l'étape de leur tâche,
 * les attentes de David et ce que fait le travailleur. Aucune décision ici (décisions : api/lots.ts).
 */
import { Hono } from 'hono';
import { attentesGpu } from '../gpu/verrou.js';
import type { Config } from '../config.js';
import type { FileTaches, Tache } from '../moteur/file.js';
import { racineDepot } from '../patchs/git.js';
import { verifierNestor } from '../projets/formats.js';
import { lotsDuPlan, type PlanMaitre } from '../projets/plan-maitre.js';

export interface OptionsLecture {
  file: FileTaches;
  /** Lue à chaque requête (projets suivis à jour). */
  config: () => Config;
  /** Informations propres au serveur, ajoutées à l'état. */
  systeme?: () => Record<string, unknown>;
}

interface EntreeTache {
  projet?: string;
  lot?: string;
}

const entreeDe = (t: Tache): EntreeTache => {
  const e = t.entree as EntreeTache | null;
  return { projet: typeof e?.projet === 'string' ? e.projet : undefined, lot: typeof e?.lot === 'string' ? e.lot : undefined };
};

const resumeTache = (t: Tache) => ({ id: t.id, machine: t.machine, etape: t.etape, etat: t.etat, issue: t.issue });

/** Tâche n / total, seulement si le contexte de la tâche les donne. */
export function avancement(t: Tache): { n?: number; total?: number } {
  const c = t.contexte as { travail?: { mode?: unknown; index?: unknown }; plan?: { taches?: unknown } } | null;
  const index = c?.travail?.mode === 'tache' ? c.travail.index : undefined;
  const taches = c?.plan?.taches;
  if (typeof index === 'number' && Array.isArray(taches) && taches.length > 0) return { n: index + 1, total: taches.length };
  return {};
}

export async function lireNestor(dossier: string) {
  let racine = dossier;
  try {
    racine = await racineDepot(dossier);
  } catch {
    // pas un dépôt Git : le dossier lui-même
  }
  try {
    const r = verifierNestor(racine);
    return r.ok ? r.nestor : undefined;
  } catch {
    return undefined;
  }
}

export interface LotLu {
  id: string;
  titre: string;
  type: string;
  etat: string;
  module: string;
  phase: string;
}

export function lotsDe(plan: PlanMaitre | undefined): LotLu[] {
  return plan ? lotsDuPlan(plan).map((l) => ({ id: l.id, titre: l.titre, type: l.type, etat: l.etat, module: l.module ?? '', phase: l.phase })) : [];
}

export function routesLecture({ file, config, systeme }: OptionsLecture): Hono {
  const api = new Hono();

  api.get('/projets', async (c) => {
    const projets = [];
    for (const p of config().projets) {
      const nestor = await lireNestor(p.dossier);
      projets.push({ id: p.id, nom: nestor?.projet.nom ?? p.id });
    }
    return c.json({ projets });
  });

  api.get('/projets/:id/lots', async (c) => {
    const id = c.req.param('id');
    const suivi = config().projets.find((p) => p.id === id);
    if (!suivi) return c.json({ erreur: `Projet inconnu : ${id}.` }, 404);
    const nestor = await lireNestor(suivi.dossier);
    const taches = file.liste(1000).filter((t) => entreeDe(t).projet === id);
    const lots = lotsDe(nestor?.plan).map((l) => {
      const siennes = taches.filter((t) => entreeDe(t).lot === l.id);
      const t = siennes.find((x) => x.etat !== 'finie') ?? siennes[0];
      return { ...l, tache: t ? resumeTache(t) : null };
    });
    return c.json({ projet: { id, nom: nestor?.projet.nom ?? id }, lots });
  });

  api.get('/attentes', (c) => {
    const attentes = file
      .liste(1000)
      .filter((t) => t.etat === 'attente')
      .map((t) => {
        const e = entreeDe(t);
        return { tacheId: t.id, projet: e.projet ?? null, lot: e.lot ?? null, etape: t.etape, depuis: t.majLe };
      });
    return c.json({ attentes });
  });

  api.get('/etat', (c) => {
    const t = file.liste(1000).filter((x) => x.etat === 'en-cours').at(-1);
    const travail = t ? { tacheId: t.id, projet: entreeDe(t).projet ?? null, lot: entreeDe(t).lot ?? null, etape: t.etape, ...avancement(t) } : null;
    // Attentes de la carte graphique sur lesquelles David peut agir (compteur « À faire pour moi »).
    const gpuMemoire = attentesGpu().filter((a) => a.motif === 'memoire').length;
    return c.json({ ...(systeme?.() ?? {}), auRepos: !t, travail, gpuMemoire });
  });

  return api;
}
