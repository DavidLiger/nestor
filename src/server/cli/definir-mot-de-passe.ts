import { dossierDonnees } from '../chemins.js';
import { cheminConfig, ecrireCleConfig } from '../config.js';
import { hacherMotDePasse } from '../motdepasse.js';

/** Saisie masquée dans la console. */
function saisir(question: string): Promise<string> {
  return new Promise((resoudre) => {
    process.stdout.write(question);
    const entree = process.stdin;
    entree.setRawMode?.(true);
    entree.resume();
    entree.setEncoding('utf8');
    let valeur = '';
    const lire = (morceau: string) => {
      for (const car of morceau) {
        if (car === '\r' || car === '\n') {
          entree.off('data', lire);
          entree.setRawMode?.(false);
          entree.pause();
          process.stdout.write('\n');
          return resoudre(valeur);
        }
        if (car === '\u0003') process.exit(130);
        if (car === '\u0008' || car === '\u007f') valeur = valeur.slice(0, -1);
        else valeur += car;
      }
    };
    entree.on('data', lire);
  });
}

const donnees = dossierDonnees();
const premier = await saisir('Nouveau mot de passe de Nestor (12 caractères minimum) : ');
if (premier.length < 12) {
  console.error('Trop court : 12 caractères minimum. Rien n\'a été modifié.');
  process.exit(1);
}
const second = await saisir('Confirmer : ');
if (premier !== second) {
  console.error('Les deux saisies diffèrent. Rien n\'a été modifié.');
  process.exit(1);
}
ecrireCleConfig(donnees, 'motDePasse', await hacherMotDePasse(premier));
console.log(`Mot de passe enregistré (haché) dans ${cheminConfig(donnees)}`);
