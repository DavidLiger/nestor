import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useDonnees } from './donnees';
import { BarreHaut } from './composants/BarreHaut';
import { Mascotte } from './composants/Mascotte';
import { Onglets, type IdOnglet } from './composants/Onglets';
import { Accueil } from './pages/Accueil';
import { Fiche } from './pages/Fiche';
import { LotEnCours } from './pages/LotEnCours';
import { Plan } from './pages/Plan';
import { useVersionEnAttente } from './saisie';
import { garderVue, lireVue } from './vue';

/** Date de construction de l'interface (vite.config.ts) : une nouvelle version publiée se voit ici. */
const CONSTRUCTION = new Date(__CONSTRUCTION__).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

/** Cadre de l'interface, affiché une fois connecté. */
function Cadre({ onDeconnexion }: { onDeconnexion: () => void }) {
  const donnees = useDonnees();
  const [vue, setVue] = useState(lireVue);
  const { onglet, projet, lot, fiche } = vue;
  const setProjet = useCallback((p: string) => setVue((v) => ({ ...v, projet: p })), []);
  const setLot = useCallback((l: string | null) => setVue((v) => (v.lot === l ? v : { ...v, lot: l })), []);
  // Changer d'onglet à la main reprend le lot par défaut (les attentes d'abord).
  const setOnglet = (o: IdOnglet) => setVue((v) => ({ ...v, onglet: o, lot: o === v.onglet ? v.lot : null, fiche: null }));
  const ouvrirLot = (p: string, l: string) =>
    setVue((v) => ({ onglet: 'lot', fiche: null, projet: v.projet === 'tous' || v.projet === p ? v.projet : 'tous', lot: `${p}/${l}` }));
  const ouvrirFiche = (p: string, l: string) => setVue((v) => ({ ...v, onglet: 'plan', fiche: `${p}/${l}` }));
  const versionEnAttente = useVersionEnAttente();
  useEffect(() => garderVue(vue), [vue]);

  useEffect(() => {
    if (donnees.nonConnecte) onDeconnexion();
  }, [donnees.nonConnecte, onDeconnexion]);

  // Projet choisi disparu : retour à « Tous les projets ».
  const projetValide = projet === 'tous' || donnees.projets.some((p) => p.id === projet) ? projet : 'tous';

  return (
    <div className="flex min-h-dvh flex-col">
      <BarreHaut
        donnees={donnees}
        projet={projetValide}
        onProjet={setProjet}
        onDeconnexion={onDeconnexion}
        onAFaire={() => {
          setOnglet('accueil');
          setTimeout(() => document.getElementById('a-faire')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
        }}
      />
      <Onglets courant={onglet} onChoisir={setOnglet} pastilles={{ lot: donnees.attentes.length > 0 }} />
      {versionEnAttente && (
        <div role="note" className="flex flex-wrap items-center justify-center" style={{ gap: 12, padding: '10px 24px', background: '#FDF0E1', color: '#9A4A0B', fontSize: 14 }}>
          Nouvelle version prête : je la prendrai quand ta saisie sera envoyée ou effacée.
          <button type="button" onClick={() => window.location.reload()} style={{ padding: '6px 12px', borderRadius: 10, border: '1px solid #D6CFBF', background: '#FFFFFF', color: '#1C1F26', fontFamily: 'inherit', fontSize: 13 }}>
            Recharger maintenant
          </button>
        </div>
      )}
      <main
        className="mx-auto box-border flex w-full flex-wrap items-start"
        style={{ maxWidth: 1360, padding: '28px 24px', gap: 24 }}
      >
        {onglet === 'lot' ? (
          <LotEnCours projet={projetValide} choix={lot} onChoisir={setLot} tic={donnees.tic} onNonConnecte={onDeconnexion} onFiche={ouvrirFiche} />
        ) : onglet === 'plan' && fiche ? (
          <Fiche cle={fiche} tic={donnees.tic} onPlan={() => setOnglet('plan')} onNonConnecte={onDeconnexion} />
        ) : onglet === 'plan' ? (
          <Plan projet={projetValide} projets={donnees.projets} onProjet={setProjet} tic={donnees.tic} onFiche={ouvrirFiche} onLot={ouvrirLot} onNonConnecte={onDeconnexion} />
        ) : (
          <Accueil
            projet={projetValide}
            nomProjet={donnees.projets.find((p) => p.id === projetValide)?.nom}
            tic={donnees.tic}
            projetsSuivis={donnees.projets.map((p) => p.id).join(',')}
            onOuvrirLot={ouvrirLot}
            onNonConnecte={onDeconnexion}
          />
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
