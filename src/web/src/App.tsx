import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useDonnees } from './donnees';
import { BarreHaut } from './composants/BarreHaut';
import { ColonneWidgets } from './composants/ColonneWidgets';
import { Mascotte } from './composants/Mascotte';
import { Onglets, type IdOnglet } from './composants/Onglets';
import { ZoneVide } from './composants/ZoneVide';
import { LotEnCours } from './pages/LotEnCours';

const ZONES: Partial<Record<IdOnglet, { titre: string; lot: string }>> = {
  accueil: { titre: 'Accueil', lot: 'L1-07b2' },
  plan: { titre: 'Plan', lot: 'L1-07d' },
};

/** Date de construction de l'interface (vite.config.ts) : une nouvelle version publiée se voit ici. */
const CONSTRUCTION = new Date(__CONSTRUCTION__).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

/** Cadre de l'interface, affiché une fois connecté. */
function Cadre({ onDeconnexion }: { onDeconnexion: () => void }) {
  const donnees = useDonnees();
  const [onglet, setOnglet] = useState<IdOnglet>('accueil');
  const [projet, setProjet] = useState('tous');
  const zone = ZONES[onglet] ?? ZONES.accueil!;

  useEffect(() => {
    if (donnees.nonConnecte) onDeconnexion();
  }, [donnees.nonConnecte, onDeconnexion]);

  // Projet choisi disparu : retour à « Tous les projets ».
  const projetValide = projet === 'tous' || donnees.projets.some((p) => p.id === projet) ? projet : 'tous';

  return (
    <div className="flex min-h-dvh flex-col">
      <BarreHaut donnees={donnees} projet={projetValide} onProjet={setProjet} onDeconnexion={onDeconnexion} />
      <Onglets courant={onglet} onChoisir={setOnglet} pastilles={{ lot: donnees.attentes.length > 0 }} />
      <main
        className="mx-auto box-border flex w-full flex-wrap items-start"
        style={{ maxWidth: 1360, padding: '28px 24px', gap: 24 }}
      >
        {onglet === 'lot' ? (
          <LotEnCours projet={projetValide} tic={donnees.tic} onNonConnecte={onDeconnexion} />
        ) : (
          <>
            <div className="flex min-w-0 flex-col" style={{ flex: '999 1 640px', gap: 22 }}>
              <ZoneVide titre={zone.titre} lot={zone.lot} />
            </div>
            <ColonneWidgets />
          </>
        )}
      </main>
      <footer className="text-center" style={{ padding: '0 24px 20px', fontSize: 12, color: '#8A93A6' }}>
        Interface construite le {CONSTRUCTION}
      </footer>
    </div>
  );
}

export function App() {
  const [connecte, setConnecte] = useState<boolean | null>(null);
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState('');

  const verifier = useCallback(async () => {
    try {
      const rep = await fetch('/api/projets');
      setConnecte(rep.status !== 401);
    } catch {
      setErreur('Serveur Nestor injoignable.');
    }
  }, []);

  useEffect(() => {
    void verifier();
  }, [verifier]);

  async function seConnecter(e: FormEvent) {
    e.preventDefault();
    setErreur('');
    const rep = await fetch('/api/connexion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ motDePasse }),
    });
    if (!rep.ok) {
      const corps = await rep.json().catch(() => ({}));
      return setErreur(corps.erreur ?? 'Connexion refusée.');
    }
    setMotDePasse('');
    await verifier();
  }

  const seDeconnecter = useCallback(async () => {
    await fetch('/api/deconnexion', { method: 'POST' });
    setConnecte(false);
  }, []);

  if (connecte) return <Cadre onDeconnexion={seDeconnecter} />;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 p-6">
      <header className="flex items-center gap-3">
        <Mascotte taille={48} />
        <h1 className="m-0 text-3xl font-semibold tracking-tight">Nestor</h1>
      </header>

      {connecte === false && (
        <form onSubmit={seConnecter} className="carte">
          <label htmlFor="mdp" className="text-sm" style={{ color: '#555D6B' }}>
            Mot de passe
          </label>
          <input
            id="mdp"
            type="password"
            autoComplete="current-password"
            value={motDePasse}
            onChange={(e) => setMotDePasse(e.target.value)}
            className="rounded-md px-3 py-2 outline-none"
            style={{ border: '1px solid #D6CFBF', background: '#FBFAF6' }}
          />
          <button
            type="submit"
            className="rounded-md px-3 py-2 font-medium"
            style={{ background: '#C9962E', color: '#1C1F26', border: 'none' }}
          >
            Se connecter
          </button>
        </form>
      )}

      {erreur && (
        <p role="alert" className="rounded-md px-3 py-2 text-sm" style={{ background: '#FDECEA', color: '#B42318' }}>
          {erreur}
        </p>
      )}
    </main>
  );
}
