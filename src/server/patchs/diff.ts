import { ErreurFormat } from './format.js';

/** Bloc « @@ -a,b +c,d @@ » d'un diff unifié. */
export interface BlocDiff {
  entete: string;
  ancienDebut: number;
  ancienCompte: number;
  nouveauDebut: number;
  nouveauCompte: number;
  corps: string[];
}

/** Un fichier du diff. ancien = null : fichier créé ; nouveau = null : fichier supprimé. */
export interface SectionDiff {
  ancien: string | null;
  nouveau: string | null;
  entete: string[];
  blocs: BlocDiff[];
}

const RE_BLOC = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const RE_ENTETE_PERMIS = /^(index |old mode |new mode |new file mode |deleted file mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to )/;

function cheminEntete(ligne: string, prefixe: 'a/' | 'b/', n: number): string | null {
  let p = ligne.slice(4);
  const tab = p.indexOf('\t');
  if (tab >= 0) p = p.slice(0, tab);
  p = p.trimEnd();
  if (p === '/dev/null') return null;
  if (p.startsWith('"')) throw new ErreurFormat(`ligne ${n} : chemin entre guillemets non pris en charge`);
  if (!p.startsWith(prefixe)) throw new ErreurFormat(`ligne ${n} : le chemin doit commencer par ${prefixe} (« ${ligne} »)`);
  return p.slice(2);
}

/** Comptes réels d'un corps de bloc (ligne vide = ligne de contexte vide, comme le lit git). */
function comptes(corps: string[]): [number, number] {
  let ancien = 0;
  let nouveau = 0;
  for (const l of corps) {
    const c = l[0];
    if (c === undefined || c === ' ') {
      ancien++;
      nouveau++;
    } else if (c === '-') ancien++;
    else if (c === '+') nouveau++;
  }
  return [ancien, nouveau];
}

export const comptesJustes = (b: BlocDiff): boolean => {
  const [a, n] = comptes(b.corps);
  return a === b.ancienCompte && n === b.nouveauCompte;
};

/**
 * Lit le diff d'un bloc PATCH. Repère les fichiers touchés et les blocs ; ne juge pas le contenu
 * (git apply le fera). `premiereLigne` : numéro, dans la réponse, de la première ligne du texte.
 */
export function lireDiff(texte: string, premiereLigne = 1): { sections: SectionDiff[]; comptesFaux: boolean } {
  const lignes = texte.split('\n');
  while (lignes.length && lignes.at(-1)!.trim() === '') lignes.pop();
  const sections: (SectionDiff & { vuEntetes: boolean; renomme?: [string?, string?] })[] = [];
  let sec: (typeof sections)[number] | null = null;
  let bloc: BlocDiff | null = null;

  const nouvelle = () => {
    sec = { ancien: null, nouveau: null, entete: [], blocs: [], vuEntetes: false };
    sections.push(sec);
    bloc = null;
  };

  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    const n = premiereLigne + i;
    if (l.startsWith('diff --git ')) {
      nouvelle();
      sec!.entete.push(l);
      continue;
    }
    // Fichier sans ligne « diff --git » : « --- », « +++ » puis « @@ ».
    const s = sec as (typeof sections)[number] | null;
    if (l.startsWith('--- ') && lignes[i + 1]?.startsWith('+++ ') && RE_BLOC.test(lignes[i + 2] ?? '') && (s === null || bloc !== null || s.vuEntetes)) {
      nouvelle();
    }
    if (sec === null) throw new ErreurFormat(`ligne ${n} : texte avant le premier fichier du patch « ${l.slice(0, 80)} »`);
    const courante = sec as (typeof sections)[number];
    const m = RE_BLOC.exec(l);
    if (m) {
      bloc = {
        entete: l,
        ancienDebut: Number(m[1]),
        ancienCompte: m[2] === undefined ? 1 : Number(m[2]),
        nouveauDebut: Number(m[3]),
        nouveauCompte: m[4] === undefined ? 1 : Number(m[4]),
        corps: [],
      };
      courante.blocs.push(bloc);
      continue;
    }
    if (bloc === null) {
      courante.entete.push(l);
      if (l.startsWith('--- ')) {
        courante.ancien = cheminEntete(l, 'a/', n);
        courante.vuEntetes = true;
      } else if (l.startsWith('+++ ')) {
        courante.nouveau = cheminEntete(l, 'b/', n);
        courante.vuEntetes = true;
      } else if (l.startsWith('GIT binary patch') || l.startsWith('Binary files ')) {
        throw new ErreurFormat(`ligne ${n} : patch binaire refusé`);
      } else if (RE_ENTETE_PERMIS.test(l)) {
        if (l.startsWith('rename from ') || l.startsWith('copy from ')) (courante.renomme ??= [])[0] = l.replace(/^(rename|copy) from /, '');
        if (l.startsWith('rename to ') || l.startsWith('copy to ')) (courante.renomme ??= [])[1] = l.replace(/^(rename|copy) to /, '');
      } else {
        throw new ErreurFormat(`ligne ${n} : ligne d'en-tête inattendue « ${l.slice(0, 80)} »`);
      }
      continue;
    }
    (bloc as BlocDiff).corps.push(l);
  }

  let comptesFaux = false;
  for (const sct of sections) {
    const tete = sct.entete[0] ?? '';
    if (sct.renomme) {
      if (!sct.renomme[0] || !sct.renomme[1]) throw new ErreurFormat(`renommage incomplet : « ${tete} »`);
      sct.ancien = sct.renomme[0];
      sct.nouveau = sct.renomme[1];
    } else if (!sct.vuEntetes) {
      // En-tête « diff --git a/P b/P » seul (changement de mode, fichier vide créé ou supprimé).
      const reste = tete.slice('diff --git '.length);
      const p = reste.slice(2, (reste.length - 1) / 2);
      if (reste !== `a/${p} b/${p}`) throw new ErreurFormat(`chemin illisible : « ${tete} »`);
      sct.ancien = sct.entete.some((e) => e.startsWith('new file mode ')) ? null : p;
      sct.nouveau = sct.entete.some((e) => e.startsWith('deleted file mode ')) ? null : p;
    }
    if (sct.ancien === null && sct.nouveau === null) throw new ErreurFormat(`fichier du patch introuvable : « ${tete} »`);
    for (const b of sct.blocs) {
      // Lignes vides finales : séparateur, sauf si elles font partie des comptes.
      while (b.corps.at(-1) === '' && comptes(b.corps)[0] > b.ancienCompte) b.corps.pop();
      if (!comptesJustes(b)) {
        comptesFaux = true;
        // Compteurs de l'IA faux : une ligne vide finale est un séparateur, pas du contexte.
        while (b.corps.at(-1) === '') b.corps.pop();
      }
    }
  }
  return { sections: sections.map(({ ancien, nouveau, entete, blocs }) => ({ ancien, nouveau, entete, blocs })), comptesFaux };
}

/** Ajoute \r aux lignes du corps (fichier dont la forme « dépôt » est en CRLF). */
export function versCrlf(section: SectionDiff): void {
  for (const b of section.blocs) {
    b.corps = b.corps.map((l, i) => {
      const sansFin = b.corps[i + 1]?.startsWith('\\'); // « \ No newline at end of file » : pas de fin de ligne
      if (l === '') return sansFin ? ' ' : ' \r';
      if (' -+'.includes(l[0]) && !l.endsWith('\r')) return sansFin ? l : l + '\r';
      return l;
    });
  }
}

/**
 * En-tête « @@ » avec les compteurs réels du corps (L1-07e). Les débuts donnés par l'IA sont gardés
 * (git apply tolère un décalage) ; le texte après le second « @@ » aussi. Remplace git apply --recount,
 * qui lit la ligne « --- a/… » du fichier suivant comme une ligne retirée (patchs refusés de L1-07a).
 */
export function enteteJuste(b: BlocDiff): string {
  const [ancien, nouveau] = comptes(b.corps);
  return `@@ -${b.ancienDebut},${ancien} +${b.nouveauDebut},${nouveau} @@${b.entete.replace(RE_BLOC, '')}`;
}

export function ecrireSections(sections: SectionDiff[]): string {
  const lignes: string[] = [];
  for (const s of sections) {
    lignes.push(...s.entete);
    for (const b of s.blocs) lignes.push(enteteJuste(b), ...b.corps);
  }
  return lignes.length ? lignes.join('\n') + '\n' : '';
}
