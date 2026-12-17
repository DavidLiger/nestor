/**
 * Consignes envoyées à l'IA par la machine de lot (L1-06). Chaque appel est sans mémoire :
 * tout ce dont l'IA a besoin est dans la consigne (paquet de contexte).
 */
import { FORMAT_REPONSE } from '../patchs/format.js';
import { EXEMPLE_PLAN, planEnYaml, type PlanLot } from './plan.js';

const section = (titre: string, corps: string) => `## ${titre}\n\n${corps.trim()}\n`;
const coupe = (t: string, max: number) => (t.length > max ? `${t.slice(0, max)}\n… (coupé à ${max} caractères)` : t);

export interface InfosLot {
  projet: string;
  nomProjet: string;
  lot: string;
  titre: string;
  type: string;
  module: string;
  demande: string;
  constitution: string;
  /** Dossier du lot sur le PC de David (pour la checklist). */
  dossierLot: string;
  plateformes: string[];
}

const entete = (i: InfosLot) =>
  `Projet « ${i.nomProjet} » (${i.projet}), lot ${i.lot} « ${i.titre} » (type ${i.type}, module ${i.module}).`;

export interface PaquetPlan {
  infos: InfosLot;
  projetYaml: string;
  carte: string;
  origine?: { id: string; fiche: string | null };
  /** Plan précédent refusé par David, avec son commentaire. */
  refus?: { plan: PlanLot; commentaire: string };
  /** Réponse précédente illisible : problèmes et réponse. */
  relance?: { problemes: string[]; reponse: string };
  consigneDavid?: string;
}

export function consignePlan(p: PaquetPlan): string {
  const i = p.infos;
  const parties = [
    `Tu prépares le plan d'un lot de développement. ${entete(i)}\n`,
    section('Constitution du projet', i.constitution),
    section('Projet (.nestor/projet.yaml)', p.projetYaml),
    section('Demande de David', i.demande),
  ];
  if (p.origine) {
    parties.push(section(`Lot d'origine ${p.origine.id}`, p.origine.fiche ?? '(fiche absente)'));
  }
  parties.push(section('Carte du dépôt (fichiers suivis, taille en octets)', p.carte));
  if (p.refus) {
    parties.push(section('Plan précédent, refusé par David', planEnYaml(p.refus.plan)));
    parties.push(section('Commentaire de David sur ce plan', p.refus.commentaire || '(aucun commentaire)'));
  }
  if (p.relance) {
    parties.push(section('Ta réponse précédente, refusée par Nestor', coupe(p.relance.reponse, 8000)));
    parties.push(section('Problèmes trouvés', p.relance.problemes.map((x) => `- ${x}`).join('\n')));
  }
  if (p.consigneDavid) parties.push(section('Consigne de David', p.consigneDavid));
  parties.push(
    section(
      'Ce que tu rends',
      [
        'Uniquement le plan en YAML, sans aucun texte autour et sans bloc de code ```. Clés, dans cet ordre :',
        '- specification : objectif (une phrase) et criteres (critères d\'acceptation vérifiables) ;',
        "- fichiers : fichiers du projet créés ou modifiés, hors tests (chemins relatifs à la racine, séparés par « / », jamais sous .nestor/) ;",
        '- tests : fichiers de tests automatiques créés ou modifiés (liste vide si aucun test automatique n\'a de sens) ;',
        '- taches : découpage du travail ; chaque tâche a un titre et ses fichiers ; chaque fichier du plan est dans au moins une tâche ;',
        "- checklist : tests fonctionnels que David fera à la main, pas à pas. Chaque ligne : preparation (ce qu'il faut avoir ou lancer avant),",
        '  manipulation (geste exact : commande complète, clic, texte saisi), attendu (résultat observable, précis).',
        `  Les manipulations se font dans le dossier du lot : ${i.dossierLot} (plateformes : ${i.plateformes.join(', ')}) ;`,
        '  le code y est déjà compilé et testé par Nestor (npm ci, build, tests) avant la checklist.',
        'Le plan reste au plus près de la demande : pas de fichier ni de fonctionnalité en plus.',
        '',
        'Exemple de forme (contenu sans rapport avec ce lot) :',
        '',
        EXEMPLE_PLAN,
      ].join('\n'),
    ),
  );
  return parties.join('\n');
}

export type Travail =
  | { mode: 'tout' }
  | { mode: 'tache'; index: number }
  | { mode: 'correction'; motif: string; texte: string };

export interface PaquetCode {
  infos: InfosLot;
  plan: PlanLot;
  travail: Travail;
  /** Fichiers que le patch peut toucher. */
  permis: string[];
  extraction: string;
  besoins: string[];
  relance?: { motif: string; detail: string; reponse: string };
  consigneDavid?: string;
}

export function consigneCode(p: PaquetCode): string {
  const i = p.infos;
  const t = p.travail;
  const parties = [
    `Tu écris le code d'un lot de développement. ${entete(i)}\n`,
    section('Constitution du projet', i.constitution),
    section('Demande de David', i.demande),
    section('Plan validé par David', planEnYaml(p.plan)),
  ];
  if (t.mode === 'tout') parties.push(section('Travail demandé', 'Fais tout le lot : toutes les tâches du plan, en une seule réponse.'));
  else if (t.mode === 'tache') {
    const tache = p.plan.taches[t.index];
    parties.push(
      section(
        'Travail demandé',
        `Fais la tâche ${t.index + 1} sur ${p.plan.taches.length} : « ${tache.titre} » (fichiers : ${tache.fichiers.join(', ')}).` +
          (t.index > 0 ? '\nLes tâches précédentes sont déjà faites : leur code est dans l\'extraction.' : '') +
          '\nNe fais pas les tâches suivantes.',
      ),
    );
  } else {
    parties.push(
      section(
        'Travail demandé : correction',
        `Le code du lot est écrit (voir l'extraction) mais ${t.motif}. Corrige-le.\n\n${t.texte}`,
      ),
    );
  }
  if (p.consigneDavid) parties.push(section('Consigne de David', p.consigneDavid));
  if (p.relance) {
    parties.push(
      section(
        `Ta réponse précédente a été refusée : ${p.relance.motif}`,
        `${p.relance.detail}\n\nRéponse refusée :\n\n${coupe(p.relance.reponse, 8000)}\n\nRien n'a été appliqué. Renvoie une réponse complète (tous les changements de ce travail, pas seulement la correction).`,
      ),
    );
  }
  parties.push(
    section(
      'Règles',
      [
        `Fichiers que tu peux créer, modifier ou supprimer : ${p.permis.join(', ')}.`,
        p.besoins.length ? `Fichiers ajoutés en lecture à ta demande (BESOIN) : ${p.besoins.join(', ')} ; ne les modifie pas.` : '',
        "Tout autre fichier est hors du plan : s'il te faut le lire, réponds par BESOIN ; ne le modifie pas.",
        'Respecte la constitution du projet.',
      ]
        .filter(Boolean)
        .join('\n'),
    ),
  );
  parties.push(section('Fichiers (extraction)', p.extraction));
  parties.push(FORMAT_REPONSE);
  return parties.join('\n');
}

export interface PaquetFiche {
  infos: InfosLot;
  plan: PlanLot;
  diff: { stat: string; diff: string; coupe: boolean };
  portes: string;
  checklists: string;
  decisions: string;
  relance?: { problemes: string[]; reponse: string };
  consigneDavid?: string;
}

export function consigneFiche(p: PaquetFiche): string {
  const parties = [
    `Tu écris la fiche d'un lot de développement terminé (code écrit, compilé, testé, checklist validée par David). ${entete(p.infos)}\n`,
    section('Demande de David', p.infos.demande),
    section('Plan validé', planEnYaml(p.plan)),
    section('Changements du lot (git diff --stat)', p.diff.stat || '(aucun)'),
    section(`Diff du lot${p.diff.coupe ? ' (coupé)' : ''}`, p.diff.diff || '(aucun)'),
    section('Portes de qualité', p.portes),
    section('Checklist fonctionnelle (passages de David)', p.checklists),
    section('Décisions de David pendant le lot', p.decisions || '(aucune)'),
  ];
  if (p.relance) {
    parties.push(section('Ta réponse précédente, refusée par Nestor', coupe(p.relance.reponse, 6000)));
    parties.push(section('Problèmes trouvés', p.relance.problemes.map((x) => `- ${x}`).join('\n')));
  }
  if (p.consigneDavid) parties.push(section('Consigne de David', p.consigneDavid));
  parties.push(
    section(
      'Ce que tu rends',
      [
        'Uniquement un YAML, sans texte autour et sans bloc ```, avec ces cinq clés (texte Markdown en bloc « | », jamais vide,',
        'sans titre « # » ni « ## ») :',
        '- objectif : ce que le lot devait apporter, en une ou deux phrases ;',
        '- fait : ce qui a été fait, fichier par fichier ;',
        '- decisions : choix faits pendant le lot (plan, corrections, décisions de David) et leur raison ;',
        '- limites : limites connues, ce qui n\'est pas couvert (« Aucune connue » si c\'est le cas) ;',
        '- verifier : comment vérifier, pas à pas (commandes exactes, résultat attendu).',
        "Ne parle ni des preuves, ni des liens, ni du coût : Nestor les écrit lui-même. N'invente rien : tiens-t'en au diff et aux décisions ci-dessus.",
      ].join('\n'),
    ),
  );
  return parties.join('\n');
}
