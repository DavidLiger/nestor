/**
 * Onglet « Accueil » (page Accueil de la maquette) : prochaine action, cartes des projets, événements du jour,
 * widgets « À faire pour moi », « Je travaille sur », « Cohérence du plan ». Seules de vraies données.
 * Pas de « Une demande ? » (L1-07d), de « Cette nuit » (L3-12) ni de « Forfait Claude » (L3-11).
 */
import { Demande } from '../composants/Demande';
import { useBrouillon } from '../saisie';
import { useEffect, useState, type CSSProperties } from 'react';
import { lireAccueil, type AttenteAccueil, type AttenteGpuAccueil, type ProjetAccueil, type TravailAccueil, type VueAccueil } from '../accueil';
import { Icone } from '../composants/Icones';
import { Mascotte } from '../composants/Mascotte';
import { ErreurNonConnecte } from '../donnees';
import { heure } from '../lot';

const GRIS = '#555D6B';
const TEXTE = '#3F4652';
const BORD = '#D6CFBF';

const titreCarte: CSSProperties = { fontSize: 17, fontWeight: 600, color: '#1C1F26' };
const bouton: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '10px 18px',
  minHeight: 44,
  borderRadius: 10,
  fontSize: 14,
  fontFamily: 'inherit',
  cursor: 'pointer',
};

/** « Tester BAS-03 » : ce que l'attente demande à David. */
function action(a: AttenteAccueil): { titre: string; bouton: string; court: string } {
  const lot = a.lot ?? `la tâche ${a.tacheId}`;
  switch (a.etape) {
    case 'valider-plan':
      return { titre: `Valider le plan de ${lot}`, bouton: 'Voir le plan', court: 'plan à valider' };
    case 'checklist':
      return { titre: `Tester ${lot}`, bouton: 'Commencer les tests', court: 'tes tests' };
    case 'valider-lot':
      return { titre: `Valider ${lot}`, bouton: 'Voir la fiche', court: 'lot à valider' };
    case 'hors-plan':
      return { titre: `Autoriser des fichiers pour ${lot}`, bouton: 'Voir les fichiers', court: 'fichiers à autoriser' };
    case 'bloque':
      return { titre: `Débloquer ${lot}`, bouton: 'Voir le blocage', court: 'lot bloqué' };
    default:
      return { titre: `Répondre pour ${lot}`, bouton: 'Voir', court: 'réponse attendue' };
  }
}

const depuis = (ms: number) => {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString() ? `depuis ${heure(ms)}` : `depuis le ${d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}`;
};

/** « code, tâche 2 sur 3 » : ce que je fais à cette étape. */
function activite(etape: string, n?: number, total?: number): string {
  const tache = n !== undefined && total !== undefined ? `, tâche ${n} sur ${total}` : '';
  const textes: Record<string, string> = {
    preparer: 'préparation',
    plan: 'plan',
    code: `code${tache}`,
    p0: 'contrôle du build',
    p1: 'contrôle des tests',
    fiche: 'fiche',
    livrer: 'commit et demande de fusion',
    reprendre: 'reprise',
  };
  return textes[etape] ?? etape;
}

function situation(l: NonNullable<ProjetAccueil['lotActif']>): string {
  const t = l.tache;
  if (!t) return ({ 'en-cours': 'en cours', 'a-tester': 'à tester', 'en-revue': 'en revue', bloque: 'bloqué' } as Record<string, string>)[l.etat] ?? l.etat;
  if (t.etat === 'attente') {
    const textes: Record<string, string> = {
      'valider-plan': 'attend que tu valides le plan',
      checklist: 'attend tes tests',
      'valider-lot': 'attend ta validation',
      'hors-plan': 'attend ton autorisation',
      bloque: 'bloqué, attend ta décision',
    };
    return textes[t.etape] ?? 'attend ta réponse';
  }
  return t.etat === 'en-file' ? 'en file' : `je travaille : ${activite(t.etape, t.n, t.total)}`;
}

type Ouvrir = (projet: string, lot: string) => void;

function Bandeau({ v, ouvrir }: { v: VueAccueil; ouvrir: Ouvrir }) {
  // « Plus tard » : l'attente passe son tour, rien n'est enregistré.
  const [passees, setPassees] = useState<string[]>([]);
  const cle = (a: AttenteAccueil) => `${a.tacheId}:${a.etape}:${a.depuis}`;
  const a = v.attentes.find((x) => !passees.includes(cle(x))) ?? v.attentes[0];
  const passer = () => {
    if (!a) return;
    const suite = [...passees, cle(a)];
    setPassees(v.attentes.every((x) => suite.includes(cle(x))) ? [] : suite);
  };
  const h = new Date().getHours();
  const memoire = v.gpu.find((g) => g.motif === 'memoire');
  const n = v.attentes.length + v.gpu.filter((g) => g.motif === 'memoire').length;
  const t = v.travail;
  return (
    <section aria-label="Prochaine action" className="flex flex-wrap items-center" style={{ gap: 24, padding: '26px 28px', borderRadius: 20, background: '#1E2A44', color: '#FFFFFF' }}>
      <Mascotte taille={96} />
      <div className="flex flex-col" style={{ flex: '1 1 260px', gap: 6 }}>
        <h2 className="m-0" style={{ fontSize: 30, fontWeight: 700 }}>
          {`${h >= 18 || h < 5 ? 'Bonsoir' : 'Bonjour'}${v.nom ? ` ${v.nom}` : ''}.`}
        </h2>
        <span style={{ fontSize: 15, color: '#D8DDE8', lineHeight: 1.5 }}>
          {n === 0 ? "Rien ne t'attend." : n === 1 ? "1 chose t'attend." : `${n} choses t'attendent.`}
          {t?.lot ? ` Pendant ce temps, je travaille sur ${t.lot}${t.nomProjet ? ` pour ${t.nomProjet}` : ''}.` : ''}
        </span>
      </div>
      <div className="flex min-w-0 flex-col" style={{ flex: '1 1 300px', gap: 10, padding: '16px 18px', borderRadius: 14, background: '#FFFFFF', color: '#1C1F26' }}>
        <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#8A5A12' }}>Prochaine action</span>
        {a ? (
          <>
            <span style={{ fontSize: 16, fontWeight: 600 }}>{action(a).titre}</span>
            <span style={{ fontSize: 13, color: GRIS }}>
              {[a.nomProjet, a.etape === 'checklist' && a.nbTests ? `${a.nbTests} test${a.nbTests > 1 ? 's' : ''}` : null, depuis(a.depuis)].filter(Boolean).join(' · ')}
            </span>
            <div className="flex flex-wrap" style={{ gap: 8 }}>
              {a.projet && a.lot && (
                <button type="button" style={{ ...bouton, border: 'none', background: '#C9962E', color: '#1C1F26', fontWeight: 700 }} onClick={() => ouvrir(a.projet!, a.lot!)}>
                  {action(a).bouton}
                </button>
              )}
              {n > 1 && (
                <button type="button" style={{ ...bouton, border: `1px solid ${BORD}`, background: '#FFFFFF', color: '#1C1F26', fontWeight: 600 }} onClick={passer}>
                  Plus tard
                </button>
              )}
            </div>
          </>
        ) : memoire ? (
          <>
            <span style={{ fontSize: 16, fontWeight: 600 }}>Libérer la carte graphique</span>
            <span style={{ fontSize: 13, color: GRIS }}>{memoire.raison}</span>
          </>
        ) : (
          <span style={{ fontSize: 14, color: GRIS }}>Rien à faire pour toi.</span>
        )}
      </div>
    </section>
  );
}

function Carte({ p, ouvrir }: { p: ProjetAccueil; ouvrir: Ouvrir }) {
  const l = p.lotActif;
  const conception = p.phases[0]?.etat === 'courante';
  const couleur = conception ? '#B45309' : '#2F7D4F';
  const contenu = (
    <>
      <span className="flex items-baseline justify-between" style={{ gap: 8 }}>
        <span className="font-titre" style={{ fontSize: 19, fontWeight: 700 }}>
          {p.nom}
        </span>
        <span style={{ fontSize: 22, fontWeight: 700, color: couleur }}>
          {p.pourcent ?? '—'}
          {p.pourcent !== null && <span style={{ fontSize: 13 }}> %</span>}
        </span>
      </span>
      <span className="flex flex-wrap" style={{ gap: 14 }}>
        {p.phases.map((ph) => (
          <span key={ph.nom} data-phase={ph.etat} className="flex items-center" style={{ gap: 6, fontSize: 12, fontWeight: ph.etat === 'courante' ? 700 : 500, color: ph.etat === 'courante' ? '#1C1F26' : GRIS }}>
            <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 5, background: ph.etat === 'faite' ? '#2F7D4F' : ph.etat === 'courante' ? '#1E2A44' : BORD }} />
            {ph.nom}
          </span>
        ))}
      </span>
      <span aria-hidden="true" style={{ display: 'block', height: 6, borderRadius: 3, background: '#EFEBE3' }}>
        <span style={{ display: 'block', width: `${p.pourcent ?? 0}%`, height: 6, borderRadius: 3, background: couleur }} />
      </span>
      <span style={{ fontSize: 14, color: TEXTE, lineHeight: 1.45 }}>
        {l ? (
          <>
            <b>{l.id}</b> {l.titre} · {situation(l)}
          </>
        ) : (
          'Aucun lot actif'
        )}
      </span>
      <span style={{ fontSize: 12, color: GRIS }}>
        {!p.phasePlan
          ? 'Aucun lot prévu'
          : `Phase ${p.phasePlan.id} · ${p.phasePlan.valides} lot${p.phasePlan.valides > 1 ? 's' : ''} sur ${p.phasePlan.total} validé${p.phasePlan.valides > 1 ? 's' : ''}`}
      </span>
    </>
  );
  const style: CSSProperties = { textAlign: 'left', fontFamily: 'inherit', color: '#1C1F26', minWidth: 0 };
  return l?.mene ? (
    <button type="button" aria-label={`Projet ${p.nom}`} className="carte" style={{ ...style, cursor: 'pointer' }} onClick={() => ouvrir(p.id, l.id)}>
      {contenu}
    </button>
  ) : (
    <section aria-label={`Projet ${p.nom}`} className="carte" style={style}>
      {contenu}
    </section>
  );
}

const TONS = { ok: '#2F7D4F', ko: '#B42318', toi: '#C9962E', info: '#2B4C8C' } as const;

function AFaire({ attentes, gpu, ouvrir }: { attentes: AttenteAccueil[]; gpu: AttenteGpuAccueil[]; ouvrir: Ouvrir }) {
  // Seule la mémoire qui manque demande un geste ; le verrou se libère seul.
  const memoire = gpu.filter((g) => g.motif === 'memoire');
  return (
    <section id="a-faire" className="carte accueil-afaire" aria-label="À faire pour moi">
      <div className="flex items-center justify-between">
        <h2 className="m-0" style={titreCarte}>
          À faire pour moi
        </h2>
        <span aria-label="Nombre d'attentes" style={{ padding: '3px 10px', borderRadius: 10, background: '#FDF0E1', color: '#9A4A0B', fontSize: 12, fontWeight: 600 }}>
          {attentes.length + memoire.length}
        </span>
      </div>
      {memoire.map((g) => (
        <div key={`gpu-${g.id}`} className="flex items-center" style={{ gap: 12, padding: 12, borderRadius: 12, background: '#FBFAF6', border: '1px solid #EFEBE3', fontSize: 14 }}>
          <span className="flex items-center justify-center" style={{ width: 36, height: 36, borderRadius: 10, background: '#FDF0E1', color: '#9A4A0B', flexShrink: 0 }}>
            <Icone nom="lot" taille={18} />
          </span>
          <span className="flex min-w-0 flex-col" style={{ gap: 2 }}>
            <b>Libérer la carte graphique</b>
            <span style={{ color: GRIS, fontSize: 13 }}>
              {g.libelle} · {g.raison} · {depuis(g.depuis)}
            </span>
          </span>
        </div>
      ))}
      {!attentes.length && !memoire.length && <span style={{ fontSize: 14, color: GRIS }}>Rien pour l'instant.</span>}
      {attentes.map((a) => (
        <button
          key={a.tacheId}
          type="button"
          disabled={!a.projet || !a.lot}
          onClick={() => ouvrir(a.projet!, a.lot!)}
          className="flex items-center"
          style={{ gap: 12, padding: 12, borderRadius: 12, background: '#FBFAF6', border: '1px solid #EFEBE3', color: '#1C1F26', textAlign: 'left', fontFamily: 'inherit', cursor: a.lot ? 'pointer' : 'default' }}
        >
          <span className="flex items-center justify-center" style={{ width: 36, height: 36, borderRadius: 10, background: '#FDF0E1', color: '#9A4A0B', flexShrink: 0 }}>
            <Icone nom="lot" taille={18} />
          </span>
          <span className="flex min-w-0 flex-col" style={{ flex: '1 1 auto', gap: 2, fontSize: 14 }}>
            <b>
              {a.lot ?? `Tâche ${a.tacheId}`} · {action(a).court}
            </b>
            <span style={{ color: GRIS, fontSize: 13 }}>{[a.nomProjet, depuis(a.depuis)].filter(Boolean).join(' · ')}</span>
          </span>
          <span aria-hidden="true" style={{ color: GRIS }}>
            ›
          </span>
        </button>
      ))}
    </section>
  );
}

function JeTravaille({ travail, suite, gpu }: { travail: TravailAccueil | null; suite: TravailAccueil[]; gpu: AttenteGpuAccueil[] }) {
  const attente = gpu[0] ? `j'attends la carte graphique : ${gpu[0].raison}` : null;
  const fait = !attente && travail?.n !== undefined && travail.total ? Math.round(((travail.n - 1) * 100) / travail.total) : null;
  const prochain = suite[0];
  return (
    <section className="carte" aria-label="Je travaille sur">
      <h2 className="m-0" style={titreCarte}>
        Je travaille sur
      </h2>
      {travail ? (
        <>
          <span style={{ fontSize: 14 }}>
            <b>
              {[travail.nomProjet, travail.lot].filter(Boolean).join(' · ') || `Tâche ${travail.tacheId}`}
            </b>
            <br />
            <span style={{ color: GRIS }}>{attente ?? activite(travail.etape, travail.n, travail.total)}</span>
          </span>
          {fait !== null && (
            <span aria-hidden="true" style={{ display: 'block', height: 6, borderRadius: 3, background: '#EFEBE3' }}>
              <span style={{ display: 'block', width: `${fait}%`, height: 6, borderRadius: 3, background: '#2B4C8C' }} />
            </span>
          )}
        </>
      ) : (
        <span style={{ fontSize: 14, color: GRIS }}>{attente ?? 'Aucune tâche en cours.'}</span>
      )}
      {prochain && (
        <span style={{ fontSize: 13, color: GRIS }}>
          Ensuite : {[prochain.nomProjet, prochain.lot].filter(Boolean).join(' · ') || `tâche ${prochain.tacheId}`} · {activite(prochain.etape)}
          {suite.length > 1 ? ` (+ ${suite.length - 1})` : ''}
        </span>
      )}
    </section>
  );
}

interface Props {
  /** Projet choisi dans la barre du haut : filtre les cartes et les événements. */
  projet: string;
  nomProjet: string | undefined;
  tic: number;
  /** Change quand un projet est ajouté ou retiré. */
  projetsSuivis: string;
  onOuvrirLot: Ouvrir;
  onNonConnecte: () => void;
}

export function Accueil({ projet, nomProjet, tic, projetsSuivis, onOuvrirLot, onNonConnecte }: Props) {
  const [v, setV] = useState<VueAccueil | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    let actif = true;
    lireAccueil().then(
      (r) => {
        if (!actif) return;
        setV(r);
        setErreur(null);
      },
      (e) => {
        if (!actif) return;
        if (e instanceof ErreurNonConnecte) onNonConnecte();
        else setErreur(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      actif = false;
    };
  }, [tic, projetsSuivis, onNonConnecte]);

  const [projetDemande, setProjetDemande] = useBrouillon('accueil:projet-demande', '');

  if (!v)
    return (
      <section className="carte w-full" aria-label="Accueil">
        <span style={{ fontSize: 14, color: GRIS }}>{erreur ?? 'Lecture…'}</span>
      </section>
    );

  const choisiDemande = projet !== 'tous' ? projet : v.projets.some((p) => p.id === projetDemande) ? projetDemande : v.projets[0]?.id;
  const projets = v.projets.filter((p) => projet === 'tous' || p.id === projet);
  const evenements = v.evenements.filter((e) => projet === 'tous' || e.nomProjet === nomProjet);
  const coherence = v.coherence.filter((c) => projet === 'tous' || c.nomProjet === nomProjet);

  return (
    <>
      <div className="accueil-col flex min-w-0 flex-col" style={{ flex: '999 1 640px', gap: 22 }}>
        {erreur && (
          <p role="alert" className="m-0 rounded-md px-3 py-2 text-sm" style={{ background: '#FDECEA', color: '#B42318' }}>
            {erreur}
          </p>
        )}
        <Bandeau v={v} ouvrir={onOuvrirLot} />
        <section className="flex flex-col" style={{ gap: 12 }} aria-label="Tes projets">
          <h2 className="m-0" style={titreCarte}>
            Tes projets
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(280px, 100%), 1fr))', gap: 16 }}>
            {projets.map((p) => (
              <Carte key={p.id} p={p} ouvrir={onOuvrirLot} />
            ))}
            <section
              aria-label="Nouveau projet"
              aria-disabled="true"
              className="carte items-center justify-center text-center"
              style={{ border: `2px dashed ${BORD}`, boxShadow: 'none', opacity: 0.55, cursor: 'not-allowed' }}
            >
              <Mascotte taille={48} />
              <span style={{ fontWeight: 700, fontSize: 16 }}>Nouveau projet</span>
              <span style={{ fontSize: 13, color: GRIS }}>Disponible en L4-05.</span>
            </section>
          </div>
        </section>
        {choisiDemande && (
          <>
            {projet === 'tous' && v.projets.length > 1 && (
              <select aria-label="Demande pour" value={choisiDemande} onChange={(e) => setProjetDemande(e.target.value)} style={{ alignSelf: 'flex-start', padding: '9px 12px', border: `1px solid ${BORD}`, borderRadius: 10, fontFamily: 'inherit', background: '#FFFFFF' }}>
                {v.projets.map((p) => (
                  <option key={p.id} value={p.id}>
                    Demande pour : {p.nom}
                  </option>
                ))}
              </select>
            )}
            <Demande key={choisiDemande} titre="Une demande ?" projet={choisiDemande} onNonConnecte={onNonConnecte} />
          </>
        )}
        <section className="carte" aria-label="Aujourd'hui">
          <h2 className="m-0" style={titreCarte}>
            Aujourd'hui
          </h2>
          {!evenements.length && <span style={{ fontSize: 14, color: GRIS }}>Rien pour l'instant aujourd'hui.</span>}
          {evenements.map((e) => (
            <div key={e.id} data-evenement style={{ display: 'grid', gridTemplateColumns: '48px 10px 1fr', gap: 10, alignItems: 'start', fontSize: 14 }}>
              <span style={{ color: GRIS, fontSize: 13 }}>{heure(e.le)}</span>
              <span aria-hidden="true" style={{ width: 10, height: 10, marginTop: 5, borderRadius: 5, background: TONS[e.ton] }} />
              <span style={{ color: TEXTE }}>
                {e.nomProjet} · {e.lot} : {e.texte}
              </span>
            </div>
          ))}
        </section>
      </div>
      <aside aria-label="Widgets" className="accueil-aside flex flex-col" style={{ flex: '1 1 320px', maxWidth: 400, gap: 18 }}>
        <AFaire attentes={v.attentes} gpu={v.gpu} ouvrir={onOuvrirLot} />
        <JeTravaille travail={v.travail} suite={v.suite} gpu={v.gpu} />
        <section className="carte" aria-label="Cohérence du plan">
          <h2 className="m-0" style={titreCarte}>
            Cohérence du plan
          </h2>
          {!coherence.length && <span style={{ fontSize: 14, color: GRIS }}>Aucun contrôle pour l'instant.</span>}
          {coherence.map((c) => (
            <span key={c.projet} data-coherence style={{ fontSize: 14, color: TEXTE }}>
              {c.nomProjet} · dernier contrôle après {c.lot} :{' '}
              {c.ecarts ? <b>{c.ecarts} écart{c.ecarts > 1 ? 's' : ''} ouvert{c.ecarts > 1 ? 's' : ''}</b> : 'rien ne dérive'}.
              {c.nonControle > 0 && <span style={{ color: GRIS }}> ({c.nonControle} point{c.nonControle > 1 ? 's' : ''} non contrôlé{c.nonControle > 1 ? 's' : ''})</span>}
            </span>
          ))}
        </section>
      </aside>
    </>
  );
}
