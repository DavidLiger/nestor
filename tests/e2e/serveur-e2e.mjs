// Lance le serveur construit (dist/) sur un dossier de données temporaire, avec un mot de passe de test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const donnees = path.join(os.tmpdir(), 'nestor-e2e');
fs.rmSync(donnees, { recursive: true, force: true });
process.env.NESTOR_DONNEES = donnees;

const { ecrireCleConfig } = await import('../../dist/server/config.js');
const { hacherMotDePasse } = await import('../../dist/server/motdepasse.js');
ecrireCleConfig(donnees, 'port', 4318);
ecrireCleConfig(donnees, 'motDePasse', await hacherMotDePasse('mot-de-passe-e2e'));

// Un projet suivi et deux lots qui attendent une décision, pour l'Accueil.
const projet = path.join(donnees, 'projet-essai');
const fichiers = {
  'projet.yaml': [
    'nom: Projet de test',
    'capacites: { interface: aucune, donnees: aucune, plateformes: [windows], livraison: aucune, cibles: [node], taille: petite }',
    'profils: [essai]',
    'ia:',
    '  plan: { fournisseur: claude-cli, modele: sonnet }',
    '  code: { fournisseur: claude-cli, modele: sonnet }',
  ],
  'modules.yaml': [
    'modules:',
    '  - id: M',
    '    titre: Module de test',
  ],
  'plan.yaml': [
    'phases:',
    "  - id: '1'",
    '    titre: Socle',
    '    lots:',
    '      - { id: L-01, titre: Premier lot, module: M, etat: valide }',
    '      - { id: L-02, titre: Second lot, module: M, etat: a-venir }',
    '      - { id: L-03, titre: Troisieme lot, module: M, etat: a-venir }',
  ],
  'CONSTITUTION.md': ['# Constitution', '', '- Projet de test.'],
};
fs.mkdirSync(path.join(projet, '.nestor'), { recursive: true });
for (const [nom, lignes] of Object.entries(fichiers)) fs.writeFileSync(path.join(projet, '.nestor', nom), lignes.join('\n') + '\n');
ecrireCleConfig(donnees, 'projets', [{ id: 'essai', dossier: projet, forge: 'github' }]);
fs.mkdirSync(path.join(donnees, 'supervision'), { recursive: true });
fs.writeFileSync(path.join(donnees, 'supervision', 'essai.json'), JSON.stringify({ lot: 'L-01', le: Date.now(), ecarts: [], nonControle: [] }));

const { FileTaches } = await import('../../dist/server/moteur/file.js');
const file = new FileTaches(donnees);
for (const [lot, etape] of [['L-02', 'bloque'], ['L-03', 'valider-lot']]) {
  const id = file.ajouter('lot', 'preparer', { projet: 'essai', lot, demande: 'x' });
  file.ouvrirPassage(id, etape, 'attente', 'attente');
}
file.fermer();

await import('../../dist/server/index.js');
