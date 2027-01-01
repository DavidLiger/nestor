/**
 * Lots menés par la machine de lot (L1-06), en ligne de commande (l'interface viendra en L1-07) :
 *   lot lancer <projet> <lot> (--demande <texte> | --demande-fichier <f>) [--origine <lot>] [--nettoyer] [--par-tache]
 *     --nettoyer : restes d'un essai précédent (dossier de travail, branches, demande ouverte) retirés avant le lancement
 *     --par-tache : une tâche par appel, même pour un petit lot
 *   lot voir <projet> <lot>                      état de la tâche du lot, ce qui attend David, coût
 *   lot decider <projet> <lot> oui|non [--commentaire <t>] [--checklist 1=ok --checklist 2=ko:<commentaire> …]
 *   lot suivre <projet> <lot> [--journal <f>]    suit le lot et pose les questions de David, jusqu'à la fin
 * Ces outils n'exécutent jamais d'étape : c'est le travailleur de Nestor (serveur) qui fait avancer la file.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { lireConfig } from '../config.js';
import { Etat } from '../etat.js';
import { preparerDecision, tacheDuLot } from '../lots/decisions.js';
import { lignesEcart, type DecisionEcart } from '../lots/supervision.js';
import { raisonBlocageEcart } from '../projets/plan-maitre.js';
import { lireDonneesLot, MACHINE_LOT, NOM_MACHINE_LOT, prefixeMotif, schemaEntreeLot, texteEtapeCout, type DonneesLot, type LigneChecklist } from '../lots/machine.js';
import type { PlanLot } from '../lots/plan.js';
import { resumeSortie } from '../lots/vue.js';
import type { Tache } from '../moteur/file.js';
import type { EtapeAttente } from '../moteur/machine.js';
import { creerMoteurNestor } from '../moteur/nestor.js';
import { lireFicheLot, trouverLot, raisonNonLancable, verifierNestor, ErreurFormatNestor } from '../projets/formats.js';
import type { Forge } from '../projets/forge.js';
import { annulerLot, etatLot } from '../projets/git-lot.js';
import { chargerProfil, declencheursTouches, type Profil } from '../projets/profils.js';

export interface OptionsLots {
  donnees: string;
  projet: string;
  lot: string;
  depot: string;
  log: (ligne: string) => void;
  /** Journal seul (sans console) : questions et réponses de David, déjà affichées par la console. */
  trace?: (ligne: string) => void;
}

const heure = () => new Date().toLocaleTimeString('fr-FR');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nb = (x: number) => x.toLocaleString('fr-FR');

async function nestorRepond(donnees: string): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${lireConfig(donnees).port}/api/sante`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Dépendances ajoutées ou changées : signalées à la validation du plan (déclencheurs du verrou du profil). */
export function lignesDependances(p: PlanLot, profil?: Profil): string[] {
  const touches = profil ? declencheursTouches(profil, [...p.fichiers, ...p.tests]) : [];
  if (!touches.length && !p.dependances.length) return [];
  return [
    `  ATTENTION dépendances : ${p.dependances.length ? p.dependances.join(' ; ') : 'aucune annoncée par le plan'}`,
    ...(touches.length
      ? [`    Fichier(s) de dépendances touché(s) : ${touches.join(', ')} ; verrou (${profil!.verrou!.fichiers.join(', ')}) mis à jour par Nestor avant le build, commité avec le lot`]
      : []),
  ];
}

export function lignesPlan(p: PlanLot, version: number, profil?: Profil): string[] {
  return [
    `Plan v${version}`,
    `  Objectif : ${p.specification.objectif}`,
    "  Critères d'acceptation :",
    ...p.specification.criteres.map((c) => `    - ${c}`),
    `  Fichiers : ${p.fichiers.join(', ')}`,
    `  Tests : ${p.tests.length ? p.tests.join(', ') : 'aucun (P1 : suite complète)'}`,
    ...lignesDependances(p, profil),
    '  Tâches :',
    ...p.taches.map((t, i) => `    ${i + 1}. ${t.titre} (${t.fichiers.join(', ')})`),
    '  Checklist fonctionnelle :',
    ...lignesChecklist(p).map((l) => `  ${l}`),
  ];
}

const lignesChecklist = (p: PlanLot) =>
  p.checklist.flatMap((c, i) => [`  ${i + 1}. Préparation : ${c.preparation}`, `     Manipulation : ${c.manipulation}`, `     Résultat attendu : ${c.attendu}`]);

export class OutilLots {
  private readonly moteur;
  private readonly etat: Etat;

  constructor(private readonly o: OptionsLots) {
    this.moteur = creerMoteurNestor(o.donnees);
    this.etat = new Etat(o.donnees);
  }

  fermer(): void {
    this.moteur.file.fermer();
    this.etat.fermer();
  }

  tache(): Tache | undefined {
    return tacheDuLot(this.moteur.file, this.o.projet, this.o.lot);
  }

  private exiger(): Tache {
    const t = this.tache();
    if (!t) throw new Error(`Aucune tâche de lot pour ${this.o.projet}/${this.o.lot} (lot lancer d'abord)`);
    return t;
  }

  async lancer(demande: string, origine?: string, forge: Forge | null = null, nettoyer = false, parTache = false): Promise<number> {
    const { o } = this;
    const r = verifierNestor(o.depot);
    if (!r.ok) throw new ErreurFormatNestor(r.problemes);
    const l = trouverLot(r.nestor.plan, o.lot);
    const refus = raisonNonLancable(o.lot, l);
    if (refus || !l) throw new Error(refus);
    const ecart = raisonBlocageEcart(r.nestor.plan, o.lot);
    if (ecart) throw new Error(ecart);
    if (l.etat === 'valide' || l.etat === 'livre') throw new Error(`Lot ${o.lot} déjà ${l.etat}`);
    const ficheOrigine = r.nestor.lots.find((f) => f.entete.id === o.lot)?.entete.origine ?? l.origine;
    if (l.type === 'reprise' && !origine && !ficheOrigine) throw new Error(`Lot ${o.lot} de type reprise : --origine <lot> obligatoire`);
    if (origine && !trouverLot(r.nestor.plan, origine)) throw new Error(`Origine ${origine} absente de .nestor/plan.yaml`);
    const existante = this.tache();
    if (existante && existante.etat !== 'finie') throw new Error(`Lot ${o.lot} déjà mené par la tâche ${existante.id} (${existante.etat}, étape ${existante.etape})`);
    // Restes d'un essai précédent : un nouveau lot part d'un dossier de travail neuf.
    const contexte = { depot: o.depot, donnees: o.donnees, projet: o.projet, lot: o.lot };
    const e = await etatLot(contexte, forge);
    const restes = [
      e.dossier && `dossier de travail ${e.dossier}`,
      e.brancheLocale && `branche locale nestor/${o.lot}`,
      e.brancheDistante && `branche distante nestor/${o.lot}`,
      e.demande?.etat === 'ouverte' && `demande de fusion #${e.demande.numero} ouverte`,
    ].filter(Boolean);
    if (restes.length) {
      if (!nettoyer) throw new Error(`Restes d'un essai précédent du lot ${o.lot} : ${restes.join(', ')} (relancer avec --nettoyer, ou lot annuler)`);
      for (const etape of await annulerLot(contexte, forge)) o.log(`${heure()} Nettoyage : ${etape}`);
    }
    const entree = schemaEntreeLot.parse({ projet: o.projet, lot: o.lot, demande, ...(origine ? { origine } : {}), ...(parTache ? { parTache } : {}) });
    const id = this.moteur.ajouter(NOM_MACHINE_LOT, entree);
    o.log(`${heure()} Lot ${o.projet}/${o.lot} lancé : tâche ${id} (« ${l.titre} », type ${l.type})`);
    if (!(await nestorRepond(o.donnees))) o.log(`${heure()} ALERTE Nestor ne répond pas : la tâche attendra son démarrage`);
    return id;
  }

  /** Ce qui attend David (ou l'état final), en lignes. */
  lignesEtat(t: Tache): string[] {
    const d = lireDonneesLot(t);
    const lignes = [`Tâche ${t.id} : ${t.etat}${t.issue ? ` (${t.issue})` : ''}, étape « ${t.etape} », lot ${d.etat ?? '(état non écrit)'}${d.worktree ? `, dossier ${d.worktree}` : ''}`];
    if (t.etat === 'attente') {
      lignes.push(`Question : ${(MACHINE_LOT.etapes[t.etape] as EtapeAttente).question}`);
      lignes.push(...this.detailsAttente(t.etape, d));
    }
    if (t.etat === 'finie') {
      if (d.livraison?.demande) lignes.push(`Commit ${d.livraison.commit?.slice(0, 7)}, demande de fusion #${d.livraison.demande.numero} (${d.livraison.demande.etat}) : ${d.livraison.demande.url}`);
      if (t.erreur) lignes.push(`Erreur : ${t.erreur}`);
    }
    const b = this.etat.bilanAppelsIA(prefixeMotif(d.entree.projet, d.entree.lot, t.id));
    lignes.push(
      `Coût jusqu'ici : ${b.appels} appel(s) d'IA (${b.parModele.map((m) => `${m.modele} ${m.appels}`).join(', ') || '-'}), ` +
        `${nb(b.totalEntree)} tokens d'entrée (dont ${nb(b.cacheLecture)} lus en cache), ${nb(b.sortie)} de sortie, total ${nb(b.totalEntree + b.sortie)}, ` +
        `${Math.round(b.dureeMs / 1000)} s d'IA`,
      ...b.parEtape.map((e) => `  ${texteEtapeCout(e)}`),
    );
    return lignes;
  }

  private detailsAttente(etape: string, d: DonneesLot): string[] {
    switch (etape) {
      case 'valider-plan': {
        let profil: Profil | undefined;
        try {
          profil = d.profil ? chargerProfil(d.profil) : undefined;
        } catch {
          profil = undefined; // profil illisible : signal des dépendances par le plan seul
        }
        return d.plan ? lignesPlan(d.plan, d.versionsPlan, profil) : ['(plan absent)'];
      }
      case 'hors-plan':
        return [`Fichiers hors du plan touchés par la réponse : ${d.horsPlan?.chemins.join(', ')}`, 'oui : autorisés (la même réponse est appliquée) ; non : refusés (nouvel appel, avec le commentaire)'];
      case 'checklist':
        return [`Manipulations dans le dossier du lot : ${d.worktree}`, ...(d.plan ? lignesChecklist(d.plan) : [])];
      case 'valider-lot': {
        const f = d.worktree && path.join(d.worktree, '.nestor', 'lots', `${d.entree.lot}.md`);
        if (!f || !fs.existsSync(f)) return ['(fiche absente)'];
        const r = lireFicheLot(fs.readFileSync(f, 'utf8')).rubriques;
        const bloc = (titre: string, texte = '') => [`  ${titre} :`, ...texte.split('\n').map((l) => `    ${l}`)];
        const s = d.supervision;
        const supervision = s
          ? [
              `  Supervision : ${s.ecarts.length ? `${s.ecarts.length} écart(s) ouvert(s)${s.maitre ? `, à reporter dans ${s.maitre}` : ''}` : 'rien ne dérive'}`,
              ...s.ecarts.flatMap((e) => lignesEcart(e).map((x) => `    ${x}`)),
              ...s.nonControle.map((x) => `    Non contrôlé : ${x}`),
            ]
          : [];
        return [...supervision, `Fiche : ${f}`, ...bloc('Objectif', r['Objectif']), ...bloc('Ce qui a été fait', r['Ce qui a été fait']), ...bloc('Limites connues', r['Limites connues']), ...bloc('Coût', r['Coût'])];
      }
      case 'trancher':
        return [
          ...(d.supervision?.ecarts ?? []).flatMap((e) => lignesEcart(e).map((x) => `  ${x}`)),
          ...(d.supervision?.nonControle ?? []).map((x) => `  Non contrôlé : ${x}`),
        ];
      case 'bloque':
        return [`Raison : ${d.blocage?.raison}`, `Reprise prévue : étape « ${d.blocage?.reprise} » (oui : reprendre, avec une consigne éventuelle ; non : abandonner)`];
      default:
        return [];
    }
  }

  voir(): void {
    const t = this.exiger();
    for (const p of this.moteur.file.passages(t.id)) {
      const issue = p.issue ?? (p.type === 'attente' ? 'en attente de David' : 'en cours');
      this.o.log(`  #${p.id} ${p.etape} → ${issue}${resumeSortie(p) ? ` : ${resumeSortie(p)}` : ''}`);
    }
    for (const l of this.lignesEtat(t)) this.o.log(l);
  }

  /** Décision de David ; checklist : lignes « n=ok » ou « n=ko:commentaire » (oui seul : tout OK). */
  decider(oui: boolean, commentaire: string, checklist: string[] = []): void {
    const t = this.exiger();
    const lignes = lireChecklist(checklist);
    // Messages propres à la ligne de commande ; les autres contrôles sont ceux de l'interface (preparerDecision).
    if (t.etat === 'attente' && lignes.length && t.etape !== 'checklist') throw new Error('--checklist seulement pour la checklist');
    if (t.etat === 'attente' && !oui && !commentaire.trim() && (t.etape === 'valider-plan' || t.etape === 'valider-lot'))
      throw new Error('non : commentaire obligatoire (--commentaire)');
    const details = preparerDecision(t, oui, commentaire, lignes);
    this.moteur.decider(t.id, oui, commentaire, details);
    this.o.log(`${heure()} Décision donnée : ${t.etape} → ${oui ? 'oui' : 'non'}${commentaire ? ` (${commentaire})` : ''}${details ? ` ; checklist ${details.map((l) => `${l.n}=${l.ok ? 'OK' : `KO:${l.commentaire}`}`).join(' ')}` : ''}`);
  }

  /** Écarts tranchés un par un ; ceux qui ne sont pas cités restent ouverts. */
  trancher(decisions: DecisionEcart[]): void {
    const t = this.exiger();
    if (t.etat !== 'attente' || t.etape !== 'trancher') throw new Error(`Tâche ${t.id} : aucun écart à trancher (étape ${t.etape})`);
    const connus = new Set((lireDonneesLot(t).supervision?.ecarts ?? []).map((e) => e.id));
    for (const x of decisions) {
      if (!connus.has(x.id)) throw new Error(`Écart ${x.id} inconnu pour ce lot`);
      if (!x.accepte && !x.motif) throw new Error(`Écart ${x.id} : motif obligatoire pour refuser`);
    }
    this.moteur.decider(t.id, decisions.length > 0, '', decisions);
    this.o.log(`${heure()} Écarts : ${decisions.map((x) => `${x.id} ${x.accepte ? 'accepté' : 'refusé'}`).join(', ') || 'tous laissés ouverts'}`);
  }

  /** Suit la tâche du lot jusqu'à sa fin, en posant les questions de David à chaque attente. */
  async suivre(entree: NodeJS.ReadableStream = process.stdin): Promise<boolean> {
    const rl = readline.createInterface({ input: entree, output: process.stdout });
    const demander = async (q: string): Promise<string> => {
      const r = (await rl.question(q)).trim();
      this.o.trace?.(`${q}${r}`);
      return r;
    };
    const ouiNon = async (q: string): Promise<boolean | 'quitter'> => {
      for (;;) {
        const r = (await demander(`${q} (o = oui, n = non, q = quitter le suivi) : `)).toLowerCase();
        if (r === 'o' || r === 'oui') return true;
        if (r === 'n' || r === 'non') return false;
        if (r === 'q') return 'quitter';
      }
    };
    const vus = new Set<number>();
    let attenteAffichee = -1;
    try {
      for (;;) {
        const t = this.exiger();
        for (const p of this.moteur.file.passages(t.id)) {
          if (p.fin === null || vus.has(p.id) || p.type === 'attente') continue;
          vus.add(p.id);
          this.o.log(`${heure()} #${p.id} ${p.etape} → ${p.issue}${resumeSortie(p) ? ` : ${resumeSortie(p)}` : ''}`);
        }
        if (t.etat === 'finie') {
          for (const l of this.lignesEtat(t)) this.o.log(l);
          return t.issue === 'reussite';
        }
        if (t.etat !== 'attente') {
          if (attenteAffichee !== -2) this.o.log(`${heure()} Nestor travaille (étape « ${t.etape} »)…`);
          attenteAffichee = -2;
          await dormir(2000);
          continue;
        }
        const ouvert = this.moteur.file.passageOuvert(t.id);
        if (ouvert && ouvert.id !== attenteAffichee) {
          this.o.log('');
          for (const l of this.lignesEtat(t)) this.o.log(l);
          attenteAffichee = ouvert.id;
        }
        const r = await this.questionner(t, demander, ouiNon);
        if (r === 'quitter') {
          this.o.log(`${heure()} Suivi quitté : la tâche ${t.id} attend toujours (lot suivre pour reprendre)`);
          return false;
        }
      }
    } finally {
      rl.close();
    }
  }

  private async questionner(
    t: Tache,
    demander: (q: string) => Promise<string>,
    ouiNon: (q: string) => Promise<boolean | 'quitter'>,
  ): Promise<'fait' | 'quitter'> {
    const d = lireDonneesLot(t);
    const obligatoire = async (q: string) => {
      for (;;) {
        const r = await demander(q);
        if (r) return r;
      }
    };
    switch (t.etape) {
      case 'checklist': {
        const lignes: LigneChecklist[] = [];
        for (const [i, c] of d.plan!.checklist.entries()) {
          this.o.log(`Ligne ${i + 1} : ${c.manipulation} → attendu : ${c.attendu}`);
          let r: string;
          do r = (await demander(`Ligne ${i + 1} OK ou KO ? (o = OK, k = KO, q = quitter le suivi) : `)).toLowerCase();
          while (!['o', 'ok', 'k', 'ko', 'q'].includes(r));
          if (r === 'q') return 'quitter';
          const ok = r === 'o' || r === 'ok';
          lignes.push({ n: i + 1, ok, commentaire: ok ? '' : await obligatoire(`Commentaire du KO de la ligne ${i + 1} : `) });
        }
        this.decider(lignes.every((l) => l.ok), '', lignes.map((l) => `${l.n}=${l.ok ? 'ok' : `ko:${l.commentaire}`}`));
        return 'fait';
      }
      case 'bloque': {
        const oui = await ouiNon('Reprendre le lot ?');
        if (oui === 'quitter') return 'quitter';
        if (oui) this.decider(true, await demander('Consigne pour la reprise (Entrée : aucune) : '));
        else {
          const sur = await ouiNon('Abandonner le lot (la tâche finit en échec) ?');
          if (sur === 'quitter') return 'quitter';
          if (sur) this.decider(false, await demander('Motif (Entrée : aucun) : '));
        }
        return 'fait';
      }
      case 'trancher': {
        const decisions: DecisionEcart[] = [];
        for (const e of d.supervision?.ecarts ?? []) {
          let r: string;
          do r = (await demander(`${e.id} : accepter, refuser ou laisser ouvert ? (a / r / l, q = quitter le suivi) : `)).toLowerCase();
          while (!['a', 'r', 'l', 'q'].includes(r));
          if (r === 'q') return 'quitter';
          if (r === 'a') decisions.push({ id: e.id, accepte: true, motif: '' });
          else if (r === 'r') decisions.push({ id: e.id, accepte: false, motif: await obligatoire(`Motif du refus de ${e.id} : `) });
        }
        this.trancher(decisions);
        return 'fait';
      }
      default: {
        const oui = await ouiNon('Votre décision ?');
        if (oui === 'quitter') return 'quitter';
        const besoin = !oui && (t.etape === 'valider-plan' || t.etape === 'valider-lot');
        const c = besoin ? await obligatoire(t.etape === 'valider-plan' ? 'Commentaire (ce qui ne va pas dans le plan) : ' : 'Motif du refus : ') : await demander('Commentaire (Entrée : aucun) : ');
        this.decider(oui, c);
        return 'fait';
      }
    }
  }
}

/** « E-BAS-06-1=accepter » ou « E-BAS-06-1=refuser:motif » → décision sur un écart. */
export function lireDecisionEcart(v: string): DecisionEcart {
  const m = /^([^=]+)=(accepter|refuser)(?::(.*))?$/is.exec(v.trim());
  if (!m) throw new Error(`--ecart ${v} : forme attendue <id>=accepter ou <id>=refuser:motif`);
  return { id: m[1], accepte: m[2].toLowerCase() === 'accepter', motif: (m[3] ?? '').trim() };
}

/** « 1=ok », « 2=ko:commentaire » → lignes de checklist. */
export function lireChecklist(valeurs: string[]): LigneChecklist[] {
  return valeurs.map((v) => {
    const m = /^(\d+)=(ok|ko)(?::(.*))?$/is.exec(v.trim());
    if (!m) throw new Error(`--checklist ${v} : forme attendue n=ok ou n=ko:commentaire`);
    return { n: Number(m[1]), ok: m[2].toLowerCase() === 'ok', commentaire: (m[3] ?? '').trim() };
  });
}
