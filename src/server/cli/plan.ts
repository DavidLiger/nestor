/**
 * Plan maître en ligne de commande (L1-07c1) :
 *   plan.js voir     <projet> [phase]          phases et lots (avec une phase : ses lots un par un)
 *   plan.js verifier <projet>                  contrôle du dossier .nestor/
 *   plan.js generer  <projet>                  PLAN.md régénéré depuis plan.yaml
 *   plan.js clore    <projet> <lot> [--commit <hash>]   lot mené en conversation : état « valide » et commit (HEAD par défaut)
 *   plan.js migrer   <projet>                  lots de modules.yaml (ancien format) déplacés dans plan.yaml
 *   plan.js superviser <projet> <lot>          supervision d'un lot mené en conversation, après « clore » (appel d'IA)
 *   plan.js ecarts   <projet>                  écarts ouverts du registre
 *   plan.js accepter <projet> <écart> [--motif t]   proposition appliquée à plan.yaml
 *   plan.js refuser  <projet> <écart> --motif t
 *   plan.js relais   <projet> [--regles <f>] [--sortie <f>]   prompt de reprise et fichiers à joindre
 * « --dossier <racine> » remplace <projet> (dépôt ou dossier de travail non suivi). Rien n'est commité.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import YAML from 'yaml';
import { dossierDonnees } from '../chemins.js';
import { lireConfig } from '../config.js';
import { Etat } from '../etat.js';
import { creerFournisseur } from '../ia/fabrique.js';
import { tacheDuLot } from '../lots/decisions.js';
import {
  appelerSupervision, controlesPlan, diffDuCommit, enregistrerEcarts, extraireEcartsOuverts, extraireRegles, lignesEcart, lireControle, lireReponseSupervision,
  noterControle, texteRelais, trancherEcart,
} from '../lots/supervision.js';
import { FileTaches } from '../moteur/file.js';
import { ecrireEnGardantFins, ecrireEtatLot, ecrirePlanLot, ecrirePlanMd } from '../lots/travail.js';
import { git, racineDepot } from '../patchs/git.js';
import { lirePlanMaitre, trouverLot, verifierNestor, type DossierNestor } from '../projets/formats.js';
import { genererPlanMd, lotsDuPlan, schemaPlanMaitre } from '../projets/plan-maitre.js';

const USAGE = 'usage : plan voir|verifier|generer|clore|migrer|superviser|ecarts|accepter|refuser|relais <projet | --dossier d> …';

function valide(racine: string): DossierNestor {
  const r = verifierNestor(racine);
  if (!r.ok) throw new Error(r.problemes.join('\n'));
  return r.nestor;
}

function voir(n: DossierNestor, idPhase: string | undefined): void {
  const fait = (e: string) => e === 'valide' || e === 'livre';
  const phases = n.plan.phases.filter((p) => !idPhase || p.id === idPhase);
  if (!phases.length) throw new Error(`Phase ${idPhase} absente du plan`);
  for (const p of phases) {
    const lots = p.lots.filter((l) => l.etat !== 'abandonne');
    console.log(`Phase ${p.id} — ${p.titre} : ${lots.filter((l) => fait(l.etat)).length} / ${lots.length}`);
    if (idPhase) for (const l of p.lots) console.log(`  ${l.id.padEnd(10)} ${l.etat.padEnd(10)} ${(l.commit ?? '—').padEnd(8)} ${l.titre}`);
  }
}

async function clore(racine: string, lot: string | undefined, commit: string | undefined): Promise<void> {
  if (!lot) throw new Error('usage : plan clore <projet> <lot> [--commit <hash>]');
  const l = trouverLot(valide(racine).plan, lot);
  if (!l) throw new Error(`Lot ${lot} absent de .nestor/plan.yaml`);
  if (l.etat === 'abandonne') throw new Error(`Lot ${lot} abandonné`);
  if (l.commit) throw new Error(`Lot ${lot} déjà clos (commit ${l.commit})`);
  const r = await git(racine, ['rev-parse', '--verify', '--quiet', `${commit ?? 'HEAD'}^{commit}`]);
  if (r.code !== 0) throw new Error(`Commit introuvable : ${commit ?? 'HEAD'}`);
  const court = r.sortie.toString('utf8').trim().slice(0, 7);
  ecrireEtatLot(racine, lot, 'valide');
  ecrirePlanLot(racine, lot, { commit: court });
  console.log(`${lot} : valide, commit ${court} écrit dans .nestor/plan.yaml (à commiter)`);
}

/** Ancien modules.yaml (lots dans les modules) → plan.yaml à une seule phase. */
function migrer(racine: string): void {
  const n = path.join(racine, '.nestor');
  const fichierPlan = path.join(n, 'plan.yaml');
  const fichierModules = path.join(n, 'modules.yaml');
  if (fs.existsSync(fichierPlan)) throw new Error('.nestor/plan.yaml existe déjà : rien n’est changé');
  const doc = YAML.parseDocument(fs.readFileSync(fichierModules, 'utf8').replace(/\r\n/g, '\n'));
  const brut = doc.toJS() as { modules: { id: string; lots?: Record<string, unknown>[] }[] };
  const lots = brut.modules.flatMap((m) => (m.lots ?? []).map(({ id, titre, type, origine, etat }) => ({ id, titre, module: m.id, type, ...(origine ? { origine } : {}), etat })));
  const plan = schemaPlanMaitre.parse({ phases: [{ id: '1', titre: 'Lots', lots }] });
  brut.modules.forEach((_, i) => doc.deleteIn(['modules', i, 'lots']));
  // Le fichier des modules donne ses fins de ligne aux deux fichiers neufs.
  const crlf = fs.readFileSync(fichierModules, 'utf8').includes('\r\n');
  const ecrire = (f: string, t: string) => fs.writeFileSync(f, crlf ? t.replace(/\n/g, '\r\n') : t, 'utf8');
  const texte = YAML.stringify({ phases: [{ id: '1', titre: 'Lots', lots }] }, { lineWidth: 0 });
  lirePlanMaitre(texte);
  ecrire(fichierPlan, texte);
  ecrireEnGardantFins(fichierModules, doc.toString({ lineWidth: 0 }));
  const projet = valide(racine).projet;
  ecrire(path.join(n, 'PLAN.md'), genererPlanMd(plan, projet.nom));
  console.log(`Migration faite : ${lotsDuPlan(plan).length} lot(s) dans .nestor/plan.yaml, PLAN.md écrit, modules.yaml sans lots (à commiter)`);
}

async function superviser(racine: string, projet: string, idLot: string | undefined): Promise<void> {
  if (!idLot) throw new Error('usage : plan superviser <projet> <lot>');
  const n = valide(racine);
  const lot = trouverLot(n.plan, idLot);
  if (!lot) throw new Error(`Lot ${idLot} absent de .nestor/plan.yaml`);
  if (!lot.commit) throw new Error(`Lot ${idLot} sans commit dans le plan (plan clore d'abord)`);
  const donnees = dossierDonnees();
  const controles = await controlesPlan(racine, idLot);
  if (lot.etat !== 'valide' && lot.etat !== 'livre') controles.ecarts.push(`Lot ${idLot} avec un commit mais à l'état « ${lot.etat} »`);
  const etat = new Etat(donnees);
  const file = new FileTaches(donnees);
  try {
    for (const l of lotsDuPlan(n.plan)) {
      if (l.mene === 'nestor' && l.etat === 'en-cours' && !tacheDuLot(file, projet, l.id)) controles.ecarts.push(`Lot ${l.id} « en cours » sans tâche de Nestor`);
    }
    const preuves = path.join(donnees, 'preuves', 'supervision', `${projet}-${idLot}`);
    fs.mkdirSync(preuves, { recursive: true });
    const reponse = await appelerSupervision(
      creerFournisseur(lireConfig(donnees), donnees, etat),
      racine,
      idLot,
      { rapport: `Lot mené en conversation, commit ${lot.commit}. Preuve attendue : ${lot.preuve ?? '(aucune)'} (non vérifiable par Nestor).`, diff: await diffDuCommit(racine, lot.commit) },
      `supervision ${projet}/${idLot}`,
      preuves,
    );
    fs.writeFileSync(path.join(preuves, 'reponse.txt'), reponse, 'utf8');
    const lu = lireReponseSupervision(reponse, n);
    if (!lu.ok) throw new Error(`Réponse de supervision illisible : ${lu.problemes.join(' ; ')} (preuves : ${preuves})`);
    const constats = [...controles.ecarts.map((texte) => ({ source: 'controle' as const, texte, lots: [] })), ...lu.constats];
    const ecarts = enregistrerEcarts(racine, idLot, constats, new Date().toISOString().slice(0, 10));
    noterControle(donnees, projet, { lot: idLot, le: Date.now(), ecarts: ecarts.map((e) => ({ id: e.id, texte: e.texte })), nonControle: controles.nonControle });
    console.log(`Supervision de ${idLot} : ${ecarts.length ? `${ecarts.length} écart(s)` : 'rien ne dérive'}`);
    for (const e of ecarts) for (const l of lignesEcart(e)) console.log(`  ${l}`);
    for (const x of controles.nonControle) console.log(`  Non contrôlé : ${x}`);
    if (ecarts.length) console.log(n.projet.plan_maitre ? `Rien d'écrit dans plan.yaml : à reporter dans ${n.projet.plan_maitre}` : 'Écrits dans .nestor/plan.yaml et PLAN.md (à commiter après tes décisions : plan accepter | refuser)');
  } finally {
    file.fermer();
    etat.fermer();
  }
}

function ecarts(racine: string): void {
  const n = valide(racine);
  if (n.projet.plan_maitre) return console.log(`Écarts tenus dans ${n.projet.plan_maitre} (plan relais donne le dernier contrôle)`);
  const ouverts = n.plan.ecarts.filter((e) => e.etat === 'ouvert');
  if (!ouverts.length) return console.log('Aucun écart ouvert');
  for (const e of ouverts) for (const l of lignesEcart(e)) console.log(l);
}

function trancher(racine: string, projet: string | undefined, id: string | undefined, accepte: boolean, motif: string): void {
  if (!id) throw new Error('usage : plan accepter|refuser <projet> <écart> [--motif <texte>]');
  const e = trancherEcart(racine, { id, accepte, motif });
  const donnees = dossierDonnees();
  const c = projet ? lireControle(donnees, projet) : null;
  if (projet && c) noterControle(donnees, projet, { ...c, ecarts: c.ecarts.filter((x) => x.id !== e.id) });
  console.log(`${e.id} ${accepte ? 'accepté' : 'refusé'}${accepte && e.proposition ? ' : plan.yaml mis à jour' : ''} (à commiter)`);
}

async function relais(racine: string, projet: string | undefined, regles: string | undefined, sortie: string | undefined): Promise<void> {
  const n = valide(racine);
  const document = regles ? fs.readFileSync(path.resolve(regles), 'utf8') : null;
  const section = document ? extraireRegles(document) : null;
  if (regles && !section) throw new Error(`Section « ## Règles de transmission » absente de ${regles}`);
  const texte = await texteRelais(racine, n.plan, n.projet.nom, n.projet.plan_maitre, projet ? lireControle(dossierDonnees(), projet) : null, section, document ? extraireEcartsOuverts(document) : null);
  if (!sortie) return console.log(texte);
  fs.writeFileSync(path.resolve(sortie), texte, 'utf8');
  console.log(`Relais écrit : ${path.resolve(sortie)}`);
}

async function principal(): Promise<void> {
  const { values, positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: { dossier: { type: 'string' }, commit: { type: 'string' }, motif: { type: 'string' }, regles: { type: 'string' }, sortie: { type: 'string' } } });
  const [action, ...reste] = positionals;
  if (!action || !['voir', 'verifier', 'generer', 'clore', 'migrer', 'superviser', 'ecarts', 'accepter', 'refuser', 'relais'].includes(action)) throw new Error(USAGE);
  let dossier = values.dossier ? path.resolve(values.dossier) : undefined;
  let projet: string | undefined;
  if (!dossier) {
    const idProjet = (projet = reste.shift());
    const p = lireConfig(dossierDonnees()).projets.find((x) => x.id === idProjet);
    if (!p) throw new Error(idProjet ? `Projet ${idProjet} absent de config.yaml (clé projets)` : USAGE);
    dossier = p.dossier;
  }
  const racine = await racineDepot(dossier);
  if (action === 'migrer') return migrer(racine);
  if (action === 'clore') return clore(racine, reste[0], values.commit);
  if (action === 'superviser') {
    if (!projet) throw new Error('plan superviser : projet suivi attendu (pas --dossier)');
    return superviser(racine, projet, reste[0]);
  }
  if (action === 'ecarts') return ecarts(racine);
  if (action === 'accepter' || action === 'refuser') return trancher(racine, projet, reste[0], action === 'accepter', values.motif ?? '');
  if (action === 'relais') return relais(racine, projet, values.regles, values.sortie);
  const n = valide(racine);
  if (action === 'voir') return voir(n, reste[0]);
  if (action === 'generer') ecrirePlanMd(racine);
  console.log(action === 'generer' ? `PLAN.md régénéré (${racine})` : `.nestor/ valide : ${lotsDuPlan(n.plan).length} lot(s), ${n.plan.phases.length} phase(s) (${racine})`);
}

principal().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
