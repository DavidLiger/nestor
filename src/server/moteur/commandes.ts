import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { utiliserGpu } from '../gpu/verrou.js';
import { arreterArbre, lancer, resoudreExecutable } from '../ia/executable.js';

/**
 * Commande déclarée : tout est fixé dans la déclaration (David, profil de stack).
 * Rien ne vient de l'IA ni de l'interface : on ne passe qu'un identifiant.
 */
export const schemaCommande = z
  .object({
    /** Programme (cherché dans le PATH de l'environnement de la commande) ou chemin complet. */
    executable: z.string().min(1),
    args: z.array(z.string()).default([]),
    /** Dossier de travail (doit exister). */
    dossier: z.string().min(1),
    delaiSecondes: z.number().positive().max(24 * 3600),
    /** Variables ajoutées à l'environnement de Nestor, pour cette commande seulement. */
    env: z.record(z.string(), z.string()).default({}),
    /** Commande qui utilise la carte graphique : passe par le verrou GPU. */
    gpu: z.boolean().optional(),
    /** Mémoire vidéo libre exigée, en Mio (commande « gpu »). */
    vramMinMo: z.number().int().min(1).optional(),
  })
  .strict();

export const schemaRegistre = z.record(z.string().regex(/^[a-z0-9][a-z0-9._-]*$/), schemaCommande);

export type CommandeDeclaree = z.infer<typeof schemaCommande>;
export type DeclarationsCommandes = z.input<typeof schemaRegistre>;

export type CodeErreurCommande = 'non-declaree' | 'declaration' | 'nom';

/** Erreur d'appel (identifiant inconnu, déclaration invalide) : la commande n'est pas lancée. */
export class ErreurCommande extends Error {
  constructor(
    readonly code: CodeErreurCommande,
    message: string,
  ) {
    super(message);
    this.name = 'ErreurCommande';
  }
}

export type StatutCommande = 'ok' | 'echec' | 'delai' | 'lancement';

export interface ResultatCommande {
  id: string;
  statut: StatutCommande;
  /** Code de sortie (null si arrêtée ou jamais lancée). */
  code: number | null;
  debut: number;
  dureeMs: number;
  /** Sortie complète (stdout et stderr mêlés, dans l'ordre d'arrivée). */
  fichierSortie: string;
  /** Déclaration, code, durée, statut (JSON). */
  fichierResultat: string;
  /** Dernières lignes de la sortie (limitées). */
  finSortie: string;
  lignesSortie: number;
  /** Texte prêt à renvoyer à l'IA (null si la commande a réussi). */
  texteIA: string | null;
}

export interface OptionsExecuteur {
  /** Nombre maximal de lignes gardées en fin de sortie (60 par défaut). */
  lignesMax?: number;
  /** Nombre maximal de caractères gardés en fin de sortie (4000 par défaut). */
  caracteresMax?: number;
  /** Environnement de base (process.env par défaut). */
  envBase?: NodeJS.ProcessEnv;
}

const TAMPON_FIN = 64 * 1024;
const ATTENTE_APRES_ARRET_MS = 10_000;

/** Fin de la sortie : au plus lignesMax lignes et caracteresMax caractères. */
export function finDeSortie(brut: string, lignesMax: number, caracteresMax: number): { texte: string; lignes: number } {
  const lignes = brut.replace(/\r\n/g, '\n').split('\n');
  if (lignes.length && lignes[lignes.length - 1] === '') lignes.pop();
  let texte = lignes.slice(-lignesMax).join('\n');
  if (texte.length > caracteresMax) texte = texte.slice(-caracteresMax);
  return { texte, lignes: lignes.length };
}

/** Exécuteur des commandes déclarées : jamais de shell, jamais de commande libre. */
export class Executeur {
  private readonly registre: Record<string, CommandeDeclaree>;
  private readonly lignesMax: number;
  private readonly caracteresMax: number;
  private readonly envBase: NodeJS.ProcessEnv;

  constructor(declarations: DeclarationsCommandes, options: OptionsExecuteur = {}) {
    const r = schemaRegistre.safeParse(declarations);
    if (!r.success) throw new ErreurCommande('declaration', `Déclaration de commandes invalide : ${r.error.message}`);
    this.registre = r.data;
    this.lignesMax = options.lignesMax ?? 60;
    this.caracteresMax = options.caracteresMax ?? 4000;
    this.envBase = options.envBase ?? process.env;
  }

  estDeclaree(id: string): boolean {
    return Object.hasOwn(this.registre, id);
  }

  /**
   * Lance la commande déclarée et attend sa fin (une commande « gpu » attend d'abord la carte graphique ;
   * attente maximale dépassée : ErreurGpu, rien n'est lancé). Preuves écrites dans dossierPreuves :
   * <nom>.sortie.log et <nom>.resultat.json. Un échec de la commande est un résultat, pas une exception.
   */
  executer(id: string, dossierPreuves: string, nom: string = id): Promise<ResultatCommande> {
    if (!this.estDeclaree(id)) return Promise.reject(new ErreurCommande('non-declaree', `Commande non déclarée : ${id}`));
    if (!/^[\w.-]+$/.test(nom)) return Promise.reject(new ErreurCommande('nom', `Nom de preuve invalide : ${nom}`));
    const decl = this.registre[id];
    if (!decl.gpu) return this.lancerCommande(id, decl, dossierPreuves, nom);
    return utiliserGpu({ libelle: `commande « ${id} »`, vramMinMo: decl.vramMinMo }, () => this.lancerCommande(id, decl, dossierPreuves, nom));
  }

  private lancerCommande(id: string, decl: CommandeDeclaree, dossierPreuves: string, nom: string): Promise<ResultatCommande> {
    fs.mkdirSync(dossierPreuves, { recursive: true });
    const fichierSortie = path.join(dossierPreuves, `${nom}.sortie.log`);
    const fichierResultat = path.join(dossierPreuves, `${nom}.resultat.json`);
    const env: NodeJS.ProcessEnv = { ...this.envBase, ...decl.env };
    const delaiMs = Math.round(decl.delaiSecondes * 1000);
    const debut = Date.now();
    const fd = fs.openSync(fichierSortie, 'w');
    let fin = Buffer.alloc(0);
    let executable: string | undefined;

    const ecrire = (morceau: Buffer) => {
      fs.writeSync(fd, morceau);
      fin = Buffer.concat([fin, morceau]);
      if (fin.length > TAMPON_FIN) fin = fin.subarray(fin.length - TAMPON_FIN);
    };

    return new Promise<ResultatCommande>((resoudre) => {
      let fini = false;
      let delaiAtteint = false;
      let minuteur: NodeJS.Timeout | undefined;
      let secours: NodeJS.Timeout | undefined;

      const terminer = (statut: StatutCommande, code: number | null, motif?: string) => {
        if (fini) return;
        fini = true;
        clearTimeout(minuteur);
        clearTimeout(secours);
        if (motif) ecrire(Buffer.from(`\n[Nestor] ${motif}\n`, 'utf8'));
        fs.closeSync(fd);
        const dureeMs = Date.now() - debut;
        const { texte, lignes } = finDeSortie(fin.toString('utf8'), this.lignesMax, this.caracteresMax);
        const ligneCommande = [executable ?? decl.executable, ...decl.args].join(' ');
        const raison =
          statut === 'echec' ? `code de sortie ${code}` :
          statut === 'delai' ? `délai dépassé (${decl.delaiSecondes} s), arrêtée` :
          `lancement impossible`;
        const texteIA =
          statut === 'ok'
            ? null
            : `La commande déclarée « ${id} » a échoué : ${raison}.\n` +
              `Commande : ${ligneCommande}\nDossier : ${decl.dossier}\n` +
              `Fin de la sortie (${Math.min(lignes, this.lignesMax)} dernières lignes sur ${lignes}) :\n` +
              `----- début de l'extrait -----\n${texte}\n----- fin de l'extrait -----`;
        fs.writeFileSync(
          fichierResultat,
          JSON.stringify(
            {
              id, statut, code, debut: new Date(debut).toISOString(), dureeMs,
              executable: executable ?? null, args: decl.args, dossier: decl.dossier,
              delaiSecondes: decl.delaiSecondes, env: decl.env, lignesSortie: lignes,
            },
            null,
            2,
          ) + '\n',
          'utf8',
        );
        resoudre({ id, statut, code, debut, dureeMs, fichierSortie, fichierResultat, finSortie: texte, lignesSortie: lignes, texteIA });
      };

      executable = resoudreExecutable(decl.executable, env);
      if (!executable) return terminer('lancement', null, `Programme introuvable : ${decl.executable}`);
      if (!fs.existsSync(decl.dossier) || !fs.statSync(decl.dossier).isDirectory()) {
        return terminer('lancement', null, `Dossier de travail absent : ${decl.dossier}`);
      }

      let enfant: ReturnType<typeof lancer>;
      try {
        enfant = lancer(executable, decl.args, { cwd: decl.dossier, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      } catch (err) {
        return terminer('lancement', null, `Lancement impossible : ${(err as Error).message}`);
      }

      enfant.stdout!.on('data', ecrire);
      enfant.stderr!.on('data', ecrire);
      enfant.on('error', (err) => terminer('lancement', null, `Lancement impossible : ${err.message}`));
      enfant.on('close', (code) => {
        if (delaiAtteint) terminer('delai', null, `Arrêtée après ${decl.delaiSecondes} s (délai dépassé)`);
        else terminer(code === 0 ? 'ok' : 'echec', code);
      });

      minuteur = setTimeout(() => {
        delaiAtteint = true;
        arreterArbre(enfant); // taskkill /T /F sous Windows
        // Un petit-enfant qui garde la sortie ouverte ne doit pas bloquer Nestor.
        secours = setTimeout(() => terminer('delai', null, `Arrêtée après ${decl.delaiSecondes} s (délai dépassé, fin non confirmée)`), ATTENTE_APRES_ARRET_MS);
      }, delaiMs);
    });
  }
}
