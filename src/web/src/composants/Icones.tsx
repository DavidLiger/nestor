/** Icônes SVG des onglets (dessins de la maquette). */
import type { ReactNode } from 'react';

export type NomIcone = 'accueil' | 'conception' | 'plan' | 'lot' | 'architecture' | 'livraison' | 'documents';

const DESSINS: Record<NomIcone, ReactNode> = {
  accueil: <path d="M3 10 L10 4 L17 10 V17 H12 V12 H8 V17 H3 Z" />,
  conception: (
    <>
      <path d="M4 16 V13 L13 4 L16 7 L7 16 Z" />
      <path d="M11 6 L14 9" />
    </>
  ),
  plan: (
    <>
      <path d="M7 6 H17 M7 10 H17 M7 14 H17" />
      <circle cx="4" cy="6" r="1" />
      <circle cx="4" cy="10" r="1" />
      <circle cx="4" cy="14" r="1" />
    </>
  ),
  lot: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M8.5 7 L13 10 L8.5 13 Z" />
    </>
  ),
  architecture: (
    <>
      <circle cx="5" cy="5" r="2" />
      <circle cx="15" cy="5" r="2" />
      <circle cx="10" cy="15" r="2" />
      <path d="M6.5 6.5 L9 13 M13.5 6.5 L11 13" />
    </>
  ),
  livraison: <path d="M5 15 L15 5 M8 5 H15 V12" />,
  documents: (
    <>
      <path d="M5 3 H12 L15 6 V17 H5 Z" />
      <path d="M12 3 V6 H15 M7.5 10 H12.5 M7.5 13 H12.5" />
    </>
  ),
};

export function Icone({ nom, taille = 16 }: { nom: NomIcone; taille?: number }) {
  return (
    <svg
      width={taille}
      height={taille}
      viewBox="0 0 20 20"
      aria-hidden="true"
      style={{
        flexShrink: 0,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }}
    >
      {DESSINS[nom]}
    </svg>
  );
}

export function IconeRecherche({ taille = 16 }: { taille?: number }) {
  return (
    <svg
      width={taille}
      height={taille}
      viewBox="0 0 20 20"
      aria-hidden="true"
      style={{
        flexShrink: 0,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }}
    >
      <circle cx="9" cy="9" r="5" />
      <path d="M13 13 L17 17" />
    </svg>
  );
}
