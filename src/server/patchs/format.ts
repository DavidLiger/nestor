/**
 * Format de la réponse de l'IA (lot L1-03). Strict : rien d'autre que des blocs et des lignes vides.
 *
 *   <<<NESTOR PATCH>>>            diff unifié (un ou plusieurs fichiers, préfixes a/ et b/)
 *   <<<NESTOR FIN>>>
 *   <<<NESTOR FICHIER chemin>>>   contenu complet du fichier (neuf, ou existant sous le seuil)
 *   <<<NESTOR FIN>>>
 *   <<<NESTOR SUPPRIMER chemin>>> suppression (une ligne, pas de FIN)
 *   BESOIN: chemin                 fichier manquant ; seul ou avec d'autres BESOIN, sans changement
 *
 * Les marqueurs sont seuls sur leur ligne, en colonne 1. Une ligne de contenu ne peut donc pas
 * être exactement un marqueur : dans le code de Nestor, ils sont construits (MARQUEUR + mot).
 */

export const MARQUEUR = '<<<NESTOR ';
const FERME = '>>>';
const m = (mot: string) => `${MARQUEUR}${mot}${FERME}`;
const FIN = m('FIN');
const PATCH = m('PATCH');

/** Réponse de l'IA hors format (ou changement impossible à fabriquer) : à corriger par l'IA. */
export class ErreurFormat extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErreurFormat';
  }
}

export type BlocReponse =
  | { type: 'patch'; texte: string; ligne: number }
  | { type: 'fichier'; chemin: string; contenu: string; ligne: number }
  | { type: 'supprimer'; chemin: string; ligne: number };

export type ReponseLue = { type: 'besoin'; chemins: string[] } | { type: 'changements'; blocs: BlocReponse[] };

/** Consigne de format à donner à l'IA (le moteur, en L1-04, la joint à chaque appel). */
export const FORMAT_REPONSE = [
  'Format de réponse (strict). Ta réponse ne contient que les blocs ci-dessous et des lignes vides,',
  "sans aucun autre texte. Chaque marqueur est seul sur sa ligne, en début de ligne. Les chemins sont relatifs",
  "à la racine du dépôt, séparés par « / », et pris dans la liste de l'extraction.",
  '',
  'Modifier un fichier existant : un diff unifié (plusieurs fichiers possibles dans un même bloc),',
  'avec les préfixes a/ et b/, sans les numéros de ligne de l\'extraction :',
  PATCH,
  '--- a/src/exemple.ts',
  '+++ b/src/exemple.ts',
  '@@ -10,3 +10,3 @@',
  ' ligne inchangée',
  '-ancienne ligne',
  '+nouvelle ligne',
  ' ligne inchangée',
  FIN,
  '',
  "Écrire un fichier entier (fichier à créer, ou fichier marqué « FICHIER permis » dans l'extraction) :",
  m('FICHIER src/neuf.ts'),
  'contenu complet du fichier, sans numéros de ligne',
  FIN,
  '',
  'Supprimer un fichier (une seule ligne, sans FIN) :',
  m('SUPPRIMER src/ancien.ts'),
  '',
  "S'il te manque un fichier pour répondre, réponds seulement par une ou plusieurs lignes, sans aucun changement :",
  'BESOIN: src/autre.ts',
  '',
  'Fins de ligne : écris toujours des fins de ligne LF ; Nestor garde celles de chaque fichier (CRLF ou LF).',
].join('\n');

const RE_OUVRANT = /^<<<NESTOR (FICHIER|SUPPRIMER) (.+)>>>$/;
const RE_BESOIN = /^BESOIN: *(.+)$/;
const RE_NUMERO = /^\s*\d+\| ?/;

const extrait = (l: string) => (l.length > 80 ? `${l.slice(0, 80)}…` : l);

/** Lit la réponse de l'IA. Lève ErreurFormat avec la ligne fautive. */
export function lireReponse(reponse: string): ReponseLue {
  const lignes = reponse.replace(/\r\n/g, '\n').split('\n');
  if (lignes.at(-1) === '') lignes.pop();
  const blocs: BlocReponse[] = [];
  const besoins: string[] = [];
  let ouvert: { type: 'patch' | 'fichier'; chemin: string; ligne: number; contenu: string[] } | null = null;

  lignes.forEach((l, i) => {
    const n = i + 1;
    if (ouvert) {
      if (l === FIN) {
        if (ouvert.type === 'patch') {
          if (!ouvert.contenu.some((c) => c.trim() !== '')) throw new ErreurFormat(`ligne ${ouvert.ligne} : bloc PATCH vide`);
          blocs.push({ type: 'patch', texte: ouvert.contenu.join('\n'), ligne: ouvert.ligne });
        } else {
          const c = ouvert.contenu;
          if (c.length > 0 && c.every((x) => x === '' || RE_NUMERO.test(x))) {
            throw new ErreurFormat(`ligne ${ouvert.ligne} : FICHIER ${ouvert.chemin} contient les numéros de ligne de l'extraction`);
          }
          blocs.push({ type: 'fichier', chemin: ouvert.chemin, contenu: c.length ? c.join('\n') + '\n' : '', ligne: ouvert.ligne });
        }
        ouvert = null;
      } else if (l.startsWith(MARQUEUR)) {
        throw new ErreurFormat(`ligne ${n} : marqueur « ${extrait(l)} » dans un bloc non fermé (ouvert ligne ${ouvert.ligne})`);
      } else {
        ouvert.contenu.push(l);
      }
      return;
    }
    if (l.trim() === '') return;
    if (l === PATCH) {
      ouvert = { type: 'patch', chemin: '', ligne: n, contenu: [] };
      return;
    }
    const o = RE_OUVRANT.exec(l);
    if (o) {
      const chemin = o[2].trim();
      if (o[1] === 'FICHIER') ouvert = { type: 'fichier', chemin, ligne: n, contenu: [] };
      else blocs.push({ type: 'supprimer', chemin, ligne: n });
      return;
    }
    const b = RE_BESOIN.exec(l);
    if (b) {
      besoins.push(b[1].trim());
      return;
    }
    if (l === FIN) throw new ErreurFormat(`ligne ${n} : FIN sans bloc ouvert`);
    throw new ErreurFormat(`ligne ${n} : texte hors bloc « ${extrait(l)} »`);
  });

  const reste = ouvert as { ligne: number } | null;
  if (reste) throw new ErreurFormat(`ligne ${reste.ligne} : bloc non fermé (FIN manquant)`);
  if (besoins.length && blocs.length) throw new ErreurFormat('BESOIN mélangé à des changements : BESOIN doit être seul');
  if (besoins.length) return { type: 'besoin', chemins: [...new Set(besoins)] };
  if (!blocs.length) throw new ErreurFormat('réponse vide : aucun bloc');

  const vus = new Map<string, number>();
  for (const bl of blocs) {
    if (bl.type === 'patch') continue;
    const avant = vus.get(bl.chemin);
    if (avant !== undefined) throw new ErreurFormat(`ligne ${bl.ligne} : ${bl.chemin} déjà traité ligne ${avant}`);
    vus.set(bl.chemin, bl.ligne);
  }
  return { type: 'changements', blocs };
}
