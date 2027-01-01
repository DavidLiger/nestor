/**
 * Plan maître en ligne de commande (L1-07c1) :
 *   plan.js voir     <projet> [phase]          phases et lots (avec une phase : ses lots un par un)
 *   plan.js verifier <projet>                  contrôle du dossier .nestor/
 *   plan.js generer  <projet>                  PLAN.md régénéré depuis plan.yaml
 *   plan.js clore    <projet> <lot> [--commit <hash>]   lot mené en conversation : état « valide » et commit (HEAD par défaut)
 *   plan.js migrer   <projet>                  lots de modules.yaml (ancien format) déplacés dans plan.yaml
 * « --dossier <racine> » remplace <projet> (dépôt ou dossier de travail non suivi). Rien n'est commité.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import YAML from 'yaml';
import { dossierDonnees } from '../chemins.js';
import { lireConfig } from '../config.js';
import { ecrireEnGardantFins, ecrireEtatLot, ecrirePlanLot, ecrirePlanMd } from '../lots/travail.js';
import { git, racineDepot } from '../patchs/git.js';
import { lirePlanMaitre, trouverLot, verifierNestor, type DossierNestor } from '../projets/formats.js';
import { genererPlanMd, lotsDuPlan, schemaPlanMaitre } from '../projets/plan-maitre.js';

const USAGE = 'usage : plan voir|verifier|generer|clore|migrer <projet | --dossier d> …';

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

async function principal(): Promise<void> {
  const { values, positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: { dossier: { type: 'string' }, commit: { type: 'string' } } });
  const [action, ...reste] = positionals;
  if (!action || !['voir', 'verifier', 'generer', 'clore', 'migrer'].includes(action)) throw new Error(USAGE);
  let dossier = values.dossier ? path.resolve(values.dossier) : undefined;
  if (!dossier) {
    const idProjet = reste.shift();
    const p = lireConfig(dossierDonnees()).projets.find((x) => x.id === idProjet);
    if (!p) throw new Error(idProjet ? `Projet ${idProjet} absent de config.yaml (clé projets)` : USAGE);
    dossier = p.dossier;
  }
  const racine = await racineDepot(dossier);
  if (action === 'migrer') return migrer(racine);
  if (action === 'clore') return clore(racine, reste[0], values.commit);
  const n = valide(racine);
  if (action === 'voir') return voir(n, reste[0]);
  if (action === 'generer') ecrirePlanMd(racine);
  console.log(action === 'generer' ? `PLAN.md régénéré (${racine})` : `.nestor/ valide : ${lotsDuPlan(n.plan).length} lot(s), ${n.plan.phases.length} phase(s) (${racine})`);
}

principal().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
