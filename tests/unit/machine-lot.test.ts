import { ecrireEtatLot } from '../../src/server/lots/travail.js';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { schemaConfig } from '../../src/server/config.js';
import { Etat } from '../../src/server/etat.js';
import { avecJournal } from '../../src/server/ia/journal-appels.js';
import type { DemandeIA, FournisseurIA, ReponseIA } from '../../src/server/ia/types.js';
import { gestionnairesLot, lireDonneesLot, MACHINE_LOT, terminerAttenteLot, type LigneChecklist } from '../../src/server/lots/machine.js';
import { FileTaches, type Tache } from '../../src/server/moteur/file.js';
import { Moteur } from '../../src/server/moteur/moteur.js';
import { MARQUEUR } from '../../src/server/patchs/format.js';
import { lireFicheLot, lirePlanMaitre, trouverLot, RUBRIQUES_FICHE } from '../../src/server/projets/formats.js';
import { lirePlan, problemesCommandes } from '../../src/server/lots/plan.js';
import type { DemandeFusion, Forge, OptionsDemande } from '../../src/server/projets/forge.js';
import { lignesAttribution } from '../../src/server/projets/git-lot.js';
import { lignesPlan } from '../../src/server/cli/lots.js';
import { chargerProfil, schemaProfil, type Profil } from '../../src/server/projets/profils.js';

// Marqueurs construits : aucune ligne de ce fichier n'est elle-même un marqueur.
const M = (mot: string) => `${MARQUEUR}${mot}>>>`;
const FIN = M('FIN');
const fichier = (chemin: string, contenu: string) => [M(`FICHIER ${chemin}`), ...contenu.replace(/\n$/, '').split('\n'), FIN].join('\n') + '\n';

const temporaires: string[] = [];
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const g = (d: string, ...args: string[]) => execFileSync('git', args, { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Commandes du faux profil : build en échec si src/a.txt contient CASSE ; tests ciblés : les fichiers doivent exister. */
const node = (script: string) => ({ executable: process.execPath, args: ['-e', script], delaiSecondes: 60 });
const BUILD = "process.exitCode = require('fs').readFileSync('src/a.txt','utf8').includes('CASSE') ? (console.error('erreur de build : CASSE trouvé'), 2) : 0";
const CIBLES = "const m = process.argv.slice(1).filter(f => !require('fs').existsSync(f)); if (m.length) { console.error('absents : ' + m); process.exitCode = 1 }";
const parOS = (c: ReturnType<typeof node>) => ({ windows: c, linux: c, macos: c });
const PROFIL = schemaProfil.parse({
  id: 'essai',
  nom: 'Profil de test',
  detection: { fichiers: ['package.json'] },
  commandes: {
    installation: parOS(node("console.log('installé')")),
    build: parOS(node(BUILD)),
    tests: parOS(node("console.log('suite complète')")),
    'tests-cibles': { ...parOS(node(CIBLES)), windows: { ...node(CIBLES), args: ['-e', CIBLES, '{fichiers}'] }, linux: { ...node(CIBLES), args: ['-e', CIBLES, '{fichiers}'] }, macos: { ...node(CIBLES), args: ['-e', CIBLES, '{fichiers}'] } },
    lancement: parOS(node("console.log('lancé')")),
  },
});

/** Profil de test avec le vrai verrou du profil typescript (npm install --package-lock-only). */
const PROFIL_VERROU = schemaProfil.parse({ ...PROFIL, verrou: chargerProfil('typescript').verrou });

const FICHIERS_PROJET: Record<string, string> = {
  'package.json': '{ "name": "essai" }\n',
  'package-lock.json': JSON.stringify({ name: 'essai', lockfileVersion: 3, requires: true, packages: { '': { name: 'essai' } } }, null, 2) + '\n',
  'README.md': '# Essai\n',
  'src/a.txt': 'un\ndeux\n',
  '.gitignore': 'node_modules/\n.nestor/cache/\n.nestor/preuves/**/*.sortie.log\n',
  '.nestor/projet.yaml': [
    'nom: Projet de test',
    'capacites: { interface: aucune, donnees: aucune, plateformes: [windows], livraison: aucune, cibles: [node], taille: petite }',
    'profils: [essai]',
    'ia:',
    '  plan: { fournisseur: claude-cli, modele: opus }',
    '  code: { fournisseur: claude-cli, modele: sonnet }',
    '',
  ].join('\n'),
  '.nestor/modules.yaml': [
    'modules:',
    '  - id: M',
    '    titre: Module de test',
    '',
  ].join('\n'),
  '.nestor/plan.yaml': [
    'phases:',
    "  - id: '1'",
    '    titre: Essai',
    '    lots:',
    '      - { id: L-01, titre: Premier lot, module: M, type: nouveau, etat: a-venir }',
    '      - { id: L-02, titre: Reprise du premier, module: M, type: reprise, etat: a-venir }',
    '',
  ].join('\n'),
  '.nestor/CONSTITUTION.md': '# Constitution\n\n- Projet de test.\n',
};

const PLAN = `specification:
  objectif: Ajouter la ligne trois à a.txt.
  criteres: [src/a.txt contient trois]
fichiers: [src/a.txt]
tests: [tests/a.test.txt]
taches:
  - titre: Ligne trois et test
    fichiers: [src/a.txt, tests/a.test.txt]
checklist:
  - { preparation: Rien, manipulation: Ouvrir src/a.txt, attendu: La ligne trois est là }
  - { preparation: Rien, manipulation: Ouvrir tests/a.test.txt, attendu: Il contient ok }
`;
const FICHE = `objectif: |
  Ajouter la ligne trois.
fait: |
  - src/a.txt : ligne trois.
decisions: |
  Aucune.
limites: |
  Aucune connue.
verifier: |
  Ouvrir src/a.txt.
`;
const CODE_OK = fichier('src/a.txt', 'un\ndeux\ntrois\n') + fichier('tests/a.test.txt', 'ok\n');

/** Faux fournisseur : une réponse par appel, dans l'ordre ; les demandes sont gardées. */
class FauxFournisseur implements FournisseurIA {
  readonly nom = 'faux';
  readonly demandes: DemandeIA[] = [];
  constructor(private readonly reponses: string[] = []) {}
  pousser(...r: string[]) {
    this.reponses.push(...r);
  }
  /** Réponses à la supervision, à part : « rien ne dérive » par défaut. */
  readonly supervisions: string[] = [];
  async appeler(d: DemandeIA): Promise<ReponseIA> {
    this.demandes.push(d);
    const texte = d.motif?.endsWith(' supervision') ? (this.supervisions.shift() ?? 'ecarts: []') : this.reponses.shift();
    if (texte === undefined) throw new Error(`Faux fournisseur : aucune réponse prévue (appel ${this.demandes.length}, ${d.motif})`);
    return {
      texte, fournisseur: this.nom, modele: d.modele ?? 'sonnet', dureeMs: 1000,
      tokens: { entree: 100, cacheCreation: 10, cacheLecture: 1000, sortie: 50, totalEntree: 1110 },
    };
  }
  /** Dernier paquet envoyé : prompt système (partie fixe du lot) et consigne (partie variable). */
  derniere = () => `${this.demandes.at(-1)!.systeme ?? ''}\n${this.demandes.at(-1)!.consigne}`;
}

class FausseForge implements Forge {
  readonly nom = 'github';
  readonly demandes = new Map<string, DemandeFusion & { corps: string; titre: string }>();
  echecs = 0;
  async creerDemande(o: OptionsDemande): Promise<DemandeFusion> {
    if (this.echecs > 0) {
      this.echecs--;
      throw new Error('gh pr create : HTTP 502');
    }
    const d = { numero: this.demandes.size + 1, url: `https://exemple/pr/${this.demandes.size + 1}`, etat: 'ouverte' as const, corps: o.corps, titre: o.titre };
    this.demandes.set(o.branche, d);
    return d;
  }
  async demandeDeBranche(_depot: string, branche: string) {
    return this.demandes.get(branche) ?? null;
  }
  async fermerDemande() {}
}

function preparerEssai(reglages: Record<string, number> = {}, profil: Profil = PROFIL) {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-machine-'));
  temporaires.push(racine);
  const origine = path.join(racine, 'origine.git');
  const depot = path.join(racine, 'projet');
  const donnees = path.join(racine, 'donnees');
  fs.mkdirSync(depot);
  g(racine, 'init', '-q', '--bare', '-b', 'main', origine);
  g(depot, 'init', '-q', '-b', 'main');
  for (const [k, v] of Object.entries({ 'core.autocrlf': 'false', 'commit.gpgsign': 'false', 'user.name': 'Test', 'user.email': 'test@nestor' })) g(depot, 'config', k, v);
  for (const [chemin, contenu] of Object.entries(FICHIERS_PROJET)) {
    fs.mkdirSync(path.dirname(path.join(depot, chemin)), { recursive: true });
    fs.writeFileSync(path.join(depot, chemin), contenu);
  }
  g(depot, 'add', '-A');
  g(depot, 'commit', '-q', '-m', 'base');
  g(depot, 'remote', 'add', 'origin', origine);
  g(depot, 'push', '-q', '-u', 'origin', 'main');
  g(depot, 'remote', 'set-head', 'origin', 'main');

  const config = schemaConfig.parse({ projets: [{ id: 'essai', dossier: depot }], lots: reglages });
  const etat = new Etat(donnees);
  const ia = new FauxFournisseur();
  const forge = new FausseForge();
  const file = new FileTaches(donnees);
  const moteur = new Moteur({
    file,
    machines: [MACHINE_LOT],
    gestionnaires: gestionnairesLot({ donnees, ia: avecJournal(ia, etat, 'sonnet'), etat, config: () => config, forge: () => forge, profil: () => profil }),
    dossierPreuves: path.join(donnees, 'preuves'),
  });
  const worktree = path.join(donnees, 'worktrees', 'essai', 'L-01');
  /** Fait avancer la tâche jusqu'à une attente ou sa fin. */
  const avancer = async (id: number): Promise<Tache> => {
    for (let i = 0; i < 60; i++) {
      const t = file.lire(id)!;
      if (t.etat === 'attente' || t.etat === 'finie') return t;
      await moteur.pas();
    }
    throw new Error('la tâche ne s’arrête pas');
  };
  const lancer = (demande = 'Ajouter la ligne trois.', lot = 'L-01', extra: { parTache?: boolean } = {}) =>
    moteur.ajouter('lot', { projet: 'essai', lot, demande, ...extra });
  const etatModules = (dossier = worktree) => trouverLot(lirePlanMaitre(fs.readFileSync(path.join(dossier, '.nestor', 'plan.yaml'), 'utf8')), 'L-01')?.etat;
  const fermer = () => {
    file.fermer();
    etat.fermer();
  };
  return { racine, origine, depot, donnees, ia, forge, file, moteur, worktree, avancer, lancer, etatModules, etat, fermer };
}

const tout = (oui: boolean, commentaires: Record<number, string> = {}): LigneChecklist[] =>
  [1, 2].map((n) => ({ n, ok: oui || !commentaires[n], commentaire: commentaires[n] ?? '' }));

// Délai large : Git et les processus sont lents sous Windows.
describe('machine de lot (faux fournisseur)', { timeout: 120_000 }, () => {
  it('plan refusé puis validé, BESOIN, refus de Git, KO de checklist corrigé, fiche, commit sans attribution, push, MR', async () => {
    const e = preparerEssai();
    const id = e.lancer();
    e.ia.pousser(PLAN.replace('Ajouter la ligne trois', 'Première idée'));
    let t = await e.avancer(id);
    expect(t.etape).toBe('valider-plan');
    expect(e.etatModules()).toBe('en-cours');
    expect(e.ia.demandes[0].modele).toBe('opus');
    expect(e.ia.demandes[0].fournisseur).toBe('claude-cli');
    expect(e.ia.derniere()).toContain('Ajouter la ligne trois.'); // demande de David
    expect(e.ia.derniere()).toContain('src/a.txt ('); // carte du dépôt
    const md = lireFicheLot(fs.readFileSync(path.join(e.worktree, '.nestor', 'lots', 'L-01.md'), 'utf8'));
    expect(md.entete).toMatchObject({ etat: 'en-cours', fichiers: ['src/a.txt'], tests: ['tests/a.test.txt'] });
    expect(md.rubriques['Checklist fonctionnelle']).toContain('Résultat attendu : La ligne trois est là');

    // Plan refusé : nouveau plan, avec le commentaire de David.
    e.moteur.decider(id, false, 'Objectif mal dit');
    e.ia.pousser(PLAN);
    t = await e.avancer(id);
    expect(t.etape).toBe('valider-plan');
    expect(e.ia.derniere()).toContain('Objectif mal dit');
    expect(e.ia.derniere()).toContain('Première idée');
    expect(lireDonneesLot(t).versionsPlan).toBe(2);

    // Code : BESOIN, puis patch refusé par Git, puis réponse correcte.
    e.moteur.decider(id, true);
    const patchFaux = [M('PATCH'), '--- a/src/a.txt', '+++ b/src/a.txt', '@@ -1,2 +1,2 @@', ' zzz', '-deux', '+DEUX', FIN].join('\n') + '\n';
    e.ia.pousser('BESOIN: README.md\n', patchFaux, CODE_OK);
    t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    const consignesCode = e.ia.demandes.slice(2).map((d) => d.consigne);
    expect(consignesCode[0]).toContain('Fais tout le lot');
    expect(consignesCode[1]).toContain('### README.md : 1 ligne');
    expect(consignesCode[2]).toContain('Git a refusé le patch');
    expect(consignesCode[2]).toContain('patch does not apply');
    expect(fs.readFileSync(path.join(e.worktree, 'src', 'a.txt'), 'utf8')).toBe('un\ndeux\ntrois\n');
    expect(e.etatModules()).toBe('a-tester');
    const d1 = lireDonneesLot(t);
    expect(d1.portes.P1).toMatchObject({ commande: 'tests-cibles', statut: 'ok' });
    expect(d1.touches).toEqual(['src/a.txt', 'tests/a.test.txt']);

    // Checklist : ligne 1 KO → correction avec le commentaire, portes, nouveau passage.
    e.moteur.decider(id, false, '', tout(false, { 1: 'il manque la ligne quatre' }));
    e.ia.pousser(fichier('src/a.txt', 'un\ndeux\ntrois\nquatre\n'));
    t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    expect(e.ia.derniere()).toContain('il manque la ligne quatre');
    expect(e.ia.derniere()).toContain('3| trois'); // extraction du disque : patch déjà appliqué
    expect(fs.readFileSync(path.join(e.worktree, 'src', 'a.txt'), 'utf8')).toContain('quatre');

    // Checklist OK → fiche → validation → commit, push, MR.
    e.moteur.decider(id, true, '', tout(true));
    e.ia.pousser(FICHE);
    t = await e.avancer(id);
    expect(t.etape).toBe('valider-lot');
    expect(e.etatModules()).toBe('en-revue');
    const fiche = lireFicheLot(fs.readFileSync(path.join(e.worktree, '.nestor', 'lots', 'L-01.md'), 'utf8'));
    for (const r of RUBRIQUES_FICHE) expect(fiche.rubriques[r]?.trim(), r).toBeTruthy();
    expect(fiche.rubriques['Coût']).toMatch(/Appels d'IA : 7 \(opus : 2, sonnet : 5\)/);
    expect(fiche.rubriques['Coût']).toMatch(/Total : 8\s?120 tokens/u);
    // Coût par appel, par étape (L1-07e).
    expect(fiche.rubriques['Coût']).toMatch(/- plan : 2 appel\(s\), par appel 10 écrits en cache \(max 10\), 1\s?000 lus en cache, 50 de sortie/u);
    expect(fiche.rubriques['Coût']).toMatch(/- code : 4 appel\(s\), par appel 10 écrits en cache \(max 10\)/u);
    expect(fiche.rubriques['Décisions']).toBe('Aucune.');

    e.moteur.decider(id, true);
    t = await e.avancer(id);
    expect(t).toMatchObject({ etat: 'finie', issue: 'reussite', etape: 'fin-ok' });
    const local = g(e.worktree, 'rev-parse', 'HEAD');
    expect(g(e.depot, 'ls-remote', 'origin', 'refs/heads/nestor/L-01').split(/\s+/)[0]).toBe(local);
    // Deux commits : le code, puis le plan qui porte le hash du premier.
    const code = g(e.worktree, 'rev-parse', 'HEAD~1');
    expect(g(e.worktree, 'log', '-1', '--format=%s')).toBe(`L-01 : plan, commit ${code.slice(0, 7)}`);
    expect(g(e.worktree, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['.nestor/PLAN.md', '.nestor/plan.yaml']);
    const plan = lirePlanMaitre(fs.readFileSync(path.join(e.worktree, '.nestor', 'plan.yaml'), 'utf8'));
    expect(trouverLot(plan, 'L-01')).toMatchObject({ etat: 'valide', commit: code.slice(0, 7), taches: [{ titre: 'Ligne trois et test', fait: true }] });
    expect(fs.readFileSync(path.join(e.worktree, '.nestor', 'PLAN.md'), 'utf8')).toContain(`\`${code.slice(0, 7)}\``);
    expect(lireDonneesLot(t).livraison?.commit).toBe(code);
    const message = g(e.worktree, 'log', '-1', '--format=%B', 'HEAD~1');
    expect(message.split('\n')[0]).toBe('L-01 : Premier lot');
    expect(lignesAttribution(message)).toEqual([]);
    const commites = g(e.worktree, 'show', '--name-only', '--format=', 'HEAD~1').split('\n');
    expect(commites.filter((f) => !f.startsWith('.nestor/preuves/L-01/')).sort()).toEqual(['.nestor/PLAN.md', '.nestor/lots/L-01.md', '.nestor/plan.yaml', 'src/a.txt', 'tests/a.test.txt']);
    expect(commites.some((f) => f.endsWith('.sortie.log'))).toBe(false);
    expect(e.etatModules()).toBe('valide');
    expect(g(e.worktree, 'status', '--porcelain')).toBe('');
    const mr = e.forge.demandes.get('nestor/L-01')!;
    expect(mr).toMatchObject({ etat: 'ouverte', titre: 'L-01 : Premier lot' });
    expect(mr.corps).toContain('## Coût');
    expect(lireDonneesLot(t).livraison?.demande?.numero).toBe(1);
    // Paquet rangé du fixe vers le variable : même prompt système pour toutes les étapes du lot (plan, code, fiche).
    // La supervision a son propre prompt système (sans format de patch).
    const lot = e.ia.demandes.filter((d) => !d.motif?.endsWith(' supervision'));
    const systemes = new Set(lot.map((d) => d.systeme));
    expect(systemes.size).toBe(1);
    const systeme = [...systemes][0]!;
    for (const fixe of ['# Constitution', 'nom: Projet de test', 'Ajouter la ligne trois.', 'Format de réponse (strict)']) expect(systeme).toContain(fixe);
    for (const d of lot) expect(d.consigne).not.toContain('# Constitution');
    expect(lot.map((d) => d.consigne.split(' ')[1])).toEqual(['plan', 'plan', 'code', 'code', 'code', 'code', 'fiche']);
    expect(e.ia.demandes.filter((d) => d.motif?.endsWith(' supervision'))).toHaveLength(1);
    expect(e.etat.bilanAppelsIA(`lot essai/L-01 tâche ${id} `)).toMatchObject({ appels: 8, totalEntree: 8 * 1110, sortie: 8 * 50 });
    e.fermer();
  });

  it('supervision : écart relevé, tranché avant la validation, plan mis à jour dans le commit du lot', async () => {
    const e = preparerEssai();
    e.ia.supervisions.push('ecarts:\n  - texte: Le README n’est pas à jour\n    lots: [L-02]\n    proposition: { lot: L-02, champ: titre, apres: Reprise et README }\n');
    const id = e.lancer();
    e.ia.pousser(PLAN);
    await e.avancer(id);
    e.moteur.decider(id, true, '');
    e.ia.pousser(CODE_OK);
    await e.avancer(id);
    e.moteur.decider(id, true, '', tout(true));
    e.ia.pousser(FICHE);
    let t = await e.avancer(id);
    expect(t.etape).toBe('trancher');
    expect(e.ia.demandes.at(-1)!.consigne).toContain('Ajouter la ligne trois.');
    e.moteur.decider(id, true, '', [{ id: 'E-L-01-1', accepte: true, motif: '' }]);
    t = await e.avancer(id);
    expect(t.etape).toBe('valider-lot');
    expect(lireDonneesLot(t).supervision!.ecarts).toEqual([]);
    e.moteur.decider(id, true, '');
    t = await e.avancer(id);
    expect(t.issue).toBe('reussite');
    const plan = lirePlanMaitre(g(e.worktree, 'show', 'HEAD:.nestor/plan.yaml'));
    expect(trouverLot(plan, 'L-02')!.titre).toBe('Reprise et README');
    expect(plan.ecarts[0]).toMatchObject({ id: 'E-L-01-1', etat: 'accepte' });
    e.fermer();
  });

  it("porte en échec jusqu'au blocage (corrections limitées), puis reprise avec une consigne de David", async () => {
    const e = preparerEssai({ correctionsPortes: 2 });
    const id = e.lancer();
    e.ia.pousser(PLAN);
    await e.avancer(id);
    e.moteur.decider(id, true);
    const casse = fichier('src/a.txt', 'un\nCASSE\n') + fichier('tests/a.test.txt', 'ok\n');
    e.ia.pousser(casse, fichier('src/a.txt', 'un\nCASSE encore\n'), fichier('src/a.txt', 'toujours CASSE\n'));
    let t = await e.avancer(id);
    expect(t.etape).toBe('bloque');
    const d = lireDonneesLot(t);
    expect(d.blocage?.raison).toMatch(/Porte P0 \(build\) en échec après 2 correction/);
    expect(d.correctionsPortes).toBe(2);
    expect(e.ia.demandes.length).toBe(4); // plan + code + 2 corrections
    expect(e.ia.derniere()).toContain('erreur de build : CASSE trouvé');
    expect(e.etatModules()).toBe('bloque');
    expect(e.file.passages(id).filter((p) => p.etape === 'p0').map((p) => p.issue)).toEqual(['echec', 'echec', 'bloque']);

    // Reprise : la consigne de David part avec la correction ; compteurs remis à zéro.
    e.moteur.decider(id, true, 'Retire le mot CASSE');
    e.ia.pousser(fichier('src/a.txt', 'un\ndeux\ntrois\n'));
    t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    expect(e.ia.derniere()).toContain('Retire le mot CASSE');
    expect(e.ia.derniere()).toContain('erreur de build : CASSE trouvé');
    expect(e.etatModules()).toBe('a-tester');
    e.fermer();
  });

  it('fichier hors plan : attente de David, autorisé ; fichier changé hors du lot au commit : dérive, rien commité', async () => {
    const e = preparerEssai();
    const id = e.lancer();
    e.ia.pousser(PLAN);
    await e.avancer(id);
    e.moteur.decider(id, true);
    e.ia.pousser(CODE_OK + fichier('README.md', '# Essai\n\nAvec la ligne trois.\n'));
    let t = await e.avancer(id);
    expect(t.etape).toBe('hors-plan');
    expect(lireDonneesLot(t).horsPlan?.chemins).toEqual(['README.md']);
    expect(fs.readFileSync(path.join(e.worktree, 'src', 'a.txt'), 'utf8')).toBe('un\ndeux\n'); // rien d'appliqué
    e.moteur.decider(id, true, 'README à jour, accepté');
    t = await e.avancer(id); // même réponse appliquée, sans nouvel appel
    expect(t.etape).toBe('checklist');
    expect(e.ia.demandes.length).toBe(2);
    expect(lireDonneesLot(t).touches).toEqual(['README.md', 'src/a.txt', 'tests/a.test.txt']);

    e.moteur.decider(id, true, '', tout(true));
    e.ia.pousser(FICHE);
    await e.avancer(id);
    const base = g(e.worktree, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(e.worktree, 'autre.txt'), 'pas du lot\n'); // dérive
    e.moteur.decider(id, true);
    t = await e.avancer(id);
    expect(t.etape).toBe('bloque');
    expect(lireDonneesLot(t).blocage).toMatchObject({ reprise: 'livrer' });
    expect(lireDonneesLot(t).blocage?.raison).toMatch(/Dérive.*autre\.txt/);
    expect(g(e.worktree, 'rev-parse', 'HEAD')).toBe(base);
    expect(g(e.depot, 'ls-remote', 'origin', 'refs/heads/nestor/L-01')).toBe('');
    expect(e.forge.demandes.size).toBe(0);

    // David retire le fichier et reprend ; la forge échoue après le commit et le push : bloqué, fichiers commités intacts.
    fs.rmSync(path.join(e.worktree, 'autre.txt'));
    e.forge.echecs = 1;
    e.moteur.decider(id, true);
    t = await e.avancer(id);
    expect(t.etape).toBe('bloque');
    expect(lireDonneesLot(t).blocage?.raison).toMatch(/commit [0-9a-f]{7} fait.*HTTP 502/);
    expect(g(e.worktree, 'status', '--porcelain')).toBe('');
    expect(e.etatModules()).toBe('valide');
    const commit = g(e.worktree, 'rev-parse', 'HEAD');
    // Reprise : ni nouveau commit, ni changement d'état ; demande de fusion créée.
    e.moteur.decider(id, true);
    t = await e.avancer(id);
    expect(t).toMatchObject({ etat: 'finie', issue: 'reussite' });
    expect(g(e.worktree, 'rev-parse', 'HEAD')).toBe(commit);
    expect(e.forge.demandes.get('nestor/L-01')?.etat).toBe('ouverte');
    expect(g(e.worktree, 'show', '--name-only', '--format=', 'HEAD~1').split('\n')).toContain('README.md');
    expect(e.etatModules()).toBe('valide');
    e.fermer();
  });

  it('arrêt entre le commit du code et celui du plan : le commit du code est repris, pas refait', async () => {
    const e = preparerEssai();
    const id = e.lancer();
    e.ia.pousser(PLAN);
    await e.avancer(id);
    e.moteur.decider(id, true);
    e.ia.pousser(CODE_OK);
    await e.avancer(id);
    e.moteur.decider(id, true, '', tout(true));
    e.ia.pousser(FICHE);
    await e.avancer(id);
    // Nestor s'est arrêté après le commit du code : ce commit existe déjà sur la branche, état « valide » écrit.
    ecrireEtatLot(e.worktree, 'L-01', 'valide');
    g(e.worktree, 'add', '-A');
    g(e.worktree, 'commit', '-q', '-m', 'L-01 : Premier lot');
    const code = g(e.worktree, 'rev-parse', 'HEAD');
    e.moteur.decider(id, true);
    const t = await e.avancer(id);
    expect(t).toMatchObject({ etat: 'finie', issue: 'reussite' });
    expect(g(e.worktree, 'rev-parse', 'HEAD~1')).toBe(code);
    expect(lireDonneesLot(t).livraison?.commit).toBe(code);
    e.fermer();
  });

  it('étape code interrompue après git apply : fichiers remis en état puis relancée ; changement de David pendant la checklist : dérive, gardé à la reprise', async () => {
    const e = preparerEssai();
    const id = e.lancer();
    e.ia.pousser(PLAN);
    await e.avancer(id);
    e.moteur.decider(id, true);
    // Arrêt de Nestor pendant l'étape code, après une écriture partielle (simulée) dans un fichier du plan.
    e.file.ouvrirPassage(id, 'code', 'lot-code', 'en-cours');
    fs.writeFileSync(path.join(e.worktree, 'src', 'a.txt'), 'à moitié écrit\n');
    expect(e.file.reprendre().map((x) => x.id)).toEqual([id]);
    e.ia.pousser(CODE_OK);
    let t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    expect(e.ia.derniere()).toContain('2| deux'); // extraction faite après la remise en état
    expect(fs.readFileSync(path.join(e.worktree, 'src', 'a.txt'), 'utf8')).toBe('un\ndeux\ntrois\n');

    // David retouche un fichier du plan pendant la checklist, puis met une ligne KO : dérive.
    fs.writeFileSync(path.join(e.worktree, 'src', 'a.txt'), 'un\ndeux\ntrois\nretouche de David\n');
    e.moteur.decider(id, false, '', tout(false, { 2: 'test trop court' }));
    t = await e.avancer(id);
    expect(t.etape).toBe('bloque');
    expect(lireDonneesLot(t).blocage?.raison).toMatch(/Dérive.*src\/a\.txt/);
    // Reprise : le dossier est pris tel quel, la correction de la checklist part.
    e.moteur.decider(id, true);
    e.ia.pousser(fichier('tests/a.test.txt', 'ok, plus long\n'));
    t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    expect(e.ia.derniere()).toContain('test trop court');
    expect(e.ia.derniere()).toContain('4| retouche de David');
    expect(lireDonneesLot(t).decisions.join('\n')).toContain('Changements du dossier de travail gardés à la reprise : src/a.txt');
    e.fermer();
  });

  it('reprise sans origine : bloqué à la préparation, abandon', async () => {
    const e = preparerEssai();
    const id = e.lancer('Reprendre', 'L-02');
    const t = await e.avancer(id);
    expect(t.etape).toBe('bloque');
    expect(lireDonneesLot(t).blocage?.raison).toMatch(/reprise : origine obligatoire/);
    e.moteur.decider(id, false);
    expect((await e.avancer(id)).issue).toBe('echec');
    e.fermer();
  });

  it('dépendance ajoutée : signalée à la validation du plan, verrou mis à jour par Nestor (vrai npm) avant le build, commité', async () => {
    const e = preparerEssai({}, PROFIL_VERROU);
    const id = e.lancer('Ajouter la dépendance is-number.');
    const plan = (fichiers: string) => `specification:
  objectif: Ajouter la dépendance is-number.
  criteres: [package.json déclare is-number 7.0.0]
fichiers: [${fichiers}]
tests: []
dependances: ["is-number 7.0.0 : essai du verrou"]
taches:
  - { titre: Dépendance, fichiers: [${fichiers}] }
checklist:
  - { preparation: Rien, manipulation: Ouvrir package-lock.json, attendu: is-number 7.0.0 y figure }
`;
    // Dépendance annoncée sans fichier de dépendances : plan relancé.
    e.ia.pousser(plan('src/a.txt'), plan('package.json'));
    let t = await e.avancer(id);
    expect(t.etape).toBe('valider-plan');
    expect(e.ia.demandes[1].consigne).toContain('dependances annoncées sans fichier de dépendances dans fichiers (package.json)');
    const d0 = lireDonneesLot(t);
    const signal = lignesPlan(d0.plan!, d0.versionsPlan, PROFIL_VERROU).join('\n');
    expect(signal).toContain('ATTENTION dépendances : is-number 7.0.0 : essai du verrou');
    expect(signal).toContain('Fichier(s) de dépendances touché(s) : package.json ; verrou (package-lock.json) mis à jour par Nestor');
    expect(e.file.passages(id).find((p) => p.etape === 'plan' && p.issue === 'ok')?.sortie).toMatchObject({ dependances: { declencheurs: ['package.json'] } });

    e.moteur.decider(id, true);
    e.ia.pousser(fichier('package.json', '{ "name": "essai", "dependencies": { "is-number": "7.0.0" } }\n'));
    t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    const verrou = JSON.parse(fs.readFileSync(path.join(e.worktree, 'package-lock.json'), 'utf8'));
    expect(verrou.packages['node_modules/is-number']?.version).toBe('7.0.0');
    expect(lireDonneesLot(t).verrou?.fichiers).toEqual(['package-lock.json']);
    const p0 = e.file.passages(id).filter((p) => p.etape === 'p0');
    expect(p0.map((p) => p.issue)).toEqual(['ok']);
    expect(p0[0].sortie).toMatchObject({ commande: 'build', statut: 'ok', verrou: ['package-lock.json'] });
    const preuves = fs.readdirSync(path.join(e.worktree, '.nestor', 'preuves', 'L-01'));
    expect(preuves.some((f) => /-p0-verrou\.resultat\.json$/.test(f))).toBe(true);

    e.moteur.decider(id, true, '', [{ n: 1, ok: true, commentaire: '' }]);
    e.ia.pousser(FICHE);
    t = await e.avancer(id);
    expect(t.etape).toBe('valider-lot');
    const consigneFiche = e.ia.derniere();
    expect(consigneFiche).toContain('package-lock.json'); // dans la stat
    expect(consigneFiche).not.toContain('node_modules/is-number'); // pas dans le diff
    e.moteur.decider(id, true);
    t = await e.avancer(id);
    expect(t).toMatchObject({ etat: 'finie', issue: 'reussite' });
    const commites = g(e.worktree, 'show', '--name-only', '--format=', 'HEAD~1').split('\n').filter((f) => !f.startsWith('.nestor/'));
    expect(commites.sort()).toEqual(['package-lock.json', 'package.json']);
    expect(g(e.worktree, 'status', '--porcelain')).toBe('');
    e.fermer();
  });

  it('lot découpé (plus de tâches que le seuil) : une tâche par appel, plan illisible relancé', async () => {
    const e = preparerEssai({ tachesLotPetit: 1 });
    const id = e.lancer();
    const deux = PLAN.replace(
      '  - titre: Ligne trois et test\n    fichiers: [src/a.txt, tests/a.test.txt]',
      '  - titre: Ligne trois\n    fichiers: [src/a.txt]\n  - titre: Test\n    fichiers: [tests/a.test.txt]',
    );
    e.ia.pousser('Voici le plan :\n' + deux, deux);
    await e.avancer(id);
    expect(e.ia.demandes[1].consigne).toContain('Ta réponse précédente, refusée par Nestor');
    e.moteur.decider(id, true);
    e.ia.pousser(fichier('src/a.txt', 'un\ndeux\ntrois\n'), fichier('tests/a.test.txt', 'ok\n'));
    const t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    expect(e.ia.demandes[2].consigne).toContain('Fais la tâche 1 sur 2');
    expect(e.ia.demandes[3].consigne).toContain('Fais la tâche 2 sur 2');
    // Paquet limité (L1-07e) : la tâche 2 ne reçoit que ses fichiers ; src/a.txt (tâche 1) est signalé, lisible par BESOIN.
    expect(e.ia.demandes[3].consigne).not.toContain('3| trois');
    expect(e.ia.demandes[3].consigne).toContain("Fichiers permis non joints à l'extraction : src/a.txt");
    expect(e.ia.demandes[3].consigne).toContain('### tests/a.test.txt');
    // Plan sans checklist à l'étape code.
    expect(e.ia.demandes[2].consigne).toContain('Plan validé par David (sans la checklist)');
    expect(e.ia.demandes[2].consigne).not.toContain('La ligne trois est là');
    e.fermer();
  });

  const PLAN_DEUX = PLAN.replace(
    '  - titre: Ligne trois et test\n    fichiers: [src/a.txt, tests/a.test.txt]',
    '  - titre: Ligne trois\n    fichiers: [src/a.txt]\n  - titre: Test\n    fichiers: [tests/a.test.txt]',
  );

  it('L1-07e : --par-tache sur un petit lot, BESOIN valable pour sa tâche seulement', async () => {
    const e = preparerEssai();
    const id = e.lancer(undefined, undefined, { parTache: true });
    e.ia.pousser(PLAN_DEUX);
    await e.avancer(id);
    e.moteur.decider(id, true);
    e.ia.pousser('BESOIN: README.md\n', fichier('src/a.txt', 'un\ndeux\ntrois\n'), fichier('tests/a.test.txt', 'ok\n'));
    const t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    const code = e.ia.demandes.slice(1).map((d) => d.consigne);
    expect(code[0]).toContain('Fais la tâche 1 sur 2'); // sans --par-tache : tout le lot en un appel
    expect(code[1]).toContain('### README.md : 1 ligne');
    expect(code[2]).toContain('Fais la tâche 2 sur 2');
    expect(code[2]).not.toContain('### README.md');
    expect(code[2]).not.toContain('Fichiers ajoutés en lecture');
    expect(lireDonneesLot(t).decisions).toContain('Plan v1 validé (2 tâches, une par appel, demandé au lancement)');
    e.fermer();
  });

  it('L1-07e : correction après une porte en échec : seuls les fichiers touchés sont joints', async () => {
    const e = preparerEssai();
    const id = e.lancer();
    e.ia.pousser(PLAN.replace('fichiers: [src/a.txt]\n', 'fichiers: [src/a.txt, README.md]\n').replace('fichiers: [src/a.txt, tests/a.test.txt]', 'fichiers: [src/a.txt, README.md, tests/a.test.txt]'));
    await e.avancer(id);
    e.moteur.decider(id, true);
    e.ia.pousser(fichier('src/a.txt', 'un\nCASSE\n') + fichier('tests/a.test.txt', 'ok\n'), fichier('src/a.txt', 'un\ndeux\ntrois\n'));
    const t = await e.avancer(id);
    expect(t.etape).toBe('checklist');
    const correction = e.ia.demandes[2].consigne;
    expect(correction).toContain('erreur de build : CASSE trouvé');
    expect(correction).toContain('### src/a.txt');
    expect(correction).not.toContain('### README.md');
    expect(correction).toContain("Fichiers permis non joints à l'extraction : README.md");
    e.fermer();
  });

  it('L1-07e : checklist contrôlée contre les commandes réelles (scripts npm, scripts .cmd) : plan relancé', async () => {
    const e = preparerEssai();
    const id = e.lancer();
    const faux = PLAN.replace('manipulation: Ouvrir src/a.txt', 'manipulation: Lancer npm run absent puis scripts\\windows\\absent.cmd');
    e.ia.pousser(faux, PLAN);
    const t = await e.avancer(id);
    expect(t.etape).toBe('valider-plan');
    expect(e.ia.demandes[0].consigne).toContain('## Scripts npm du projet (package.json)');
    const relance = e.ia.demandes[1].consigne;
    expect(relance).toContain('checklist, ligne 1 (manipulation) : script npm « absent » absent de package.json (scripts : aucun)');
    expect(relance).toContain('checklist, ligne 1 (manipulation) : script « scripts\\windows\\absent.cmd » absent du dépôt et du plan');
    e.fermer();
  });

  it('L1-07e : problemesCommandes, cas acceptés et refusés', () => {
    const lu = lirePlan(PLAN);
    if (!lu.ok) throw new Error(lu.problemes.join(', '));
    const avec = (manipulation: string, fichiers = lu.plan.fichiers) => ({ ...lu.plan, fichiers, checklist: [{ preparation: 'Rien', manipulation, attendu: 'OK' }] });
    const reelles = { scripts: ['build', 'projet', 'test'], fichiers: ['scripts/windows/essai-projet.cmd', 'package.json'] };
    // L1-07a : script et fichier existants ; la sous-commande oubliée (« lot ») n'est pas détectée (limite connue).
    expect(problemesCommandes(avec('`scripts\\windows\\essai-projet.cmd L1-07a lancer bac-a-sable BAS-01`, puis `npm run projet -- lot voir nestor L1-07a` et npm test.'), reelles)).toEqual([]);
    expect(problemesCommandes(avec('essai-projet.cmd L1-07a lot annuler bac-a-sable BAS-01'), reelles)).toEqual([]); // nom seul
    expect(problemesCommandes(avec('D:\\dev\\nestor\\outils\\hors-depot.cmd'), reelles)).toEqual([]); // chemin absolu : non contrôlé
    expect(problemesCommandes(avec('npm run absent'), reelles)).toHaveLength(1);
    expect(problemesCommandes(avec('npm run absent'), { ...reelles, scripts: null })[0]).toContain("pas de package.json");
    expect(problemesCommandes(avec('npm run absent', [...lu.plan.fichiers, 'package.json']), reelles)).toEqual([]); // package.json changé par le lot
    expect(problemesCommandes(avec('scripts/windows/neuf.cmd'), reelles)).toHaveLength(1);
    expect(problemesCommandes(avec('scripts/windows/neuf.cmd'), { ...reelles, fichiers: [...reelles.fichiers, 'scripts/windows/neuf.cmd'] })).toEqual([]);
  });

  it('annulation : la tâche en attente du lot est terminée, une annulation sans attente ne change rien', async () => {
    const e = preparerEssai();
    const id = e.lancer();
    e.ia.pousser(PLAN);
    let t = await e.avancer(id);
    expect(t).toMatchObject({ etat: 'attente', etape: 'valider-plan' });
    expect(terminerAttenteLot(e.file, 'essai', 'L-99')).toBeUndefined();
    expect(e.file.lire(id)!.etat).toBe('attente');
    expect(terminerAttenteLot(e.file, 'essai', 'L-01')).toBe(id);
    t = e.file.lire(id)!;
    expect(t).toMatchObject({ etat: 'finie', issue: 'echec' });
    expect(e.file.liste().filter((x) => x.etat === 'attente')).toEqual([]);
    expect(e.file.passageOuvert(id)).toBeUndefined();
    expect(terminerAttenteLot(e.file, 'essai', 'L-01')).toBeUndefined();
    e.fermer();
  });
});
