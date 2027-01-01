/** Onglet, projet et lot choisis, gardés pour la durée de l'onglet du navigateur (rechargement compris). */
import type { IdOnglet } from './composants/Onglets';

export interface Vue {
  onglet: IdOnglet;
  projet: string;
  lot: string | null;
  /** Fiche ouverte dans l'onglet Plan (« projet/lot »). */
  fiche: string | null;
}

const CLE = 'nestor.vue';
const PAR_DEFAUT: Vue = { onglet: 'accueil', projet: 'tous', lot: null, fiche: null };

export function lireVue(): Vue {
  try {
    const v = JSON.parse(sessionStorage.getItem(CLE) ?? '{}') as Partial<Vue>;
    return { ...PAR_DEFAUT, ...v };
  } catch {
    return PAR_DEFAUT;
  }
}

export function garderVue(v: Vue): void {
  try {
    sessionStorage.setItem(CLE, JSON.stringify(v));
  } catch {
    // stockage indisponible : le choix ne survit pas au rechargement
  }
}
