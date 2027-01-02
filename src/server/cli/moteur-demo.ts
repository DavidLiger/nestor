/**
 * Moteur de démonstration (L1-04), sur la base de Nestor (<donnees>/etat/nestor.db) :
 *   node dist/server/cli/moteur-demo.js ajouter [n]                       n tâches de démonstration en file
 *   node dist/server/cli/moteur-demo.js gpu [memoire]                     une tâche « commande GPU » en file (L2-02)
 *   node dist/server/cli/moteur-demo.js etat                              tâches, passages, alertes ouvertes
 *   node dist/server/cli/moteur-demo.js decider <id> oui|non [commentaire]
 *   node dist/server/cli/moteur-demo.js preuve [--demarrer]              redémarrage réel de Nestor en pleine file
 * Cet outil ne fait jamais avancer la file : c'est le travailleur de Nestor (processus du serveur) qui le fait.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { dossierDonnees, racineDepot } from '../chemins.js';
import { lireConfig } from '../config.js';
import { Etat } from '../etat.js';
import { DUREE_COMMANDE_DEMO_S, MACHINE_DEMO, MACHINE_DEMO_GPU, MACHINE_DEMO_GPU_MEMOIRE } from '../moteur/demo.js';
import { creerMoteurNestor } from '../moteur/nestor.js';
import { INTERROMPUE, type Passage, type Tache } from '../moteur/file.js';

const { values: opt, positionals } = parseArgs({ allowPositionals: true, options: { demarrer: { type: 'boolean', default: false } } });
const [action, ...reste] = positionals;

const surWindows = process.platform === 'win32';
const donnees = dossierDonnees();
const config = lireConfig(donnees);
const moteur = creerMoteurNestor(donnees);
const file = moteur.file;
const fichierPid = path.join(donnees, 'etat', 'nestor.pid');

const heure = () => new Date().toISOString().slice(11, 23);
const log = (m: string) => console.log(`${heure()} ${m}`);
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tache = (id: number) => file.lire(id)!;

function decrire(t: Tache): string {
  const passages = file
    .passages(t.id)
    .map((p) => `${p.id}:${p.etape}=${p.issue ?? 'ouvert'}`)
    .join(' ');
  return `tâche ${t.id} [${t.etat}${t.issue ? ' ' + t.issue : ''}] étape ${t.etape} | passages ${passages || '-'}${t.erreur ? ' | ' + t.erreur : ''}`;
}

async function sante(): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${config.port}/api/sante`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

function lirePid(): number | null {
  try {
    const n = Number(fs.readFileSync(fichierPid, 'utf8').trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function vivant(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function attendre(cond: () => boolean | Promise<boolean>, delaiS: number, libelle: string): Promise<void> {
  const limite = Date.now() + delaiS * 1000;
  while (!(await cond())) {
    if (Date.now() > limite) throw new Error(`Délai dépassé (${delaiS} s) en attendant : ${libelle}`);
    await dormir(500);
  }
}

/** Arrêt brutal, comme arreter-nestor.cmd : taskkill /T /F (Nestor et sa commande en cours). */
function tuerNestor(pid: number): void {
  if (surWindows) {
    const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'latin1', windowsHide: true });
    log(`taskkill /PID ${pid} /T /F -> code ${r.status} ${(r.stdout + r.stderr).trim().replace(/\s+/g, ' ')}`);
  } else {
    process.kill(pid, 'SIGKILL');
    log(`kill -9 ${pid}`);
  }
}

/** Relance de Nestor : tâche planifiée « Nestor » (Windows), sinon lancement direct. */
async function lancerNestor(ancien: number | null): Promise<number> {
  const pret = async () => {
    const p = lirePid();
    return (await sante()) && p !== null && p !== ancien && vivant(p);
  };
  if (surWindows) {
    const r = spawnSync('schtasks', ['/Run', '/TN', 'Nestor'], { encoding: 'latin1', windowsHide: true });
    log(`schtasks /Run /TN Nestor -> code ${r.status} ${(r.stdout + r.stderr).trim().replace(/\s+/g, ' ')}`);
    try {
      await attendre(pret, 30, 'Nestor relancé par la tâche planifiée');
      return lirePid()!;
    } catch {
      log('Tâche planifiée sans effet : lancement direct de scripts\\windows\\nestor.cmd (conhost --headless)');
    }
    const lanceur = path.join(racineDepot, 'scripts', 'windows', 'nestor.cmd');
    spawn('conhost.exe', ['--headless', 'cmd.exe', '/c', lanceur], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    const sortie = fs.openSync(path.join(donnees, 'logs', 'lanceur.log'), 'a');
    spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(racineDepot, 'dist', 'server', 'index.js')], {
      detached: true,
      stdio: ['ignore', sortie, sortie],
    }).unref();
    log('Nestor lancé directement (hors Windows)');
  }
  await attendre(pret, 30, 'Nestor relancé');
  return lirePid()!;
}

let ok = true;
function controle(libelle: string, vrai: boolean, detail = ''): void {
  console.log(`${heure()} ${vrai ? 'OK' : 'KO'} ${libelle}${detail ? ' : ' + detail : ''}`);
  ok &&= vrai;
}

const termines = (ps: Passage[], etape: string) => ps.filter((p) => p.etape === etape && p.issue !== null && p.issue !== INTERROMPUE);

/** Aucune étape faite deux fois après sa fin : au plus un passage terminé (non interrompu) par étape. */
function sansDoublon(id: number): boolean {
  const compte = new Map<string, number>();
  for (const p of file.passages(id)) {
    if (p.issue !== null && p.issue !== INTERROMPUE) compte.set(p.etape, (compte.get(p.etape) ?? 0) + 1);
  }
  return [...compte.values()].every((n) => n === 1);
}

async function preuve(): Promise<void> {
  log(`Preuve de redémarrage du moteur (L1-04). Données : ${donnees}`);
  if (!(await sante())) {
    if (!opt.demarrer) throw new Error(`Nestor ne répond pas sur le port ${config.port} (relancer avec --demarrer)`);
    log('Nestor ne tourne pas : lancement');
    await lancerNestor(null);
  }
  const pid0 = lirePid();
  if (pid0 === null || !vivant(pid0)) throw new Error(`Fichier ${fichierPid} absent ou périmé : Nestor tourne-t-il sur la version L1-04 ?`);
  log(`Nestor en marche, pid ${pid0}`);

  // Restes d'un essai précédent : on les laisse finir puis on refuse leurs attentes.
  const anciens = file.liste(1000).filter((t) => t.machine === MACHINE_DEMO.nom && t.etat !== 'finie');
  if (anciens.length) {
    log(`${anciens.length} tâche(s) de démonstration d'un essai précédent : nettoyage`);
    await attendre(() => anciens.every((t) => ['attente', 'finie'].includes(tache(t.id).etat)), 120, 'fin des anciennes tâches');
    for (const t of anciens) if (tache(t.id).etat === 'attente') moteur.decider(t.id, false, 'nettoyage avant preuve');
    await attendre(() => anciens.every((t) => tache(t.id).etat === 'finie'), 30, 'anciennes tâches finies');
  }

  const [a, b, c] = [1, 2, 3].map((n) => moteur.ajouter(MACHINE_DEMO.nom, { preuve: new Date().toISOString(), n }));
  log(`Tâches ajoutées : A=${a}, B=${b}, C=${c} (étapes : ia 3 s, commande ${DUREE_COMMANDE_DEMO_S} s, décision, fin)`);

  await attendre(() => tache(a).etat === 'attente', 60, 'A en attente de décision');
  log(decrire(tache(a)));
  await attendre(() => tache(b).etat === 'en-cours' && tache(b).etape === 'commande', 60, 'B en cours sur « commande »');
  await dormir(4000); // en pleine commande
  const ouvertB = file.passageOuvert(b);
  const ouvertA = file.passageOuvert(a);
  log('Avant l\'arrêt :');
  for (const id of [a, b, c]) log('  ' + decrire(tache(id)));
  controle('B en cours sur « commande », passage ouvert enregistré avant l\'action', tache(b).etat === 'en-cours' && ouvertB?.etape === 'commande');
  const iaB = file.passages(b).find((p) => p.etape === 'ia');
  controle('l\'attente de A ne bloque pas la file (B a commencé après la mise en attente de A)', !!ouvertA && !!iaB && iaB.debut >= ouvertA.debut);
  controle('C encore en file', tache(c).etat === 'en-file');

  log(`Arrêt brutal de Nestor (pid ${pid0}) pendant la commande de B`);
  tuerNestor(pid0);
  await attendre(() => !vivant(pid0), 15, 'processus arrêté');
  controle('Nestor arrêté (processus absent, port fermé)', !vivant(pid0) && !(await sante()));
  controle('base après l\'arrêt : B toujours « en-cours » sur « commande »', tache(b).etat === 'en-cours' && tache(b).etape === 'commande');
  await dormir(3000); // fin de l'instance de la tâche planifiée (MultipleInstances IgnoreNew)

  log('Relance de Nestor');
  const pid1 = await lancerNestor(pid0);
  log(`Nestor relancé, pid ${pid1}`);

  await attendre(() => tache(b).etat === 'attente', 90, 'B relancée puis en attente');
  const psB = file.passages(b);
  const interrompu = psB.find((p) => p.id === ouvertB?.id);
  controle('passage interrompu de B fermé « interrompue »', interrompu?.issue === INTERROMPUE);
  controle('B : « commande » relancée depuis son début et finie une fois', termines(psB, 'commande').length === 1 && termines(psB, 'commande')[0].id > (ouvertB?.id ?? 0));
  controle('B : « ia » (finie avant l\'arrêt) non refaite', psB.filter((p) => p.etape === 'ia').length === 1);
  const relance = termines(psB, 'commande')[0];
  const preuveRelance = relance && path.join(donnees, 'preuves', `tache-${b}`, `${relance.id}-commande`, 'demo-travail.resultat.json');
  controle('preuve de la commande relancée (code 0)', !!preuveRelance && fs.existsSync(preuveRelance) && JSON.parse(fs.readFileSync(preuveRelance, 'utf8')).code === 0, preuveRelance);
  controle('A toujours en attente, même passage qu\'avant l\'arrêt', tache(a).etat === 'attente' && file.passageOuvert(a)?.id === ouvertA?.id);

  moteur.decider(a, true, 'preuve L1-04');
  moteur.decider(b, false, 'preuve L1-04 : refus');
  log('Décisions données : A oui, B non');
  await attendre(() => tache(c).etat === 'attente', 90, 'C en attente');
  moteur.decider(c, true, 'preuve L1-04');
  log('Décision donnée : C oui');
  await attendre(() => [a, b, c].every((id) => tache(id).etat === 'finie'), 30, 'tâches finies');

  log('Fin :');
  for (const id of [a, b, c]) log('  ' + decrire(tache(id)));
  controle('A finie en réussite (fin-ok)', tache(a).issue === 'reussite' && tache(a).etape === 'fin-ok');
  controle('B finie en échec après refus (fin-refus)', tache(b).issue === 'echec' && tache(b).etape === 'fin-refus');
  controle('C finie en réussite (fin-ok)', tache(c).issue === 'reussite' && tache(c).etape === 'fin-ok');
  controle('décision et commentaire gardés dans les sorties', JSON.stringify(tache(b).sorties.decision ?? {}).includes('refus'));
  controle('aucune étape faite deux fois après sa fin (A, B, C)', [a, b, c].every(sansDoublon));
  controle('Nestor toujours en marche', vivant(pid1) && (await sante()));
}

try {
  if (action === 'ajouter') {
    const n = Number(reste[0] ?? 1);
    for (let i = 0; i < n; i++) log(`Tâche ${moteur.ajouter(MACHINE_DEMO.nom, { n: i + 1 })} ajoutée`);
  } else if (action === 'gpu') {
    const machine = reste[0] === 'memoire' ? MACHINE_DEMO_GPU_MEMOIRE : MACHINE_DEMO_GPU;
    log(`Tâche ${moteur.ajouter(machine.nom, {})} ajoutée (${machine.nom})`);
  } else if (action === 'etat') {
    for (const t of file.liste(10).reverse()) log(decrire(t));
    const etat = new Etat(donnees);
    for (const al of etat.alertesOuvertes()) log(`À faire pour moi : [${al.type}] ${al.message}`);
    etat.fermer();
  } else if (action === 'decider') {
    const [id, choix, ...commentaire] = reste;
    if (!['oui', 'non'].includes(choix)) throw new Error('Usage : decider <id> oui|non [commentaire]');
    log(decrire(moteur.decider(Number(id), choix === 'oui', commentaire.join(' '))));
  } else if (action === 'preuve') {
    await preuve();
    console.log(`\nRESULTAT : ${ok ? 'OK' : 'KO'}`);
  } else {
    throw new Error('Usage : moteur-demo ajouter [n] | gpu [memoire] | etat | decider <id> oui|non [commentaire] | preuve [--demarrer]');
  }
} catch (err) {
  console.log(`ERREUR ${(err as Error).message}`);
  if (action === 'preuve') console.log('\nRESULTAT : KO');
  ok = false;
}
file.fermer();
process.exit(ok ? 0 : 1);
