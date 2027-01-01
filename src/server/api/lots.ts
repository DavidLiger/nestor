/**
 * API des lots de l'écran « Lot en cours » (L1-07b1), derrière la connexion :
 *   GET  /lots-en-cours                         lots menés par Nestor (attentes de David d'abord)
 *   GET  /projets/:projet/lots/:lot             vue du lot : frise, question, plan, checklist, portes, fiche, passages, coût
 *   POST /projets/:projet/lots/:lot/decision    décision de David (mêmes contrôles et effets que « lot decider »)
 *   POST /projets/:projet/lots/:lot/annuler     annulation du lot (mêmes effets que « lot annuler »)
 * Les changements arrivent ensuite par le flux SSE. Générique : aucun projet ni stack particulier.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Etat } from '../etat.js';
import type { Journal } from '../journal.js';
import { annulerLotEtTache, ErreurDecision, preparerDecision, preparerEcarts, tacheDuLot } from '../lots/decisions.js';
import { lireDonneesLot, NOM_MACHINE_LOT, prefixeMotif, type LigneChecklist } from '../lots/machine.js';
import { liensLot, patchLot } from '../lots/liens.js';
import { trouverLot } from '../projets/plan-maitre.js';
import { donneesVues, friseLot, passagesVus, questionDe } from '../lots/vue.js';
import type { FileTaches, Tache } from '../moteur/file.js';
import { lireFicheLot } from '../projets/formats.js';
import { creerForge, type Forge } from '../projets/forge.js';
import type { ContexteLot } from '../projets/git-lot.js';
import { masquerSecrets } from '../projets/secrets.js';
import { lireNestor, lotsDe } from './lecture.js';

export type Decideur = (tacheId: number, oui: boolean, commentaire: string, details?: unknown) => unknown;

export interface OptionsLots {
  file: FileTaches;
  config: () => Config;
  etat: Etat;
  donnees: string;
  /** Décision donnée au moteur du serveur ; absente : décisions refusées (503). */
  decider?: Decideur;
  /** Retour arrière Git d'un lot (remplaçable dans les tests). */
  annulerGit?: (c: ContexteLot, f: Forge | null) => Promise<string[]>;
  journal?: Journal;
}

const schemaDecision = z
  .object({
    tache: z.number().int().positive(),
    etape: z.string().min(1),
    oui: z.boolean(),
    commentaire: z.string().max(4000).default(''),
    checklist: z
      .array(z.object({ n: z.number().int().positive(), ok: z.boolean(), commentaire: z.string().max(2000).default('') }).strict())
      .max(200)
      .optional(),
    ecarts: z
      .array(z.object({ id: z.string(), accepte: z.boolean(), motif: z.string().max(2000).default('') }).strict())
      .max(100)
      .optional(),
  })
  .strict();

const RUBRIQUES_VUES = ['Objectif', 'Ce qui a été fait', 'Décisions', 'Limites connues', 'Comment vérifier'] as const;
const ORDRE_ETAT: Record<string, number> = { attente: 0, 'en-cours': 1, 'en-file': 2, finie: 3 };

const entreeDe = (t: Tache) => (t.entree ?? {}) as { projet?: string; lot?: string };

export function routesLots(o: OptionsLots): Hono {
  const api = new Hono();
  const journal = o.journal ?? (() => {});

  const suiviDe = (id: string) => o.config().projets.find((p) => p.id === id);

  /** Corps JSON exigé (une requête d'un autre site ne peut pas l'envoyer sans pré-vérification). */
  const corpsJson = async (c: Context): Promise<unknown> => {
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')) throw new ErreurDecision('invalide', 'Corps JSON attendu.');
    return c.req.json().catch(() => {
      throw new ErreurDecision('invalide', 'Corps JSON illisible.');
    });
  };

  const erreur = (c: Context, e: unknown) => {
    if (e instanceof ErreurDecision) return c.json({ erreur: e.message }, e.code === 'invalide' ? 400 : 409);
    if (e instanceof z.ZodError) return c.json({ erreur: `Requête invalide : ${e.issues.map((i) => `${i.path.join('.') || '(corps)'} ${i.message}`).join(' ; ')}` }, 400);
    const m = masquerSecrets(e instanceof Error ? e.message : String(e));
    journal('ERREUR', `API des lots : ${m}`);
    return c.json({ erreur: m }, 500);
  };

  api.get('/lots-en-cours', async (c) => {
    const vus = new Map<string, Tache>();
    for (const t of o.file.liste(1000)) {
      const e = entreeDe(t);
      if (t.machine !== NOM_MACHINE_LOT || !e.projet || !e.lot) continue;
      const cle = `${e.projet}\0${e.lot}`;
      if (!vus.has(cle)) vus.set(cle, t);
    }
    const titres = new Map<string, Map<string, string>>();
    const lots = [];
    for (const t of [...vus.values()].sort((a, b) => (ORDRE_ETAT[a.etat] ?? 9) - (ORDRE_ETAT[b.etat] ?? 9) || b.majLe - a.majLe).slice(0, 30)) {
      const { projet, lot } = entreeDe(t) as { projet: string; lot: string };
      if (!titres.has(projet)) {
        const suivi = suiviDe(projet);
        const n = suivi ? await lireNestor(suivi.dossier) : undefined;
        titres.set(projet, new Map(lotsDe(n?.plan).map((l) => [l.id, l.titre])));
      }
      lots.push({ projet, lot, titre: titres.get(projet)!.get(lot) ?? null, tacheId: t.id, etat: t.etat, etape: t.etape, issue: t.issue ?? null, majLe: t.majLe });
    }
    return c.json({ lots });
  });

  api.get('/projets/:projet/lots/:lot', async (c) => {
    const projet = c.req.param('projet');
    const lot = c.req.param('lot');
    const suivi = suiviDe(projet);
    if (!suivi) return c.json({ erreur: `Projet inconnu : ${projet}.` }, 404);
    const t = tacheDuLot(o.file, projet, lot);
    const d = t ? lireDonneesLot(t) : undefined;
    // Le dossier de travail porte l'état du lot écrit par Nestor ; sinon la copie principale.
    const nestor = (d?.worktree && fs.existsSync(d.worktree) ? await lireNestor(d.worktree) : undefined) ?? (await lireNestor(suivi.dossier));
    const l = lotsDe(nestor?.plan).find((x) => x.id === lot);
    if (!l && !t) return c.json({ erreur: `Lot inconnu : ${lot}.` }, 404);
    const passages = t ? o.file.passages(t.id) : [];
    let fiche: Record<string, string> | null = null;
    const f = d?.worktree && path.join(d.worktree, '.nestor', 'lots', `${lot}.md`);
    if (f && fs.existsSync(f) && d && ['en-revue', 'valide', 'livre'].includes(d.etat ?? '')) {
      try {
        const r = lireFicheLot(fs.readFileSync(f, 'utf8')).rubriques;
        fiche = Object.fromEntries(RUBRIQUES_VUES.filter((n) => r[n]?.trim()).map((n) => [n, masquerSecrets(r[n]!.trim())]));
      } catch {
        fiche = null; // fiche en cours d'écriture ou illisible : rien à montrer
      }
    }
    const b = t ? o.etat.bilanAppelsIA(prefixeMotif(projet, lot, t.id)) : undefined;
    // Dernière checklist donnée par David : d'après son passage (le contexte ne la garde qu'après la fiche).
    const pc = [...passages].reverse().find((p) => p.etape === 'checklist' && (p.issue === 'oui' || p.issue === 'non'));
    const lignesPc = (pc?.sortie as { details?: unknown } | null)?.details;
    const derniereChecklist = pc && Array.isArray(lignesPc) ? { lignes: lignesPc as LigneChecklist[], ok: pc.issue === 'oui', le: new Date(pc.fin ?? pc.debut).toISOString() } : null;
    return c.json({
      projet: { id: projet, nom: nestor?.projet.nom ?? projet },
      lot: { id: lot, titre: l?.titre ?? d?.titre ?? lot, type: l?.type ?? d?.type ?? null, etat: d?.etat ?? l?.etat ?? null, module: l?.module ?? d?.module ?? null },
      tache: t ? { id: t.id, etat: t.etat, etape: t.etape, issue: t.issue ?? null, erreur: t.erreur ? masquerSecrets(t.erreur) : null, creeLe: t.creeLe, majLe: t.majLe } : null,
      question: questionDe(t),
      frise: friseLot(t, passages),
      ...(d ? donneesVues(d) : {}),
      derniereChecklist,
      correctionsMax: o.config().lots.correctionsPortes,
      fiche,
      passages: passagesVus(passages),
      cout: b
        ? { appels: b.appels, erreurs: b.erreurs, entree: b.totalEntree, cacheLecture: b.cacheLecture, sortie: b.sortie, dureeMs: b.dureeMs, modeles: b.parModele }
        : null,
      annulable: !t || (t.etat !== 'en-cours' && t.etat !== 'en-file'),
    });
  });

  /** Lot dans la copie principale, sa tâche la plus récente et son commit de code. */
  const lotDe = async (projet: string, lot: string) => {
    const suivi = suiviDe(projet);
    if (!suivi) return null;
    const t = tacheDuLot(o.file, projet, lot);
    const d = t ? lireDonneesLot(t) : undefined;
    const worktree = d?.worktree && fs.existsSync(d.worktree) ? d.worktree : null;
    const nestor = (worktree ? await lireNestor(worktree) : undefined) ?? (await lireNestor(suivi.dossier));
    const l = nestor ? trouverLot(nestor.plan, lot) : undefined;
    if (!l && !t) return null;
    return { suivi, d, l, worktree, commit: d?.livraison?.commit ?? l?.commit ?? null };
  };

  api.get('/projets/:projet/lots/:lot/fiche', async (c) => {
    const { projet, lot } = c.req.param();
    try {
      const x = await lotDe(projet, lot);
      if (!x) return c.json({ erreur: `Lot inconnu : ${projet}/${lot}.` }, 404);
      const { suivi, d, l, worktree, commit } = x;
      const fichier = path.join(worktree ?? suivi.dossier, '.nestor', 'lots', `${lot}.md`);
      let rubriques: Record<string, string> = {};
      if (fs.existsSync(fichier)) {
        try {
          const r = lireFicheLot(fs.readFileSync(fichier, 'utf8')).rubriques;
          rubriques = Object.fromEntries(RUBRIQUES_VUES.filter((n) => r[n]?.trim()).map((n) => [n, masquerSecrets(r[n]!.trim())]));
        } catch {
          rubriques = {}; // fiche illisible : rien à montrer
        }
      }
      return c.json({
        contenu: l?.contenu ?? null,
        preuve: l?.preuve ?? null,
        rubriques,
        liens: await liensLot(suivi.dossier, lot, commit, d?.livraison?.demande ?? null),
      });
    } catch (err) {
      return erreur(c, err);
    }
  });

  api.get('/projets/:projet/lots/:lot/patch', async (c) => {
    const { projet, lot } = c.req.param();
    try {
      const x = await lotDe(projet, lot);
      if (!x) return c.json({ erreur: `Lot inconnu : ${projet}/${lot}.` }, 404);
      return c.json(await patchLot(x.suivi.dossier, lot, x.commit, x.worktree));
    } catch (err) {
      return erreur(c, err);
    }
  });

  api.post('/projets/:projet/lots/:lot/decision', async (c) => {
    const projet = c.req.param('projet');
    const lot = c.req.param('lot');
    try {
      if (!o.decider) return c.json({ erreur: 'Décisions indisponibles sur ce serveur.' }, 503);
      const corps = schemaDecision.parse(await corpsJson(c));
      const t = o.file.lire(corps.tache);
      const e = t && entreeDe(t);
      if (!t || t.machine !== NOM_MACHINE_LOT || e?.projet !== projet || e?.lot !== lot) return c.json({ erreur: `Tâche ${corps.tache} : pas celle du lot ${projet}/${lot}.` }, 404);
      if (t.etat !== 'attente' || t.etape !== corps.etape)
        return c.json({ erreur: `La question a changé (tâche ${t.id} : ${t.etat}, étape « ${t.etape} ») : la page se met à jour.` }, 409);
      const lignes: LigneChecklist[] | undefined = corps.checklist?.map((l) => ({ n: l.n, ok: l.ok, commentaire: l.commentaire.trim() }));
      const details = corps.ecarts ? preparerEcarts(t, corps.oui, corps.ecarts) : preparerDecision(t, corps.oui, corps.commentaire, lignes);
      o.decider(t.id, corps.oui, corps.commentaire.trim(), details);
      journal('INFO', `Interface : décision « ${corps.oui ? 'oui' : 'non'} » sur ${projet}/${lot} (tâche ${t.id}, étape ${t.etape})`);
      const apres = o.file.lire(t.id)!;
      return c.json({ ok: true, tache: { id: apres.id, etat: apres.etat, etape: apres.etape } });
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'pas-en-attente') return c.json({ erreur: (err as Error).message }, 409);
      return erreur(c, err);
    }
  });

  api.post('/projets/:projet/lots/:lot/annuler', async (c) => {
    const projet = c.req.param('projet');
    const lot = c.req.param('lot');
    try {
      await corpsJson(c);
      const suivi = suiviDe(projet);
      if (!suivi) return c.json({ erreur: `Projet inconnu : ${projet}.` }, 404);
      const r = await annulerLotEtTache({
        file: o.file,
        contexte: { depot: suivi.dossier, donnees: o.donnees, projet, lot },
        forge: creerForge(suivi.forge),
        annulerGit: o.annulerGit,
      });
      journal('INFO', `Interface : lot ${projet}/${lot} annulé${r.tache ? ` (tâche ${r.tache} terminée)` : ''} : ${r.etapes.join(' ; ')}`);
      return c.json({ ok: true, tache: r.tache ?? null, etapes: r.etapes.map((x) => masquerSecrets(x)) });
    } catch (err) {
      return erreur(c, err);
    }
  });

  return api;
}
