/** Barre d'onglets : icône, compteur éventuel ; Accueil, Plan et Lot en cours cliquables, les autres grisés. */
import { Icone, type NomIcone } from './Icones';

export type IdOnglet = 'accueil' | 'conception' | 'plan' | 'lot' | 'architecture' | 'livraison' | 'documents';

interface Definition {
  id: IdOnglet;
  titre: string;
  icone: NomIcone;
  actif: boolean;
}

export const ONGLETS: Definition[] = [
  { id: 'accueil', titre: 'Accueil', icone: 'accueil', actif: true },
  { id: 'conception', titre: 'Conception', icone: 'conception', actif: false },
  { id: 'plan', titre: 'Plan', icone: 'plan', actif: true },
  { id: 'lot', titre: 'Lot en cours', icone: 'lot', actif: true },
  { id: 'architecture', titre: 'Architecture', icone: 'architecture', actif: false },
  { id: 'livraison', titre: 'Livraison', icone: 'livraison', actif: false },
  { id: 'documents', titre: 'Documents', icone: 'documents', actif: false },
];

interface Props {
  courant: IdOnglet;
  onChoisir: (id: IdOnglet) => void;
  /** Compteur par onglet, seulement quand le serveur fournit la valeur. */
  compteurs?: Partial<Record<IdOnglet, number>>;
  /** Onglets avec une pastille (une attente existe). */
  pastilles?: Partial<Record<IdOnglet, boolean>>;
}

export function Onglets({ courant, onChoisir, compteurs = {}, pastilles = {} }: Props) {
  return (
    <nav
      aria-label="Onglets"
      className="flex flex-wrap gap-0.5 border-b bg-white px-5"
      style={{ borderColor: '#E6E1D6' }}
    >
      {ONGLETS.map((o) => {
        const actif = o.id === courant;
        const n = compteurs[o.id];
        return (
          <button
            key={o.id}
            type="button"
            disabled={!o.actif}
            aria-current={actif ? 'page' : undefined}
            onClick={() => o.actif && onChoisir(o.id)}
            className="flex items-center gap-2 bg-transparent text-sm"
            style={{
              padding: '13px 14px 11px',
              fontFamily: 'inherit',
              border: 'none',
              borderBottom: `3px solid ${actif ? '#C9962E' : 'transparent'}`,
              color: actif ? '#1E2A44' : '#555D6B',
              fontWeight: actif ? 600 : 500,
              opacity: o.actif ? 1 : 0.45,
              cursor: o.actif ? 'pointer' : 'not-allowed',
            }}
          >
            <Icone nom={o.icone} />
            {o.titre}
            {n !== undefined && (
              <span
                style={{ padding: '0 7px', borderRadius: 9, background: '#FDF0E1', color: '#9A4A0B', fontSize: 12, fontWeight: 700 }}
              >
                {n}
              </span>
            )}
            {pastilles[o.id] && (
              <span
                role="img"
                aria-label="attente"
                style={{ width: 8, height: 8, borderRadius: 4, background: '#B45309', display: 'inline-block' }}
              />
            )}
          </button>
        );
      })}
    </nav>
  );
}
