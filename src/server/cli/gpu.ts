/**
 * Verrou GPU (L2-02), outil d'essai :
 *   node dist/server/cli/gpu.js etat                 qui tient la carte, mémoire vidéo libre
 *   node dist/server/cli/gpu.js occuper <secondes>   tient le verrou, comme un travail GPU
 */
import { lireMemoireLibre } from '../gpu/memoire.js';
import { detenteur, utiliserGpu } from '../gpu/verrou.js';

const [action, valeur] = process.argv.slice(2);
const secondes = Number(valeur);

try {
  if (action === 'etat') {
    console.log(`Carte graphique : ${(await detenteur()) ?? 'libre (aucun travail de Nestor)'}`);
    console.log(`Mémoire vidéo libre : ${await lireMemoireLibre()} Mio`);
  } else if (action === 'occuper' && Number.isInteger(secondes) && secondes > 0 && secondes <= 600) {
    await utiliserGpu({ libelle: `essai « gpu occuper ${secondes} »` }, () => new Promise((r) => setTimeout(r, secondes * 1000)));
  } else {
    console.log('Usage : gpu etat | occuper <secondes (1 à 600)>');
    process.exitCode = 2;
  }
} catch (e) {
  console.log(`ERREUR ${(e as Error).message}`);
  process.exitCode = 1;
}
