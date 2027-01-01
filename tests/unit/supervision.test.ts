import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  controlesPlan, enregistrerEcarts, extraireEcartsOuverts, extraireRegles, lireReponseSupervision, nestorDe, texteRelais, trancherEcart,
} from '../../src/server/lots/supervision.js';
import { lirePlanMaitre, trouverLot } from '../../src/server/projets/formats.js';
import { genererPlanMd, raisonBlocageEcart } from '../../src/server/projets/plan-maitre.js';

const temporaires: string[] = [];
afterAll(() => {
  for (const d of temporaires) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const g = (d: string, ...a: string[]) => execFileSync('git', a, { cwd: d, encoding: 'utf8' }).trim();

const PLAN = `phases:
  - id: '1'
    titre: Essai
    lots:
      - { id: L-01, titre: Premier, module: M, type: nouveau, etat: valide, contenu: "Option --a et ligne dans le README" }
      - { id: L-02, titre: Suivant, module: M, type: nouveau, etat: a-venir, contenu: Suite }
`;

function projet(maitre = false) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nestor-sup-'));
  temporaires.push(d);
  fs.mkdirSync(path.join(d, '.nestor'));
  const ecrire = (n: string, t: string) => fs.writeFileSync(path.join(d, '.nestor', n), t);
  ecrire('projet.yaml', `nom: Essai\n${maitre ? 'plan_maitre: PLAN-LOTS.md\n' : ''}capacites: { interface: aucune, donnees: aucune, plateformes: [windows], livraison: aucune, cibles: [node], taille: petite }\nprofils: [typescript]\nia:\n  code: { fournisseur: claude-cli, modele: sonnet }\n`);
  ecrire('modules.yaml', 'modules:\n  - { id: M, titre: Module }\n');
  ecrire('CONSTITUTION.md', '# C\n');
  ecrire('plan.yaml', PLAN);
  ecrire('PLAN.md', genererPlanMd(lirePlanMaitre(PLAN), 'Essai'));
  g(d, 'init', '-q', '-b', 'main');
  for (const [k, v] of Object.entries({ 'core.autocrlf': 'false', 'commit.gpgsign': 'false', 'user.name': 'T', 'user.email': 't@t' })) g(d, 'config', k, v);
  g(d, 'add', '-A');
  g(d, 'commit', '-q', '-m', 'base');
  return d;
}

const REPONSE = `ecarts:
  - texte: Le README ne décrit pas --a
    preuve: "contenu : ligne dans le README"
    lots: [L-02, INCONNU]
    proposition: { lot: L-02, champ: contenu, apres: "Suite et ligne --a dans le README" }
  - texte: La ligne du README reste à faire
    proposition:
      nouveau_lot: { id: L-03, titre: README, module: M, phase: '1', contenu: Ajouter la ligne }
  - texte: Proposition interdite
    proposition: { lot: L-02, champ: etat, apres: valide }
`;

const plan = (d: string) => nestorDe(d).plan;
const constats = (d: string) => {
  const r = lireReponseSupervision(REPONSE, nestorDe(d));
  if (!r.ok) throw new Error(r.problemes.join());
  return r.constats;
};

describe('supervision', { timeout: 60_000 }, () => {
  it('propositions contrôlées : état interdit écarté, lot inconnu retiré, « avant » relevé par Nestor', () => {
    const c = constats(projet());
    expect(c[0]).toMatchObject({ lots: ['L-02'], proposition: { avant: 'Suite' } });
    expect(c[2].proposition).toBeUndefined();
    expect(c[2].texte).toContain('proposition écartée');
    expect(lireReponseSupervision('n importe quoi', nestorDe(projet())).ok).toBe(false);
  });

  it('écart planté : enregistré, bloque le lot, puis le plan change à l’acceptation', () => {
    const d = projet();
    const e = enregistrerEcarts(d, 'L-01', constats(d), '2027-01-01');
    expect(e.map((x) => x.id)).toEqual(['E-L-01-1', 'E-L-01-2', 'E-L-01-3']);
    expect(raisonBlocageEcart(plan(d), 'L-02')).toContain('E-L-01-1');
    expect(fs.readFileSync(path.join(d, '.nestor', 'PLAN.md'), 'utf8')).toContain('## Registre des écarts');
    // Relancée : les écarts encore ouverts du lot sont remplacés, pas doublés.
    enregistrerEcarts(d, 'L-01', constats(d), '2027-01-01');
    expect(plan(d).ecarts).toHaveLength(3);

    trancherEcart(d, { id: 'E-L-01-1', accepte: true, motif: '' });
    expect(trouverLot(plan(d), 'L-02')!.contenu).toBe('Suite et ligne --a dans le README');
    expect(raisonBlocageEcart(plan(d), 'L-02')).toBeUndefined();
    trancherEcart(d, { id: 'E-L-01-2', accepte: true, motif: '' });
    expect(trouverLot(plan(d), 'L-03')).toMatchObject({ etat: 'a-venir', module: 'M' });
    expect(() => trancherEcart(d, { id: 'E-L-01-3', accepte: false, motif: '' })).toThrow('motif');
    trancherEcart(d, { id: 'E-L-01-3', accepte: false, motif: 'sans objet' });
    expect(() => trancherEcart(d, { id: 'E-L-01-3', accepte: true, motif: '' })).toThrow('déjà tranché');
  });

  it('proposition périmée refusée ; document maître externe : rien n’est écrit', () => {
    const d = projet();
    enregistrerEcarts(d, 'L-01', constats(d), '2027-01-01');
    const f = path.join(d, '.nestor', 'plan.yaml');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('contenu: Suite }', 'contenu: Autre }'));
    expect(() => trancherEcart(d, { id: 'E-L-01-1', accepte: true, motif: '' })).toThrow('a changé');

    const x = projet(true);
    const avant = fs.readFileSync(path.join(x, '.nestor', 'plan.yaml'), 'utf8');
    expect(enregistrerEcarts(x, 'L-01', constats(x), '2027-01-01')).toHaveLength(3);
    expect(fs.readFileSync(path.join(x, '.nestor', 'plan.yaml'), 'utf8')).toBe(avant);
  });

  it('contrôles : PLAN.md désaccordé et commit introuvable', async () => {
    const d = projet();
    expect((await controlesPlan(d, 'L-01')).ecarts).toEqual([]);
    const f = path.join(d, '.nestor', 'plan.yaml');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('etat: valide,', 'etat: valide, commit: abcdef1,'));
    const e = (await controlesPlan(d, 'L-01')).ecarts.join(' | ');
    expect(e).toContain('PLAN.md');
    expect(e).toContain('abcdef1 introuvable');
  });

  it('relais : règles recopiées à l’identique, hashes de code et de plan distincts', async () => {
    const regles = extraireRegles('# T\n\n## Règles de transmission — Supervision (x)\n\n1. **Une.** texte\n2. deux\n\n## Suite\n\nautre\n')!;
    expect(regles).toBe('## Règles de transmission — Supervision (x)\n\n1. **Une.** texte\n2. deux');
    const d = projet();
    const code = g(d, 'rev-parse', '--short=7', 'HEAD');
    g(d, 'commit', '-q', '--allow-empty', '-m', `L-01 : plan, commit ${code}`);
    const p = lirePlanMaitre(PLAN.replace('etat: valide,', `etat: valide, commit: "${code}",`));
    const t = await texteRelais(d, p, 'Essai', undefined, null, regles);
    expect(t).toContain(regles);
    expect(t).toContain(`- L-01 : code \`${code}\`, plan \`${g(d, 'rev-parse', '--short', 'HEAD')}\``);
    expect(t).toContain('L-02 — Suivant');
    const maitre = '## Écarts ouverts\n\n| Date | Écart | Décision | État |\n|---|---|---|---|\n| a | x | y | décidé |\n| b | z | w | à valider |\n';
    expect(await texteRelais(d, p, 'Essai', 'PLAN-LOTS.md', null, regles, extraireEcartsOuverts(maitre))).toContain('| b | z | w | à valider |');
    expect(extraireEcartsOuverts(maitre)).toHaveLength(1);
  });
});
