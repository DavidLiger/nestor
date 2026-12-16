import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { arreterArbre, lancer, resoudreExecutable } from './executable.js';
import { ErreurIA, tokensVides, type DemandeIA, type FournisseurIA, type ReponseIA, type TokensIA } from './types.js';

export const SYSTEME_PAR_DEFAUT =
  "Tu es l'IA de Nestor. Tu n'as aucun outil : tu reçois un texte et tu rends un texte. " +
  'Réponds uniquement à partir du texte fourni.';

export interface OptionsClaudeCli {
  /** Dossier des données de Nestor (prompts système, dossier neutre). */
  donnees: string;
  modeleParDefaut: string;
  delaiMs: number;
  /** Programme à lancer : « claude » (cherché dans le PATH) ou un chemin. */
  executable?: string;
  /** Arguments placés avant ceux de claude (tests : script du faux claude). */
  argsAvant?: string[];
  systemeParDefaut?: string;
  /** Dossier de lancement. Par défaut <donnees>/ia/neutre, toujours vide. */
  dossierNeutre?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Options de claude -p (vérifiées sur Claude Code 2.1.348) :
 * --tools "" (aucun outil intégré), --strict-mcp-config (aucun serveur MCP),
 * --safe-mode (ni CLAUDE.md, ni hooks, ni skills, ni plugins), --no-session-persistence
 * (aucune session écrite), --max-turns 1, prompt système remplacé par --system-prompt-file.
 * stream-json + --verbose donne le message d'initialisation (liste des outils), contrôlée à chaque appel.
 */
export function argumentsClaude(modele: string, fichierSysteme: string): string[] {
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--tools', '',
    '--strict-mcp-config',
    '--safe-mode',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--max-turns', '1',
    '--model', modele,
    '--system-prompt-file', fichierSysteme,
  ];
}

/** Liste (chemin, taille, date) du dossier, pour prouver qu'il n'a pas changé. */
export function instantane(dossier: string): string {
  const lignes: string[] = [];
  const parcourir = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      const s = fs.statSync(p);
      lignes.push(`${path.relative(dossier, p)}|${e.isDirectory() ? 'd' : s.size}|${s.mtimeMs}`);
      if (e.isDirectory()) parcourir(p);
    }
  };
  parcourir(dossier);
  return lignes.join('\n');
}

const nombre = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function lireTokens(usage: unknown): TokensIA {
  if (!usage || typeof usage !== 'object') return tokensVides();
  const u = usage as Record<string, unknown>;
  const t = {
    entree: nombre(u.input_tokens),
    cacheCreation: nombre(u.cache_creation_input_tokens),
    cacheLecture: nombre(u.cache_read_input_tokens),
    sortie: nombre(u.output_tokens),
  };
  return { ...t, totalEntree: t.entree + t.cacheCreation + t.cacheLecture };
}

export class FournisseurClaudeCli implements FournisseurIA {
  readonly nom = 'claude-cli';
  readonly dossierNeutre: string;
  private readonly dossierSystemes: string;

  constructor(private readonly options: OptionsClaudeCli) {
    this.dossierNeutre = options.dossierNeutre ?? path.join(options.donnees, 'ia', 'neutre');
    this.dossierSystemes = path.join(options.donnees, 'ia', 'systemes');
  }

  /** Prompt système écrit une fois par contenu, hors du dossier neutre. */
  private fichierSysteme(texte: string): string {
    fs.mkdirSync(this.dossierSystemes, { recursive: true });
    const fichier = path.join(this.dossierSystemes, createHash('sha256').update(texte).digest('hex').slice(0, 16) + '.txt');
    if (!fs.existsSync(fichier)) fs.writeFileSync(fichier, texte, 'utf8');
    return fichier;
  }

  private environnement(): NodeJS.ProcessEnv {
    const env = { ...(this.options.env ?? process.env) };
    // Abonnement de David : jamais de clé API, même si une variable traîne.
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    delete env.CLAUDECODE;
    env.NO_COLOR = '1';
    return env;
  }

  appeler(demande: DemandeIA): Promise<ReponseIA> {
    const modeleDemande = demande.modele ?? this.options.modeleParDefaut;
    const delaiMs = demande.delaiMs ?? this.options.delaiMs;
    const env = this.environnement();
    const nomExe = this.options.executable ?? 'claude';
    const executable = resoudreExecutable(nomExe, env);
    if (!executable) return Promise.reject(new ErreurIA('executable', `Programme introuvable : ${nomExe}`, { modele: modeleDemande }));

    fs.mkdirSync(this.dossierNeutre, { recursive: true });
    const avant = instantane(this.dossierNeutre);
    const args = [
      ...(this.options.argsAvant ?? []),
      ...argumentsClaude(modeleDemande, this.fichierSysteme(demande.systeme ?? this.options.systemeParDefaut ?? SYSTEME_PAR_DEFAUT)),
    ];
    const debut = Date.now();

    return new Promise<ReponseIA>((resoudre, rejeter) => {
      let fini = false;
      let modele = modeleDemande;
      let tampon = '';
      let erreurs = '';
      let resultat: Record<string, unknown> | undefined;
      let refus: ErreurIA | undefined;
      let init: Record<string, unknown> = {};

      let enfant: ReturnType<typeof lancer>;
      try {
        enfant = lancer(executable, args, { cwd: this.dossierNeutre, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      } catch (err) {
        return rejeter(new ErreurIA('executable', (err as Error).message, { modele }));
      }

      const terminer = (err: ErreurIA | undefined, rep?: ReponseIA) => {
        if (fini) return;
        fini = true;
        clearTimeout(minuteur);
        if (err) rejeter(err);
        else resoudre(rep!);
      };

      const minuteur = setTimeout(() => {
        arreterArbre(enfant);
        terminer(new ErreurIA('delai', `Délai dépassé (${Math.round(delaiMs / 1000)} s)`, { modele, dureeMs: Date.now() - debut, details: init }));
      }, delaiMs);

      const traiterLigne = (ligne: string) => {
        if (!ligne.trim()) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(ligne);
        } catch {
          return; // ligne non JSON (avertissement) : ignorée
        }
        if (msg.type === 'system' && msg.subtype === 'init') {
          if (typeof msg.model === 'string') modele = msg.model;
          const outils = Array.isArray(msg.tools) ? msg.tools : [];
          const mcp = Array.isArray(msg.mcp_servers) ? msg.mcp_servers : [];
          init = { outils, mcp, cwd: msg.cwd, versionClaudeCode: msg.claude_code_version };
          if (outils.length || mcp.length) {
            refus = new ErreurIA('outils', `Outils exposés, appel refusé : ${JSON.stringify({ outils, mcp })}`, { modele, details: init });
            arreterArbre(enfant);
          }
        } else if (msg.type === 'result') {
          resultat = msg;
        }
      };

      enfant.stdout!.setEncoding('utf8');
      enfant.stdout!.on('data', (morceau: string) => {
        tampon += morceau;
        let i: number;
        while ((i = tampon.indexOf('\n')) >= 0) {
          traiterLigne(tampon.slice(0, i));
          tampon = tampon.slice(i + 1);
        }
      });
      enfant.stderr!.setEncoding('utf8');
      enfant.stderr!.on('data', (morceau: string) => {
        if (erreurs.length < 4000) erreurs += morceau;
      });
      enfant.stdin!.on('error', () => {}); // processus déjà fermé : l'erreur remonte par « close »
      enfant.on('error', (err) => terminer(new ErreurIA('executable', `Lancement impossible : ${err.message}`, { modele })));

      enfant.on('close', (code) => {
        traiterLigne(tampon);
        const dureeMs = Date.now() - debut;
        if (refus) return terminer(refus);
        let apres: string;
        try {
          apres = instantane(this.dossierNeutre);
        } catch {
          apres = '(illisible)';
        }
        if (apres !== avant) {
          return terminer(new ErreurIA('fichiers', `Le dossier neutre a changé pendant l'appel :\n${apres}`, { modele, dureeMs, details: init }));
        }
        if (!init.outils) {
          return terminer(new ErreurIA('sortie', `Message d'initialisation absent (code ${code}) : ${erreurs.trim() || '(stderr vide)'}`, { modele, dureeMs }));
        }
        if (!resultat) {
          const detail = erreurs.trim() || '(stderr vide)';
          return terminer(new ErreurIA('sortie', `Aucun résultat (code ${code}) : ${detail}`, { modele, dureeMs }));
        }
        const r = resultat;
        const partiel = {
          fournisseur: this.nom,
          modele,
          tokens: lireTokens(r.usage),
          dureeMs,
          dureeApiMs: nombre(r.duration_api_ms),
          coutUsd: nombre(r.total_cost_usd),
          details: { ...init, modelUsage: r.modelUsage, numTurns: r.num_turns, permissionDenials: r.permission_denials },
        };
        if (r.is_error === true || r.subtype !== 'success' || typeof r.result !== 'string') {
          const motif = [r.api_error_type, r.terminal_reason, r.subtype].filter(Boolean).join(' / ');
          return terminer(new ErreurIA('api', `${motif} : ${String(r.result ?? '')}`.trim(), partiel));
        }
        terminer(undefined, { ...partiel, texte: r.result });
      });

      enfant.stdin!.end(demande.consigne, 'utf8');
    });
  }
}
