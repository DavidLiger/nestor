/** Barre du haut : mascotte, sélecteur de projet, recherche inactive, état de Nestor, « À faire pour moi ». */
import { phraseEtat, type Donnees } from '../donnees';
import { IconeRecherche } from './Icones';
import { Mascotte } from './Mascotte';

interface Props {
  donnees: Donnees;
  projet: string;
  onProjet: (id: string) => void;
  onDeconnexion: () => void;
  onAFaire: () => void;
}

export function BarreHaut({ donnees, projet, onProjet, onDeconnexion, onAFaire }: Props) {
  const travaille = !!donnees.etat && !donnees.etat.auRepos && !!donnees.etat.travail;
  return (
    <header
      className="flex flex-wrap items-center gap-4"
      style={{ padding: '10px 24px', background: '#1E2A44', color: '#F7F5F0' }}
    >
      <div className="flex items-center gap-2.5" style={{ color: '#FFFFFF' }}>
        <Mascotte taille={38} />
        <span className="flex flex-col">
          <h1 className="m-0 font-titre" style={{ fontWeight: 700, fontSize: 20, letterSpacing: '0.01em' }}>
            Nestor
          </h1>
          <span style={{ fontSize: 11, color: '#C9CED9' }}>ton majordome de dev</span>
        </span>
      </div>

      <label
        className="flex items-center gap-2"
        style={{ padding: '4px 4px 4px 12px', borderRadius: 20, background: '#2A3858', fontSize: 13, color: '#C9CED9' }}
      >
        Projet
        <select
          value={projet}
          onChange={(e) => onProjet(e.target.value)}
          style={{
            padding: '6px 10px',
            borderRadius: 16,
            border: 'none',
            background: '#F7F5F0',
            color: '#1C1F26',
            fontSize: 14,
            fontWeight: 600,
            fontFamily: 'inherit',
          }}
        >
          <option value="tous">Tous les projets</option>
          {donnees.projets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nom}
            </option>
          ))}
        </select>
      </label>

      <label
        className="flex items-center gap-2.5"
        style={{
          flex: '1 1 280px',
          maxWidth: 520,
          padding: '9px 14px',
          borderRadius: 10,
          background: '#2A3858',
          color: '#C9CED9',
          opacity: 0.7,
        }}
      >
        <IconeRecherche />
        <input
          type="search"
          disabled
          aria-label="Recherche globale"
          placeholder="Chercher un lot, une décision, un document…"
          style={{
            flex: '1 1 auto',
            minWidth: 0,
            border: 'none',
            background: 'transparent',
            color: '#FFFFFF',
            fontSize: 14,
            fontFamily: 'inherit',
            outline: 'none',
          }}
        />
        <span style={{ padding: '2px 7px', borderRadius: 6, border: '1px solid #4A5878', fontSize: 11, color: '#7A859C' }}>
          Ctrl K
        </span>
      </label>

      <div style={{ flexGrow: 1 }} />

      <span
        role="status"
        className="flex items-center gap-2"
        style={{ padding: '7px 12px', borderRadius: 20, background: '#2A3858', fontSize: 13, color: '#E6E9F0' }}
      >
        <span
          aria-hidden="true"
          style={{ width: 8, height: 8, borderRadius: 4, background: travaille ? '#4ADE80' : '#8A93A6' }}
        />
        {phraseEtat(donnees.etat)}
      </span>

      <button
        type="button"
        onClick={onAFaire}
        className="flex items-center gap-2"
        style={{
          padding: '9px 14px',
          borderRadius: 10,
          border: 'none',
          background: '#C9962E',
          color: '#1C1F26',
          fontSize: 14,
          fontWeight: 700,
          fontFamily: 'inherit',
        }}
      >
        À faire pour moi
        <span style={{ padding: '0 8px', borderRadius: 10, background: '#1E2A44', color: '#FFFFFF', fontSize: 13 }}>
          {donnees.attentes.length + (donnees.etat?.gpuMemoire ?? 0)}
        </span>
      </button>

      <button
        type="button"
        onClick={onDeconnexion}
        style={{
          padding: '6px 12px',
          borderRadius: 10,
          border: '1px solid #4A5878',
          background: 'transparent',
          color: '#C9CED9',
          fontSize: 13,
          fontFamily: 'inherit',
        }}
      >
        Se déconnecter
      </button>
    </header>
  );
}
