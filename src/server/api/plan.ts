/**
 * API de l'onglet Plan (L1-07d), derrière la connexion : lecture du plan, nouvelle demande, reprise d'un lot,
 * écarts du registre, mise à jour de la copie principale, lancement d'un lot.
 */
import fs from 'node:fs';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Config, ProjetSuivi } from '../config.js';
import type { FournisseurIA } from '../ia/types.js';
import type { Journal } from '../journal.js';
import { etatLot as etatReel } from '../lots/accueil.js';
import { tacheDuLot } from '../lots/decisions.js';
import { ajoutAuContenu, consigneDemande, identifiantSuivant, lireReponseDemande, SYSTEME_DEMANDE } from '../lots/demande.js';
import { schemaEntreeLot, type EntreeLot } from '../lots/machine.js';
import { ecrireSurMain, mettreAJour } from '../lots/plan-main.js';
import { ecrirePlan, lireControle, nestorDe, noterControle, trancherEcart } from '../lots/supervision.js';
import type { FileTaches } from '../moteur/file.js';
import { changerLotPlan, raisonNonLancable } from '../projets/formats.js';
import { etatLot as restesLot } from '../projets/git-lot.js';
import { raisonBlocageEcart, schemaProposition, trouverLot, type Proposition } from '../projets/plan-maitre.js';
import { masquerSecrets } from '../projets/secrets.js';
import { ecrireEnGardantFins } from '../lots/travail.js';
import path from 'node:path';

export interface OptionsPlan {
  file: FileTaches;
  config: () => Config;
  donnees: string;
  ia: () => FournisseurIA;
  /** Met un lot dans la file du moteur du serveur ; absent : lancement refusé (503). */
  lancer?: (e: EntreeLot) => number;
  journal?: Journal;
}

class Refus extends Error {
  constructor(
    message: string,
    readonly statut: 400 | 404 | 409 | 503 = 409,
  ) {
    super(message);
  }
}

const texte = z.string().trim().min(1).max(4000);

export function routesPlan(o: OptionsPlan): Hono {
  const api = new Hono();
  const journal = o.journal ?? (() => {});

  const projetDe = (id: string): ProjetSuivi => {
    const p = o.config().projets.find((x) => x.id === id);
    if (!p) throw new Refus(`Projet inconnu : ${id}.`, 404);
    return p;
  };

  /** Projet dont le plan s'écrit depuis Nestor (pas de document maître externe). */
  const modifiable = (id: string) => {
    const p = projetDe(id);
    const maitre = nestorDe(p.dossier).projet.plan_maitre;
    if (maitre) throw new Refus(`Plan en lecture seule : le document maître est ${maitre}.`);
    return p;
  };

  const route = (f: (c: Context) => Promise<unknown>) => async (c: Context) => {
    try {
      if (c.req.method === 'POST' && !(c.req.header('content-type') ?? '').toLowerCase().startsWith('application/json')) throw new Refus('Corps JSON attendu.', 400);
      return c.json((await f(c)) as object);
    } catch (e) {
      if (e instanceof Refus) return c.json({ erreur: e.message }, e.statut);
      if (e instanceof z.ZodError) return c.json({ erreur: `Requête ou réponse invalide : ${e.issues.map((i) => `${i.path.join('.') || '(corps)'} ${i.message}`).join(' ; ')}` }, 400);
      const m = masquerSecrets(e instanceof Error ? e.message : String(e));
      journal('ERREUR', `API du plan : ${m}`);
      return c.json({ erreur: m }, 500);
    }
  };

  api.get(
    '/projets/:projet/plan',
    route(async (c) => {
      const id = c.req.param('projet')!;
      const p = projetDe(id);
      const n = nestorDe(p.dossier);
      const phases = n.plan.phases.map((ph) => ({
        id: ph.id,
        titre: ph.titre,
        lots: ph.lots.map((l) => {
          const t = tacheDuLot(o.file, id, l.id);
          const etat = etatReel(l.etat, t, fs.existsSync);
          const ouverte = !!t && t.etat !== 'finie';
          const blocage = raisonBlocageEcart(n.plan, l.id) ?? null;
          return {
            id: l.id,
            titre: l.titre,
            module: l.module ?? null,
            type: l.type,
            etat,
            commit: l.commit ?? null,
            contenu: l.contenu ?? null,
            preuve: l.preuve ?? null,
            taches: l.taches.map((x) => ({ titre: x.titre, fait: !!x.fait })),
            blocage,
            lancable: etat === 'a-venir' && !ouverte && !blocage && l.mene !== 'conversation' && l.mene !== 'supervision' && !raisonNonLancable(l.id, l),
          };
        }),
      }));
      return {
        nom: n.projet.nom,
        maitre: n.projet.plan_maitre ?? null,
        modules: n.modules.modules.map((m) => ({ id: m.id, titre: m.titre })),
        phases,
        ecarts: n.plan.ecarts.filter((e) => e.etat === 'ouvert').map((e) => ({ id: e.id, le: e.le, texte: e.texte, lots: e.lots })),
        controle: lireControle(o.donnees, id),
      };
    }),
  );

  api.post(
    '/projets/:projet/plan/proposer',
    route(async (c) => {
      const id = c.req.param('projet')!;
      const p = modifiable(id);
      const { demande } = z.object({ demande: texte }).parse(await c.req.json());
      const n = nestorDe(p.dossier);
      const r = await o.ia().appeler({
        systeme: SYSTEME_DEMANDE,
        consigne: consigneDemande(n.plan, n.modules.modules, demande),
        modele: n.projet.ia.plan?.modele ?? 'sonnet',
        motif: `demande ${id}`,
      });
      return { proposition: lireReponseDemande(r.texte, n.plan, n.modules.modules) };
    }),
  );

  api.post(
    '/projets/:projet/plan/ajouter',
    route(async (c) => {
      const p = modifiable(c.req.param('projet')!);
      const corps = z.object({ proposition: schemaProposition, autreLot: z.string().optional() }).parse(await c.req.json());
      const r = await ecrireSurMain(
        p.dossier,
        (lot: string) => `Plan : demande ajoutée (${lot})`,
        () => {
          const n = nestorDe(p.dossier);
          let prop: Proposition = corps.proposition;
          // « Choisir un autre lot » : ce que la proposition apportait va au contenu de ce lot.
          if (corps.autreLot) {
            const ajout = prop.type === 'nouveau-lot' ? prop.lot.contenu : prop.apres.slice(prop.avant.length).replace(/^ ; /, '');
            prop = ajoutAuContenu(n.plan, corps.autreLot, ajout);
          } else if (prop.type === 'nouveau-lot') prop = { ...prop, lot: { ...prop.lot, id: identifiantSuivant(n.plan, prop.lot.module) } };
          else if (trouverLot(n.plan, prop.lot)?.etat !== 'a-venir') throw new Refus('Ce lot n\'est plus à venir.');
          ecrirePlan(p.dossier, n.plan.ecarts, [prop]);
          return prop.type === 'nouveau-lot' ? prop.lot.id : prop.lot;
        },
      );
      return { lot: r.resultat, commit: r.commit };
    }),
  );

  api.post(
    '/projets/:projet/plan/reprise',
    route(async (c) => {
      const p = modifiable(c.req.param('projet')!);
      const { origine, demande } = z.object({ origine: z.string(), demande: texte }).parse(await c.req.json());
      const r = await ecrireSurMain(
        p.dossier,
        (lot: string) => `Plan : reprise de ${origine} (${lot})`,
        () => {
          const n = nestorDe(p.dossier);
          const o2 = trouverLot(n.plan, origine);
          if (!o2?.module) throw new Refus(`Lot ${origine} absent du plan ou sans module.`);
          const lot = identifiantSuivant(n.plan, o2.module);
          ecrirePlan(p.dossier, n.plan.ecarts, [{ type: 'nouveau-lot', phase: o2.phase, lot: { id: lot, titre: `Reprise de ${origine} : ${o2.titre}`, module: o2.module, contenu: demande } }]);
          const fichier = path.join(p.dossier, '.nestor', 'plan.yaml');
          ecrireEnGardantFins(fichier, changerLotPlan(fs.readFileSync(fichier, 'utf8').replace(/\r\n/g, '\n'), lot, { type: 'reprise', origine } as never));
          ecrirePlan(p.dossier, n.plan.ecarts); // PLAN.md d'après le lot complété
          return lot;
        },
      );
      return { lot: r.resultat, commit: r.commit };
    }),
  );

  api.post(
    '/projets/:projet/plan/ecarts/:ecart',
    route(async (c) => {
      const id = c.req.param('projet')!;
      const p = modifiable(id);
      const ecart = c.req.param('ecart')!;
      const d = z.object({ accepte: z.boolean(), motif: z.string().max(2000).default('') }).parse(await c.req.json());
      if (!d.accepte && !d.motif.trim()) throw new Refus('Motif obligatoire pour refuser.', 400);
      const r = await ecrireSurMain(
        p.dossier,
        () => `Plan : écart ${ecart} ${d.accepte ? 'accepté' : 'refusé'}`,
        () => trancherEcart(p.dossier, { id: ecart, ...d }),
      );
      const controle = lireControle(o.donnees, id);
      if (controle) noterControle(o.donnees, id, { ...controle, ecarts: controle.ecarts.filter((x) => x.id !== ecart) });
      return { commit: r.commit };
    }),
  );

  api.post(
    '/projets/:projet/plan/synchroniser',
    route(async (c) => ({ dernier: await mettreAJour(projetDe(c.req.param('projet')!).dossier) })),
  );

  api.post(
    '/projets/:projet/lots/:lot/lancer',
    route(async (c) => {
      const id = c.req.param('projet')!;
      const lot = c.req.param('lot')!;
      if (!o.lancer) throw new Refus('Lancement indisponible sur ce serveur.', 503);
      const p = projetDe(id);
      const { demande } = z.object({ demande: texte }).parse(await c.req.json());
      const n = nestorDe(p.dossier);
      const l = trouverLot(n.plan, lot);
      const refus = raisonNonLancable(lot, l) ?? raisonBlocageEcart(n.plan, lot);
      if (refus || !l) throw new Refus(refus ?? `Lot ${lot} absent.`);
      if (l.etat !== 'a-venir') throw new Refus(`Lot ${lot} : ${l.etat}.`);
      // Sans la forge : une demande de fusion ouverte suppose la branche distante.
      const e = await restesLot({ depot: p.dossier, donnees: o.donnees, projet: id, lot }, null);
      if (e.dossier || e.brancheLocale || e.brancheDistante)
        throw new Refus(`Restes d'un essai précédent du lot ${lot} : annule-le d'abord (fiche du lot).`);
      // Contrôle et ajout sans attente entre les deux : deux clics ne lancent qu'une tâche.
      const t = tacheDuLot(o.file, id, lot);
      if (t && t.etat !== 'finie') throw new Refus(`Lot ${lot} déjà mené.`);
      const tache = o.lancer(schemaEntreeLot.parse({ projet: id, lot, demande, ...(l.origine ? { origine: l.origine } : {}) }));
      journal('INFO', `Interface : lot ${id}/${lot} lancé (tâche ${tache})`);
      return { tache };
    }),
  );

  return api;
}
