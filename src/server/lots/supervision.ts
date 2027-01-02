/**
 * Supervision d'un lot (M14, L1-07c2) : contrôles déterministes, appel de cohérence (IA, sans mémoire),
 * écarts et propositions de mise à jour du plan, décisions de David, dernier contrôle, relais.
 * L'IA ne change rien : Nestor contrôle sa réponse, David accepte ou refuse.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import type { FournisseurIA } from '../ia/types.js';
import { git } from '../patchs/git.js';
import { iaDuProjet, lireFicheLot, lirePlanMaitre, trouverLot, verifierNestor, ErreurFormatNestor, ID, type DossierNestor } from '../projets/formats.js';
import {
  CHAMPS_PROPOSABLES, ecrireEcartsDansTexte, genererPlanMd, lotsDuPlan, texteProposition,
  type Ecart, type PlanMaitre, type Proposition,
} from '../projets/plan-maitre.js';
import { sansBlocCode } from './plan.js';
import { ecrireEnGardantFins, ecrirePlanMd } from './travail.js';

const MAX_DOCUMENT = 20_000;
const lireLF = (f: string) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');

export function nestorDe(racine: string): DossierNestor {
  const r = verifierNestor(racine);
  if (!r.ok) throw new ErreurFormatNestor(r.problemes);
  return r.nestor;
}

// ----- Contrôles déterministes -----

export interface Controles {
  ecarts: string[];
  /** Ce que Nestor ne sait pas vérifier : dit, jamais compté comme bon. */
  nonControle: string[];
}

export async function controlesPlan(racine: string, idLot: string): Promise<Controles> {
  const n = nestorDe(racine);
  const lot = trouverLot(n.plan, idLot);
  if (!lot) return { ecarts: [`Lot ${idLot} absent de plan.yaml`], nonControle: [] };
  const ecarts: string[] = [];
  const nonControle: string[] = [];
  const md = path.join(racine, '.nestor', 'PLAN.md');
  if (!fs.existsSync(md) || lireLF(md) !== genererPlanMd(n.plan, n.projet.nom)) ecarts.push('PLAN.md ne correspond pas à plan.yaml (plan generer)');
  const restantes = lot.taches.filter((t) => !t.fait).map((t) => t.titre);
  if (restantes.length) ecarts.push(`Tâches du lot ${idLot} non cochées : ${restantes.join(' ; ')}`);
  for (const l of lotsDuPlan(n.plan).filter((x) => x.commit)) {
    const r = await git(racine, ['cat-file', '-e', `${l.commit}^{commit}`]);
    if (r.code !== 0) ecarts.push(`Lot ${l.id} : commit ${l.commit} introuvable dans le dépôt`);
  }
  if (lot.ecrans && lot.ecrans.trim() !== '—') nonControle.push(`écrans « ${lot.ecrans} » : validation de la maquette non contrôlée (pas d'ecrans.yaml)`);
  return { ecarts, nonControle };
}

// ----- Appel de cohérence -----

export const SYSTEME_SUPERVISION = [
  "Tu es le contrôleur de cohérence de Nestor. Tu n'as aucun outil et aucune mémoire : tout ce que tu sais est dans le message.",
  "Compare ce qui a été livré à ce que le plan demandait (contenu et preuve du lot), à la constitution, à l'architecture et à la maquette quand elles sont jointes.",
  "Relève seulement des écarts prouvés par un extrait du message : demandé et non livré, livré et non prévu, lot suivant devenu faux, décision à prendre.",
  "La demande faite au lancement ne retire rien au lot : ce que son contenu ou sa preuve exigent et qui manque est un écart.",
  "Les états et les commits du plan sont tenus par Nestor : jamais un écart. Ne redis pas un écart déjà au registre.",
  'Réponds en YAML seul :',
  'ecarts:',
  '  - texte: constat en une phrase',
  '    preuve: extrait qui le prouve',
  '    lots: [identifiants des lots à ne pas lancer tant que cet écart n’est pas tranché]',
  '    proposition:   # facultative, une seule des deux formes',
  `      lot: ID        # forme 1 : changer un champ (${CHAMPS_PROPOSABLES.join(', ')}) d'un lot`,
  '      champ: contenu',
  '      apres: nouveau texte complet du champ',
  '      # forme 2 : nouveau_lot: { id, titre, module, phase, contenu, preuve }',
  'Rien à signaler : « ecarts: [] ».',
].join('\n');

export interface MatiereSupervision {
  demande?: string;
  /** Ce qui a été livré : fiche, checklists, portes. */
  rapport: string;
  diff: string;
}

const borne = (t: string) => (t.length > MAX_DOCUMENT ? `${t.slice(0, MAX_DOCUMENT)}\n[coupé]` : t);

export function consigneSupervision(racine: string, idLot: string, m: MatiereSupervision): string {
  const n = nestorDe(racine);
  const lot = trouverLot(n.plan, idLot)!;
  const phase = n.plan.phases.find((p) => p.id === lot.phase)!;
  const doc = (nom: string) => {
    const f = path.join(racine, '.nestor', nom);
    return fs.existsSync(f) ? borne(lireLF(f)) : null;
  };
  const architecture = doc('ARCHITECTURE.md');
  const maquette = lot.ecrans ? (doc('ecrans.yaml') ?? doc('MAQUETTE.md')) : null;
  const suivants = phase.lots.filter((l) => l.id !== idLot && l.etat === 'a-venir').map(({ id, titre, module, contenu, preuve }) => ({ id, titre, module, contenu, preuve }));
  const registre = n.plan.ecarts.filter((e) => !(e.lot === idLot && e.etat === 'ouvert')).map((e) => `- ${e.id} (${e.etat}) : ${e.texte}`);
  const { titre, module, contenu, preuve, ecrans } = lot;
  const bloc = (t: string, c: string | null | undefined) => (c?.trim() ? [`## ${t}`, c.trim(), ''] : []);
  return [
    ...bloc('Constitution', doc('CONSTITUTION.md')),
    ...bloc(`Lot ${idLot} dans le plan (phase ${phase.id})`, YAML.stringify({ titre, module, contenu, preuve, ecrans }, { lineWidth: 0 })),
    ...bloc('Demande faite au lancement', m.demande),
    ...bloc('Lots à venir de la phase', suivants.length ? YAML.stringify(suivants, { lineWidth: 0 }) : 'aucun'),
    ...bloc('Modules', n.modules.modules.map((x) => x.id).join(', ')),
    ...bloc('Registre des écarts', registre.join('\n')),
    ...bloc('Architecture', architecture),
    ...bloc('Maquette (résumé)', maquette),
    ...bloc('Rapport du lot', m.rapport),
    ...bloc('Changements', borne(m.diff)),
  ].join('\n');
}

const texte = z.string().trim().min(1);
const schemaReponse = z
  .object({
    ecarts: z.array(
      z
        .object({
          texte,
          preuve: z.string().optional(),
          lots: z.array(z.coerce.string()).default([]),
          proposition: z.record(z.string(), z.unknown()).optional(),
        })
        .strict(),
    ),
  })
  .strict();

const schemaChamp = z.object({ lot: z.coerce.string(), champ: z.enum(CHAMPS_PROPOSABLES), apres: texte }).strict();
const schemaNouveau = z
  .object({
    nouveau_lot: z
      .object({ id: z.string().regex(ID), titre: texte, module: texte, phase: z.coerce.string(), contenu: texte, preuve: texte.optional() })
      .strict(),
  })
  .strict();

export interface Constat {
  source: Ecart['source'];
  texte: string;
  preuve?: string;
  lots: string[];
  proposition?: Proposition;
}

export type LectureSupervision = { ok: true; constats: Constat[] } | { ok: false; problemes: string[] };

/** Proposition contrôlée contre le plan ; « avant » est relevé par Nestor, jamais demandé à l'IA. */
function proposition(brute: Record<string, unknown>, n: DossierNestor): Proposition | string {
  const neuf = schemaNouveau.safeParse(brute);
  if (neuf.success) {
    const { phase, ...lot } = neuf.data.nouveau_lot;
    if (trouverLot(n.plan, lot.id)) return `lot ${lot.id} déjà dans le plan`;
    if (!n.plan.phases.some((p) => p.id === phase)) return `phase ${phase} inconnue`;
    if (!n.modules.modules.some((m) => m.id === lot.module)) return `module ${lot.module} inconnu`;
    return { type: 'nouveau-lot', phase, lot };
  }
  const champ = schemaChamp.safeParse(brute);
  if (!champ.success) return 'forme non reconnue (champ permis : titre, contenu, preuve)';
  const lot = trouverLot(n.plan, champ.data.lot);
  if (!lot) return `lot ${champ.data.lot} inconnu`;
  return { type: 'champ', ...champ.data, avant: lot[champ.data.champ] ?? '' };
}

export function lireReponseSupervision(reponse: string, n: DossierNestor): LectureSupervision {
  let brut: unknown;
  try {
    brut = YAML.parse(sansBlocCode(reponse));
  } catch (e) {
    return { ok: false, problemes: [`YAML illisible : ${(e as Error).message.split('\n')[0]}`] };
  }
  const r = schemaReponse.safeParse(brut);
  if (!r.success) return { ok: false, problemes: r.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`) };
  const constats = r.data.ecarts.map((e): Constat => {
    const p = e.proposition ? proposition(e.proposition, n) : undefined;
    const neuf = typeof p === 'object' && p.type === 'nouveau-lot' ? p.lot.id : undefined;
    return {
      source: 'coherence',
      texte: typeof p === 'string' ? `${e.texte} (proposition écartée par Nestor : ${p})` : e.texte,
      preuve: e.preuve,
      lots: [...new Set(e.lots.filter((l) => trouverLot(n.plan, l) || l === neuf))],
      proposition: typeof p === 'object' ? p : undefined,
    };
  });
  return { ok: true, constats };
}

export async function appelerSupervision(ia: FournisseurIA, racine: string, idLot: string, m: MatiereSupervision, motif: string, dossierPreuves?: string): Promise<string> {
  const consigne = consigneSupervision(racine, idLot, m);
  const choix = iaDuProjet(nestorDe(racine).projet, 'supervision');
  if (dossierPreuves) fs.writeFileSync(path.join(dossierPreuves, 'consigne.txt'), consigne, 'utf8');
  return (await ia.appeler({ systeme: SYSTEME_SUPERVISION, consigne, ...choix, motif })).texte;
}

/** Changements d'un lot mené en conversation : son commit de code. */
export async function diffDuCommit(racine: string, commit: string): Promise<string> {
  const r = await git(racine, ['show', '--stat=100', '--patch', '--no-color', '--no-renames', commit, '--', '.', ':(exclude)package-lock.json', ':(exclude).nestor/preuves']);
  if (r.code !== 0) throw new Error(`Commit ${commit} illisible`);
  return r.sortie.toString('utf8');
}

// ----- Registre -----

export const ecrirePlan = (racine: string, ecarts: Ecart[], appliquees: Proposition[] = []) => {
  const fichier = path.join(racine, '.nestor', 'plan.yaml');
  const texteNeuf = ecrireEcartsDansTexte(lireLF(fichier), ecarts, appliquees);
  lirePlanMaitre(texteNeuf, '.nestor/plan.yaml');
  ecrireEnGardantFins(fichier, texteNeuf);
  ecrirePlanMd(racine);
};

/**
 * Constats d'une supervision numérotés ; ils remplacent les écarts encore ouverts du même lot (contrôle relancé).
 * Projet à document maître externe : rien n'est écrit, les écarts sont seulement rendus.
 */
export function enregistrerEcarts(racine: string, idLot: string, constats: Constat[], le: string): Ecart[] {
  const n = nestorDe(racine);
  const gardes = n.plan.ecarts.filter((e) => !(e.lot === idLot && e.etat === 'ouvert'));
  let no = gardes.filter((e) => e.lot === idLot).reduce((max, e) => Math.max(max, Number(/-(\d+)$/.exec(e.id)?.[1] ?? 0)), 0);
  const neufs: Ecart[] = constats.map((c) => ({
    id: `E-${idLot}-${++no}`, le, lot: idLot, source: c.source, texte: c.texte, lots: c.lots, etat: 'ouvert',
    ...(c.preuve ? { preuve: c.preuve } : {}),
    ...(c.proposition ? { proposition: c.proposition } : {}),
  }));
  if (!n.projet.plan_maitre && (neufs.length || gardes.length !== n.plan.ecarts.length)) ecrirePlan(racine, [...gardes, ...neufs]);
  return neufs;
}

export interface DecisionEcart {
  id: string;
  accepte: boolean;
  motif: string;
}

/** Décision de David sur un écart : accepté, sa proposition est appliquée au plan ; refusé, motif obligatoire. */
export function trancherEcart(racine: string, d: DecisionEcart): Ecart {
  const ecarts = nestorDe(racine).plan.ecarts;
  const e = ecarts.find((x) => x.id === d.id);
  if (!e) throw new Error(`Écart ${d.id} absent du registre`);
  if (e.etat !== 'ouvert') throw new Error(`Écart ${d.id} déjà tranché (${e.etat})`);
  if (!d.accepte && !d.motif.trim()) throw new Error(`Écart ${d.id} : motif obligatoire pour refuser`);
  const tranche: Ecart = { ...e, etat: d.accepte ? 'accepte' : 'refuse', ...(d.motif.trim() ? { motif: d.motif.trim() } : {}) };
  ecrirePlan(racine, ecarts.map((x) => (x.id === d.id ? tranche : x)), d.accepte && e.proposition ? [e.proposition] : []);
  return tranche;
}

export const lignesEcart = (e: Pick<Ecart, 'id' | 'texte' | 'lots' | 'preuve' | 'proposition'>): string[] => [
  `${e.id} : ${e.texte}`,
  ...(e.preuve ? [`  Preuve : ${e.preuve}`] : []),
  ...(e.lots.length ? [`  Bloque : ${e.lots.join(', ')}`] : []),
  ...(e.proposition ? [`  Proposition : ${texteProposition(e.proposition)}`] : []),
];

// ----- Dernier contrôle (données de Nestor, hors dépôt : Accueil et relais) -----

export interface DernierControle {
  lot: string;
  le: number;
  ecarts: { id: string; texte: string }[];
  nonControle: string[];
}

const fichierControle = (donnees: string, projet: string) => path.join(donnees, 'supervision', `${projet}.json`);

export function noterControle(donnees: string, projet: string, c: DernierControle): void {
  fs.mkdirSync(path.dirname(fichierControle(donnees, projet)), { recursive: true });
  fs.writeFileSync(fichierControle(donnees, projet), JSON.stringify(c, null, 2), 'utf8');
}

export function lireControle(donnees: string, projet: string): DernierControle | null {
  try {
    return JSON.parse(fs.readFileSync(fichierControle(donnees, projet), 'utf8')) as DernierControle;
  } catch {
    return null;
  }
}

// ----- Préparer un relais -----

const TITRE_REGLES = /^##\s+Règles de transmission.*$/m;

/** Section « Règles de transmission » d'un document, recopiée à l'identique (jusqu'au titre suivant). */
export function extraireRegles(document: string): string | null {
  const t = document.replace(/\r\n/g, '\n');
  const m = TITRE_REGLES.exec(t);
  if (!m) return null;
  const reste = t.slice(m.index + m[0].length);
  const fin = reste.search(/^##\s/m);
  return (m[0] + (fin < 0 ? reste : reste.slice(0, fin))).trimEnd();
}

/** Lignes non « décidé » du tableau « Écarts ouverts » d'un document maître externe, recopiées à l'identique. */
export function extraireEcartsOuverts(document: string): string[] | null {
  const t = document.replace(/\r\n/g, '\n');
  const m = /^##\s+Écarts ouverts.*$/m.exec(t);
  if (!m) return null;
  const reste = t.slice(m.index + m[0].length);
  const fin = reste.search(/^##\s/m);
  const tableau = (fin < 0 ? reste : reste.slice(0, fin)).split('\n').filter((l) => l.startsWith('|'));
  return tableau.slice(2).filter((l) => l.split('|').at(-2)?.trim() !== 'décidé');
}

export async function texteRelais(racine: string, plan: PlanMaitre, nom: string, maitre: string | undefined, controle: DernierControle | null, regles: string | null, duMaitre: string[] | null = null): Promise<string> {
  const journalGit = await git(racine, ['log', '--all', '--format=%h %s']);
  const commitsPlan = new Map<string, string>();
  for (const l of journalGit.sortie.toString('utf8').split('\n')) {
    const m = /^([0-9a-f]+) (\S+) : plan, commit /.exec(l);
    if (m && !commitsPlan.has(m[2])) commitsPlan.set(m[2], m[1]);
  }
  const fait = (e: string) => e === 'valide' || e === 'livre';
  const lots = lotsDuPlan(plan);
  const etat = plan.phases.map((p) => {
    const comptes = p.lots.filter((l) => l.etat !== 'abandonne');
    return `- Phase ${p.id} — ${p.titre} : ${comptes.filter((l) => fait(l.etat)).length} / ${comptes.length}`;
  });
  const valides = lots.filter((l) => fait(l.etat)).map((l) => `- ${l.id} : code ${l.commit ? `\`${l.commit}\`` : '—'}, plan ${commitsPlan.has(l.id) ? `\`${commitsPlan.get(l.id)}\`` : '—'}`);
  const ouverts = maitre
    ? [
        ...(duMaitre ?? [`À fournir : tableau « Écarts ouverts » de ${maitre} (--regles)`]),
        ...(controle?.ecarts ?? []).map((e) => `- ${e.id} : ${e.texte} (à reporter dans ${maitre})`),
      ]
    : plan.ecarts.filter((e) => e.etat === 'ouvert').map((e) => `- ${e.id} : ${e.texte}${e.lots.length ? ` (bloque ${e.lots.join(', ')})` : ''}`);
  const suivant = lots.find((l) => !fait(l.etat) && l.etat !== 'abandonne');
  const joindre = maitre
    ? [maitre]
    : ['.nestor/PLAN.md', '.nestor/CONSTITUTION.md', ...(fs.existsSync(path.join(racine, '.nestor', 'ARCHITECTURE.md')) ? ['.nestor/ARCHITECTURE.md'] : [])];
  return [
    `# Relais — ${nom}`,
    '',
    regles ?? '## Règles de transmission\n\nÀ fournir (plan relais … --regles <document maître>).',
    '',
    '## État validé', '', ...etat, '', ...valides,
    '',
    '## Écarts ouverts', '', ...(ouverts.length ? ouverts : ['aucun']),
    '',
    '## Prochaine étape', '', suivant ? `${suivant.id} — ${suivant.titre} (phase ${suivant.phase})` : 'aucun lot à faire',
    '',
    '## Fichiers à joindre (eux seuls)', '', ...joindre.map((f) => `- ${f}`),
    '',
  ].join('\n');
}
