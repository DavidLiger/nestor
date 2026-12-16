/**
 * Machine à états = définition en données (étapes, transitions, attentes de David).
 * Le moteur est générique : il connaît « attente » et « fin » ; les autres types d'étapes
 * (ia, commande, puis patch, git… en L1-06) sont des gestionnaires branchés au moteur.
 */

export interface EtapeAttente {
  type: 'attente';
  /** Question posée à David (affichée par l'interface en L1-07). */
  question: string;
  suite: { oui: string; non: string };
}

export interface EtapeFin {
  type: 'fin';
  issue: 'reussite' | 'echec';
}

/** Étape d'action : un gestionnaire rend une issue (« ok », « echec »…) ; suite[issue] donne l'étape suivante. */
export interface EtapeAction {
  type: string;
  /** Issue → étape suivante. Une issue absente (ou « erreur » non prévue) termine la tâche en échec. */
  suite: Record<string, string>;
  [parametre: string]: unknown;
}

export type DefinitionEtape = EtapeAttente | EtapeFin | EtapeAction;

export interface DefinitionMachine {
  nom: string;
  depart: string;
  etapes: Record<string, DefinitionEtape>;
}

const NOM = /^[a-z0-9][a-z0-9_-]*$/;

/** Contrôle d'une définition ; rend la liste des problèmes (vide si elle est valide). */
export function problemesMachine(m: DefinitionMachine, typesAction: string[]): string[] {
  const p: string[] = [];
  if (!NOM.test(m.nom ?? '')) p.push(`nom de machine invalide : ${m.nom}`);
  const etapes = m.etapes ?? {};
  const noms = Object.keys(etapes);
  if (!Object.hasOwn(etapes, m.depart)) p.push(`étape de départ inconnue : ${m.depart}`);
  let fins = 0;
  for (const nom of noms) {
    const e = etapes[nom] as DefinitionEtape;
    const ici = `${m.nom}.${nom}`;
    if (!NOM.test(nom)) p.push(`nom d'étape invalide : ${ici}`);
    if (!e || typeof e.type !== 'string') {
      p.push(`${ici} : type manquant`);
      continue;
    }
    if (e.type === 'fin') {
      fins++;
      if (e.issue !== 'reussite' && e.issue !== 'echec') p.push(`${ici} : issue de fin invalide`);
      if ('suite' in e) p.push(`${ici} : une fin n'a pas de suite`);
      continue;
    }
    const suite = (e as { suite?: Record<string, string> }).suite;
    if (!suite || typeof suite !== 'object' || !Object.keys(suite).length) {
      p.push(`${ici} : suite manquante`);
      continue;
    }
    if (e.type === 'attente') {
      if (typeof (e as EtapeAttente).question !== 'string' || !(e as EtapeAttente).question) p.push(`${ici} : question manquante`);
      if (Object.keys(suite).sort().join(',') !== 'non,oui') p.push(`${ici} : une attente a exactement les suites oui et non`);
    } else if (!typesAction.includes(e.type)) {
      p.push(`${ici} : aucun gestionnaire pour le type « ${e.type} »`);
    }
    for (const [issue, cible] of Object.entries(suite)) {
      if (!Object.hasOwn(etapes, cible)) p.push(`${ici} : suite « ${issue} » vers une étape inconnue (${cible})`);
    }
  }
  if (!fins) p.push(`${m.nom} : aucune étape de fin`);
  return p;
}
