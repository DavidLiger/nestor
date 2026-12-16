import { useCallback, useEffect, useState, type FormEvent } from 'react';

type EtatServeur = {
  nom: string;
  version: string;
  enMarche: boolean;
  demarreLe: string;
  dureeSecondes: number;
  node: string;
  plateforme: string;
  donnees: string;
};

function duree(secondes: number): string {
  const j = Math.floor(secondes / 86400);
  const h = Math.floor((secondes % 86400) / 3600);
  const m = Math.floor((secondes % 3600) / 60);
  return j ? `${j} j ${h} h` : h ? `${h} h ${m} min` : `${m} min ${secondes % 60} s`;
}

export function App() {
  const [etat, setEtat] = useState<EtatServeur | null>(null);
  const [connecte, setConnecte] = useState<boolean | null>(null);
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState('');

  const charger = useCallback(async () => {
    try {
      const rep = await fetch('/api/etat');
      if (rep.status === 401) return setConnecte(false);
      setEtat(await rep.json());
      setConnecte(true);
    } catch {
      setErreur('Serveur Nestor injoignable.');
    }
  }, []);

  useEffect(() => {
    charger();
    const minuterie = setInterval(() => connecte && charger(), 10_000);
    return () => clearInterval(minuterie);
  }, [charger, connecte]);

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
    await charger();
  }

  async function seDeconnecter() {
    await fetch('/api/deconnexion', { method: 'POST' });
    setEtat(null);
    setConnecte(false);
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold tracking-tight">Nestor</h1>
        {connecte && (
          <button onClick={seDeconnecter} className="rounded-md border border-slate-600 px-3 py-1 text-sm">
            Se déconnecter
          </button>
        )}
      </header>

      {connecte === false && (
        <form onSubmit={seConnecter} className="flex flex-col gap-3 rounded-xl bg-slate-800 p-5">
          <label htmlFor="mdp" className="text-sm text-slate-300">
            Mot de passe
          </label>
          <input
            id="mdp"
            type="password"
            autoComplete="current-password"
            value={motDePasse}
            onChange={(e) => setMotDePasse(e.target.value)}
            className="rounded-md bg-slate-900 px-3 py-2 outline-none ring-1 ring-slate-600 focus:ring-sky-500"
          />
          <button type="submit" className="rounded-md bg-sky-600 px-3 py-2 font-medium">
            Se connecter
          </button>
        </form>
      )}

      {erreur && (
        <p role="alert" className="rounded-md bg-red-900/60 px-3 py-2 text-sm">
          {erreur}
        </p>
      )}

      {connecte && etat && (
        <section className="rounded-xl bg-slate-800 p-5">
          <p className="mb-3 flex items-center gap-2 font-medium">
            <span className="inline-block h-3 w-3 rounded-full bg-emerald-400" />
            Serveur : en marche
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-400">Version</dt>
            <dd>{etat.version}</dd>
            <dt className="text-slate-400">Démarré le</dt>
            <dd>{new Date(etat.demarreLe).toLocaleString('fr-FR')}</dd>
            <dt className="text-slate-400">Depuis</dt>
            <dd>{duree(etat.dureeSecondes)}</dd>
            <dt className="text-slate-400">Node</dt>
            <dd>{etat.node}</dd>
            <dt className="text-slate-400">Machine</dt>
            <dd>{etat.plateforme}</dd>
            <dt className="text-slate-400">Données</dt>
            <dd className="break-all">{etat.donnees}</dd>
          </dl>
        </section>
      )}
    </main>
  );
}
