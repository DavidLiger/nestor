/** Fournisseur par API compatible OpenAI (POST <adresse>/chat/completions), serveur local ou distant. */
import http from 'node:http';
import https from 'node:https';
import { masquerSecrets } from '../projets/secrets.js';
import { SYSTEME_PAR_DEFAUT } from './claude-cli.js';
import { lireCle, type LireCle } from './coffre.js';
import { lancerServeur, type CommandeServeur } from './serveur-local.js';
import { ErreurIA, tokensVides, type DemandeIA, type FournisseurIA, type ReponseIA, type TokensIA } from './types.js';

export interface OptionsOpenAI {
  nom: string;
  /** Adresse de base, sans barre finale (ex. http://127.0.0.1:10100/inference/v1). */
  adresse: string;
  modeleParDefaut: string;
  /** Nom court (projet.yaml) → identifiant attendu par le serveur. */
  modeles?: Record<string, string>;
  /** Contexte effectif du serveur, en tokens (entrée + sortie). */
  contexte: number;
  sortieMax: number;
  delaiMs: number;
  /** Nom de la clé dans le coffre de Windows ; absent : aucun en-tête d'autorisation. */
  cle?: string;
  /** Champs ajoutés au corps de la demande (ex. reasoning_effort). */
  parametres?: Record<string, unknown>;
  commande?: CommandeServeur;
  lireCle?: LireCle;
}

/** Estimation volontairement basse (3,5 caractères par token) : ne refuse que ce qui ne peut pas tenir. */
export const tokensEstimes = (texte: string): number => Math.ceil(texte.length / 3.5);

const nombre = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const objet = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined);

/** usage d'OpenAI → tokens de Nestor ; la réflexion compte en sortie, même si le serveur ne la donne que dans le total. */
export function lireUsage(usage: unknown): TokensIA {
  const u = objet(usage);
  if (!u) return tokensVides();
  const totalEntree = nombre(u.prompt_tokens);
  const cacheLecture = Math.min(nombre(objet(u.prompt_tokens_details)?.cached_tokens), totalEntree);
  const sortie = Math.max(nombre(u.completion_tokens), nombre(u.total_tokens) - totalEntree);
  return { entree: totalEntree - cacheLecture, cacheCreation: 0, cacheLecture, sortie, totalEntree };
}

interface ReponseHttp {
  statut: number;
  corps: string;
}

/** node:http et non fetch : fetch coupe après 5 min sans en-tête de réponse, trop court pour un modèle local. */
function poster(adresse: string, corps: string, cle: string | undefined, delaiMs: number): Promise<ReponseHttp> {
  return new Promise((resoudre, rejeter) => {
    const url = new URL(`${adresse}/chat/completions`);
    const signal = AbortSignal.timeout(Math.max(1, delaiMs));
    const req = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(corps),
          ...(cle ? { authorization: `Bearer ${cle}` } : {}),
        },
      },
      (rep) => {
        const morceaux: Buffer[] = [];
        rep.on('data', (m: Buffer) => morceaux.push(m));
        rep.on('error', rejeter);
        rep.on('end', () => resoudre({ statut: rep.statusCode ?? 0, corps: Buffer.concat(morceaux).toString('utf8') }));
      },
    );
    req.on('error', rejeter);
    req.end(corps);
  });
}

const refusee = (e: unknown): boolean => {
  const err = e as { code?: string; errors?: { code?: string }[] };
  return err?.code === 'ECONNREFUSED' || !!err?.errors?.some((x) => x.code === 'ECONNREFUSED');
};

export class FournisseurOpenAI implements FournisseurIA {
  readonly nom: string;

  constructor(private readonly o: OptionsOpenAI) {
    this.nom = o.nom;
  }

  async appeler(demande: DemandeIA): Promise<ReponseIA> {
    const { o } = this;
    const demandeModele = demande.modele ?? o.modeleParDefaut;
    const modele = o.modeles?.[demandeModele] ?? demandeModele;
    const delaiMs = demande.delaiMs ?? o.delaiMs;
    const systeme = demande.systeme ?? SYSTEME_PAR_DEFAUT;

    const estimes = tokensEstimes(systeme + demande.consigne);
    if (estimes + o.sortieMax > o.contexte) {
      throw new ErreurIA('contexte', `Texte trop long pour « ${o.nom} » : environ ${estimes} tokens + ${o.sortieMax} de sortie, contexte de ${o.contexte}`, { modele });
    }
    const cle = o.cle ? await (o.lireCle ?? lireCle)(o.cle) : undefined;
    const corps = JSON.stringify({
      ...o.parametres,
      model: modele,
      messages: [
        { role: 'system', content: systeme },
        { role: 'user', content: demande.consigne },
      ],
      max_tokens: o.sortieMax,
      stream: false,
    });

    let debut = Date.now();
    const propre = (t: string) => {
      const m = masquerSecrets(t);
      return cle ? m.split(cle).join('***') : m;
    };
    let rep: ReponseHttp;
    try {
      try {
        rep = await poster(o.adresse, corps, cle, delaiMs);
      } catch (e) {
        if (!refusee(e) || !o.commande) throw e;
        await lancerServeur(o.nom, o.adresse, o.commande);
        debut = Date.now();
        rep = await poster(o.adresse, corps, cle, delaiMs);
      }
    } catch (e) {
      const dureeMs = Date.now() - debut;
      if (e instanceof ErreurIA) throw e;
      if (['TimeoutError', 'AbortError'].includes((e as Error).name)) throw new ErreurIA('delai', `Délai dépassé (${Math.round(delaiMs / 1000)} s)`, { modele, dureeMs });
      if (refusee(e)) {
        throw new ErreurIA('api', `Le serveur « ${o.nom} » ne répond pas sur ${o.adresse} : le lancer, ou déclarer sa commande dans config.yaml`, { modele, dureeMs });
      }
      throw new ErreurIA('api', propre(`Serveur « ${o.nom} » : ${(e as Error).message}`), { modele, dureeMs });
    }

    const dureeMs = Date.now() - debut;
    let json: Record<string, unknown> | undefined;
    try {
      json = objet(JSON.parse(rep.corps));
    } catch {
      // traité plus bas
    }
    if (rep.statut < 200 || rep.statut >= 300) {
      const detail = objet(json?.error)?.message ?? json?.message ?? rep.corps;
      throw new ErreurIA('api', propre(`HTTP ${rep.statut} : ${String(detail).slice(0, 1000)}`), { modele, dureeMs });
    }
    if (!json) throw new ErreurIA('sortie', propre(`Réponse illisible : ${rep.corps.slice(0, 300)}`), { modele, dureeMs });

    const choix = objet(Array.isArray(json.choices) ? json.choices[0] : undefined);
    const arret = choix?.finish_reason;
    const partiel = {
      fournisseur: o.nom,
      modele: typeof json.model === 'string' && json.model ? json.model : modele,
      tokens: lireUsage(json.usage),
      dureeMs,
      dureeApiMs: dureeMs,
      details: { usage: json.usage ?? null, arret },
    };
    if (!objet(json.usage)) throw new ErreurIA('sortie', `« ${o.nom} » ne donne pas le nombre de tokens (usage absent)`, partiel);
    if (arret === 'length') throw new ErreurIA('sortie', `Réponse coupée à ${o.sortieMax} tokens (sortieMax), réflexion comprise`, partiel);
    const contenu = objet(choix?.message)?.content;
    // Certains serveurs laissent la réflexion du modèle en tête du texte.
    const texte = typeof contenu === 'string' ? contenu.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '') : '';
    if (!texte.trim()) throw new ErreurIA('sortie', `Réponse vide (fin : ${String(arret ?? 'inconnue')})`, partiel);
    return { ...partiel, texte };
  }
}
