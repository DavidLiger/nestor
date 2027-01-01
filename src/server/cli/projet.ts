/**
 * Projets suivis et travail Git des lots (L1-05), en ligne de commande, en attendant la machine de lot (L1-06) :
 *   projet.js bac-a-sable [--dossier <d>] [--depot <propriétaire/nom>]
 *   projet.js ajouter <projet> --dossier <racine du dépôt> [--forge github]   projet suivi ajouté à config.yaml
 *   projet.js reconnaitre <projet>
 *   projet.js lot rattacher <projet> <lot> <origine>   origine d'une reprise (ou d'un correctif) dans plan.yaml et sa fiche,
 *                                                      sur la copie principale (à commiter ensuite)
 *   projet.js lot ouvrir|commit|pousser|mr|etat|annuler <projet> <lot>   (annuler : termine aussi la tâche du lot en attente)
 *   projet.js lot commande <projet> <lot> <installation|build|tests|tests-cibles|lancement> [fichiers…]
 *   projet.js lot essai-fichier <projet> <lot> <chemin>    rend un FICHIER (comme l'IA) : ligne ajoutée, ou fichier neuf
 *   projet.js lot lancer|voir|decider|suivre <projet> <lot> …  machine de lot (L1-06), voir cli/lots.ts
 * Aucun jeton ni identifiant n'est écrit : toute sortie passe par masquerSecrets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { dossierDonnees } from '../chemins.js';
import { ecrireCleConfig, lireConfig, type ProjetSuivi } from '../config.js';
import { annulerLotEtTache } from '../lots/decisions.js';
import { ecrireOrigineLot } from '../lots/travail.js';
import { Executeur } from '../moteur/commandes.js';
import { FileTaches } from '../moteur/file.js';
import { appliquerReponse } from '../patchs/application.js';
import { extraire } from '../patchs/extraction.js';
import { MARQUEUR } from '../patchs/format.js';
import { racineDepot } from '../patchs/git.js';
import { creerBacASable } from '../projets/bac-a-sable.js';
import { lotsDuPlan } from '../projets/plan-maitre.js';
import { controlerIgnores, ErreurFormatNestor, ID, TYPES_AVEC_ORIGINE, trouverLot, verifierNestor, type DossierNestor } from '../projets/formats.js';
import { creerForge } from '../projets/forge.js';
import {
  branchePrincipale,
  brancheLot,
  commiterLot,
  dossierDuLot,
  etatLot,
  lignesAttribution,
  messageCommit,
  ouvrirLot,
  pousserLot,
  type ContexteLot,
} from '../projets/git-lot.js';
import {
  chargerProfil,
  COMMANDES_PROFIL,
  declarationsProfil,
  finsDeLigneNeufs,
  manquantsDetection,
  motifsExclus,
  type CommandeProfil,
  type Profil,
} from '../projets/profils.js';
import { masquerSecrets } from '../projets/secrets.js';
import { OutilLots, lireDecisionEcart } from './lots.js';

let fichierJournal: string | undefined;
const log = (ligne: string) => {
  const propre = masquerSecrets(ligne);
  console.log(propre);
  if (fichierJournal) fs.appendFileSync(fichierJournal, propre + '\n', 'utf8');
};
const donnees = dossierDonnees();

function projetSuivi(id: string): ProjetSuivi {
  const p = lireConfig(donnees).projets.find((x) => x.id === id);
  if (!p) throw new Error(`Projet ${id} absent de config.yaml (clé projets)`);
  return p;
}

function nestorValide(dossier: string): DossierNestor {
  const r = verifierNestor(dossier);
  if (!r.ok) throw new ErreurFormatNestor(r.problemes);
  return r.nestor;
}

function profils(n: DossierNestor): Profil[] {
  return n.projet.profils.map((id) => chargerProfil(id));
}

function finsSurDisque(fichier: string): string {
  const t = fs.readFileSync(fichier, 'latin1');
  const crlf = t.split('\r\n').length - 1;
  const lf = t.split('\n').length - 1 - crlf;
  const nature = crlf && !lf ? 'CRLF' : lf && !crlf ? 'LF' : crlf || lf ? 'mélangées' : 'aucune';
  return `${nature} (${crlf} CRLF, ${lf} LF seuls)`;
}

async function reconnaitre(id: string): Promise<boolean> {
  const p = projetSuivi(id);
  const dossier = await racineDepot(p.dossier);
  log(`projet ${id} : ${dossier} (forge ${p.forge})`);
  let ok = true;
  const r = verifierNestor(dossier);
  if (!r.ok) {
    ok = false;
    for (const pb of r.problemes) log(`  PROBLEME ${pb}`);
    return false;
  }
  const n = r.nestor;
  const lots = lotsDuPlan(n.plan);
  log(`  .nestor/ valide : « ${n.projet.nom} », profils ${n.projet.profils.join(', ')}, ${n.modules.modules.length} module(s), plan : ${n.plan.phases.length} phase(s), ${lots.length} lot(s) dont ${lots.filter((l) => l.etat === 'valide' || l.etat === 'livre').length} validé(s), ${n.lots.length} fiche(s)`);
  log(`  IA : ${Object.entries(n.projet.ia).map(([t, a]) => `${t} → ${a.fournisseur}/${a.modele}`).join(', ')}`);
  const ignores = await controlerIgnores(dossier);
  for (const pb of ignores) log(`  PROBLEME ${pb}`);
  if (ignores.length) ok = false;
  else log('  Git : .nestor/cache ignoré, preuves versionnées sauf *.sortie.log');
  for (const profil of profils(n)) {
    const manquants = manquantsDetection(profil, dossier);
    if (manquants.length) {
      ok = false;
      log(`  PROBLEME profil ${profil.id} non reconnu, absents : ${manquants.join(', ')}`);
      continue;
    }
    log(`  profil ${profil.id} reconnu (${profil.detection.fichiers.join(', ')})`);
    if (profil.verrou) log(`  verrou des dépendances : ${profil.verrou.declencheurs.join(', ')} → ${profil.verrou.fichiers.join(', ')}`);
    const executeur = new Executeur(declarationsProfil(profil, dossier));
    const preuves = path.join(donnees, 'preuves', 'projets', id, 'reconnaissance');
    for (const pre of profil.prerequis) {
      const res = await executeur.executer(`prerequis-${pre.id}`, preuves);
      const version = res.finSortie.split('\n').at(-1) ?? '';
      log(`  prérequis ${pre.nom} : ${res.statut}${res.statut === 'ok' ? ` (${version})` : ` — ${res.texteIA}`}`);
      if (res.statut !== 'ok') ok = false;
    }
  }
  return ok;
}

/** Projet suivi ajouté à config.yaml (clé projets) ; déjà suivi : rien n'est changé. */
async function ajouter(id: string, dossier: string | undefined, forge: string): Promise<boolean> {
  if (!dossier) throw new Error('--dossier <racine du dépôt> attendu');
  if (forge !== 'github') throw new Error(`Forge inconnue : ${forge} (github seulement)`);
  const racine = await racineDepot(path.resolve(dossier));
  const config = lireConfig(donnees);
  const existant = config.projets.find((p) => p.id === id);
  if (existant) {
    log(`projet ${id} : déjà suivi (${existant.dossier}), config.yaml non modifiée`);
    return true;
  }
  ecrireCleConfig(donnees, 'projets', [...config.projets, { id, dossier: racine, forge }]);
  log(`projet ${id} ajouté à config.yaml (projets) : ${racine}, forge ${forge}`);
  return true;
}

/** Origine d'un lot de reprise (ou correctif) posée sur la copie principale du projet. */
function rattacher(c: ContexteLot, origine: string | undefined): boolean {
  if (!origine || !ID.test(origine)) throw new Error('usage : lot rattacher <projet> <lot> <origine>');
  const n = nestorValide(c.depot);
  const l = trouverLot(n.plan, c.lot);
  if (!l) throw new Error(`Lot ${c.lot} absent de .nestor/plan.yaml`);
  if (!(TYPES_AVEC_ORIGINE as readonly string[]).includes(l.type)) throw new Error(`Lot ${c.lot} de type ${l.type} : origine réservée aux types ${TYPES_AVEC_ORIGINE.join(', ')}`);
  if (!trouverLot(n.plan, origine) || origine === c.lot) throw new Error(`Origine ${origine} absente de .nestor/plan.yaml`);
  ecrireOrigineLot(c.depot, c.lot, origine);
  const fiche = nestorValide(c.depot).lots.find((f) => f.entete.id === c.lot);
  log(`${c.lot} : origine ${origine} écrite dans .nestor/plan.yaml${fiche ? ` et .nestor/lots/${c.lot}.md` : ''} (${c.depot})`);
  return true;
}

async function commandeLot(c: ContexteLot, nom: string, fichiers: string[]): Promise<boolean> {
  if (!(COMMANDES_PROFIL as readonly string[]).includes(nom)) throw new Error(`Commande inconnue : ${nom} (${COMMANDES_PROFIL.join(', ')})`);
  if (nom === 'tests-cibles' && !fichiers.length) throw new Error('tests-cibles : liste de fichiers attendue');
  const dossier = await dossierDuLot(c);
  const liste = profils(nestorValide(dossier));
  if (liste.length !== 1) throw new Error(`Un seul profil attendu pour l'instant (projet : ${liste.map((p) => p.id).join(', ')})`);
  const executeur = new Executeur(declarationsProfil(liste[0], dossier, { fichiersCibles: fichiers }));
  const r = await executeur.executer(nom as CommandeProfil, path.join(dossier, '.nestor', 'preuves', c.lot));
  log(`${c.lot} ${nom}${fichiers.length ? ` (${fichiers.join(' ')})` : ''} : ${r.statut}, code ${r.code}, ${(r.dureeMs / 1000).toFixed(1)} s, ${r.lignesSortie} lignes`);
  log(`  sortie complète : ${r.fichierSortie}`);
  for (const l of r.finSortie.split('\n').slice(-12)) log(`  | ${l}`);
  if (r.texteIA) log(r.texteIA);
  return r.statut === 'ok';
}

/** Rend une réponse FICHIER comme le ferait l'IA, et l'applique par appliquerReponse (profil : exclusions, fins de ligne). */
async function essaiFichier(c: ContexteLot, chemin: string): Promise<boolean> {
  const dossier = await dossierDuLot(c);
  const liste = profils(nestorValide(dossier));
  const exclus = motifsExclus(liste);
  const ext = await extraire({ dossier, fichiers: [chemin], motifsExclus: exclus });
  const f = ext.fichiers[0];
  let contenu: string;
  if (f.etat === 'a-creer') {
    contenu = /\.(cmd|bat)$/i.test(chemin)
      ? ['@echo off', `rem Lanceur du bac a sable (fichier neuf du lot ${c.lot}, rendu par Nestor)`, 'cd /d "%~dp0.."', 'node dist\\index.js %*', ''].join('\n')
      : `Fichier neuf du lot ${c.lot}, rendu par Nestor.\n`;
  } else if (f.etat === 'present' && f.fichierEntierPermis) {
    const commentaire = /\.(ts|js|mjs|cjs|tsx|jsx)$/i.test(chemin) ? '//' : '#';
    contenu = `${f.contenu}${f.finLigneFinale ? '' : '\n'}${commentaire} Ligne ajoutée par Nestor (lot ${c.lot}).\n`;
  } else throw new Error(`${chemin} : ${f.etat === 'exclu' ? `exclu (${f.raison})` : 'FICHIER non permis'}`);

  const m = (mot: string) => `${MARQUEUR}${mot}>>>`;
  const reponse = [m(`FICHIER ${chemin}`), ...contenu.replace(/\n$/, '').split('\n'), m('FIN')].join('\n') + '\n';
  const nom = `essai-fichier-${chemin.replace(/[^\w.-]+/g, '_')}`;
  const r = await appliquerReponse({
    dossier,
    plan: [chemin],
    reponse,
    dossierPreuves: path.join(dossier, '.nestor', 'preuves', c.lot),
    nom,
    motifsExclus: exclus,
    finsDeLigneNeufs: finsDeLigneNeufs(liste),
  });
  log(`${c.lot} FICHIER ${chemin} (${f.etat === 'a-creer' ? 'neuf' : 'existant'}) : ${r.statut}`);
  if (r.statut !== 'applique') {
    log(JSON.stringify(r, null, 2));
    return false;
  }
  log(`  patch : ${r.patch}`);
  log(`  fins de ligne sur le disque : ${finsSurDisque(path.join(dossier, ...chemin.split('/')))}`);
  return true;
}

interface OptionsMachine {
  demande?: string;
  'demande-fichier'?: string;
  origine?: string;
  commentaire?: string;
  checklist?: string[];
  ecart?: string[];
  nettoyer?: boolean;
  'par-tache'?: boolean;
}

/** Actions de la machine de lot (L1-06). */
async function actionMachine(action: string, c: ContexteLot, reste: string[], opt: OptionsMachine): Promise<boolean> {
  const trace = (ligne: string) => {
    if (fichierJournal) fs.appendFileSync(fichierJournal, masquerSecrets(ligne) + '\n', 'utf8');
  };
  const outil = new OutilLots({ donnees, projet: c.projet, lot: c.lot, depot: c.depot, log, trace });
  try {
    switch (action) {
      case 'lancer': {
        const demande = opt.demande ?? (opt['demande-fichier'] ? fs.readFileSync(opt['demande-fichier'], 'utf8') : undefined);
        if (!demande?.trim()) throw new Error('--demande <texte> ou --demande-fichier <fichier> attendu');
        log(`Demande de David :\n${demande.trim().replace(/^/gm, '  > ')}`);
        await outil.lancer(demande.trim(), opt.origine, creerForge(projetSuivi(c.projet).forge), opt.nettoyer, opt['par-tache']);
        return true;
      }
      case 'voir':
        outil.voir();
        return true;
      case 'decider': {
        if (opt.ecart?.length) {
          outil.trancher(opt.ecart.map(lireDecisionEcart));
          return true;
        }
        const choix = reste[0];
        if (choix !== 'oui' && choix !== 'non') throw new Error('usage : lot decider <projet> <lot> oui|non [--commentaire <t>] [--checklist n=ok|n=ko:<t> …]');
        outil.decider(choix === 'oui', opt.commentaire ?? '', opt.checklist ?? []);
        return true;
      }
      case 'suivre':
        return await outil.suivre();
      default:
        throw new Error(`Action de lot inconnue : ${action}`);
    }
  } finally {
    outil.fermer();
  }
}

async function actionLot(action: string, c: ContexteLot, suivi: ProjetSuivi, reste: string[], opt: OptionsMachine): Promise<boolean> {
  if (['lancer', 'voir', 'decider', 'suivre'].includes(action)) return actionMachine(action, c, reste, opt);
  if (action === 'rattacher') return rattacher(c, reste[0]);
  const forge = creerForge(suivi.forge);
  switch (action) {
    case 'ouvrir': {
      if (!trouverLot(nestorValide(c.depot).plan, c.lot)) throw new Error(`Lot ${c.lot} absent de .nestor/plan.yaml`);
      const o = await ouvrirLot(c);
      log(`${c.lot} : dossier de travail ${o.cree ? 'créé' : 'déjà ouvert'} ${o.chemin}, branche ${o.branche} depuis ${o.base}`);
      return true;
    }
    case 'commande':
      return commandeLot(c, reste[0] ?? '', reste.slice(1));
    case 'essai-fichier':
      if (!reste[0]) throw new Error('chemin attendu');
      return essaiFichier(c, reste[0]);
    case 'commit': {
      const dossier = await dossierDuLot(c);
      const lot = trouverLot(nestorValide(dossier).plan, c.lot);
      if (!lot) throw new Error(`Lot ${c.lot} absent de .nestor/plan.yaml`);
      const r = await commiterLot(dossier, (fichiers) => messageCommit(c.lot, lot.titre, fichiers));
      log(`${c.lot} : commit ${r.commit.slice(0, 7)}, ${r.fichiers.length} fichier(s) : ${r.fichiers.join(', ')}`);
      log(`  message :\n${r.message.replace(/^/gm, '  > ')}`);
      log(`  lignes d'attribution dans le commit : ${lignesAttribution(r.message).length} (contrôle après le commit)`);
      return true;
    }
    case 'pousser': {
      const sha = await pousserLot(c);
      log(`${c.lot} : ${brancheLot(c.lot)} poussée, origin = local = ${sha.slice(0, 7)}`);
      return true;
    }
    case 'mr': {
      const dossier = await dossierDuLot(c);
      const branche = brancheLot(c.lot);
      const existante = await forge.demandeDeBranche(dossier, branche);
      if (existante?.etat === 'ouverte') {
        log(`${c.lot} : demande déjà ouverte #${existante.numero} ${existante.url}`);
        return true;
      }
      const lot = trouverLot(nestorValide(dossier).plan, c.lot);
      if (!lot) throw new Error(`Lot ${c.lot} absent de .nestor/plan.yaml`);
      const base = await branchePrincipale(c.depot);
      const d = await forge.creerDemande({
        depot: dossier,
        branche,
        base,
        titre: `${c.lot} : ${lot.titre}`,
        corps: `Demande de fusion créée par Nestor.\n\nLot ${c.lot} (module ${lot.module}, type ${lot.type}), branche ${branche} vers ${base}.\n`,
      });
      log(`${c.lot} : demande #${d.numero} créée (${d.etat}) ${d.url}`);
      return true;
    }
    case 'etat': {
      const e = await etatLot(c, forge);
      log(`${c.lot} : dossier de travail ${e.dossier ?? 'absent'}`);
      log(`  branche locale ${brancheLot(c.lot)} : ${e.brancheLocale?.slice(0, 7) ?? 'absente'}`);
      log(`  branche distante origin/${brancheLot(c.lot)} : ${e.brancheDistante?.slice(0, 7) ?? 'absente'}`);
      log(`  demande de fusion : ${e.demande ? `#${e.demande.numero} ${e.demande.etat} ${e.demande.url}` : 'aucune'}`);
      return true;
    }
    case 'annuler': {
      // Tâche du lot en attente terminée (compteur « À faire pour moi » à jour par le flux), puis retour arrière Git.
      const file = new FileTaches(donnees);
      try {
        const r = await annulerLotEtTache({ file, contexte: c, forge });
        log(`${c.lot} : retour arrière fait`);
        if (r.tache) log(`  - tâche ${r.tache} du lot terminée (plus en attente)`);
        for (const e of r.etapes) log(`  - ${e}`);
      } finally {
        file.fermer();
      }
      return true;
    }
    default:
      throw new Error(`Action de lot inconnue : ${action}`);
  }
}

async function principal(): Promise<boolean> {
  const { values: opt, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dossier: { type: 'string' },
      depot: { type: 'string', default: 'DavidLiger/bac-a-sable' },
      demande: { type: 'string' },
      'demande-fichier': { type: 'string' },
      origine: { type: 'string' },
      commentaire: { type: 'string' },
      checklist: { type: 'string', multiple: true },
      ecart: { type: 'string', multiple: true },
      journal: { type: 'string' },
      nettoyer: { type: 'boolean', default: false },
      'par-tache': { type: 'boolean', default: false },
      forge: { type: 'string', default: 'github' },
    },
  });
  if (opt.journal) {
    fichierJournal = path.resolve(opt.journal);
    fs.mkdirSync(path.dirname(fichierJournal), { recursive: true });
  }
  const [commande, ...args] = positionals;
  switch (commande) {
    case 'bac-a-sable':
      await creerBacASable({
        donnees,
        dossier: opt.dossier ?? path.join(path.dirname(donnees), 'projets', 'bac-a-sable'),
        depotGithub: opt.depot!,
        log: (l) => log(`bac-a-sable : ${l}`),
      });
      return true;
    case 'ajouter':
      if (!args[0] || !/^[a-z0-9][a-z0-9-]*$/.test(args[0])) throw new Error('usage : ajouter <projet> --dossier <racine du dépôt>');
      return ajouter(args[0], opt.dossier, opt.forge!);
    case 'reconnaitre':
      if (!args[0]) throw new Error('projet attendu');
      return reconnaitre(args[0]);
    case 'lot': {
      const [action, idProjet, idLot, ...reste] = args;
      if (!action || !idProjet || !idLot) throw new Error('usage : lot <action> <projet> <lot>');
      const suivi = projetSuivi(idProjet);
      return actionLot(action, { depot: suivi.dossier, donnees, projet: idProjet, lot: idLot }, suivi, reste, opt);
    }
    default:
      throw new Error('usage : bac-a-sable | ajouter <projet> --dossier <d> | reconnaitre <projet> | lot <action> <projet> <lot> …');
  }
}

principal().then(
  (ok) => {
    if (!ok) process.exitCode = 1;
  },
  (e: Error) => {
    const ligne = masquerSecrets(`ERREUR ${e.name} : ${e.message}`);
    console.error(ligne);
    if (fichierJournal) fs.appendFileSync(fichierJournal, ligne + '\n', 'utf8');
    process.exitCode = 1;
  },
);
