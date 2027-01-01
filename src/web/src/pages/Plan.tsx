/**
 * Onglet Plan (page Lots de la maquette) : nouvelle demande, phases repliables (ou vues par module et par état),
 * lots et tâches, lancement d'un lot ; widgets Supervision et Écarts.
 */
import { useCallback, useEffect, useState } from 'react';
import { useAction } from '../composants/action';
import { Demande } from '../composants/Demande';
import { lancer, lirePlan, synchroniser, trancher, type LotDuPlan, type VuePlan } from '../plan';
import { useBrouillon } from '../saisie';
import { bouton, Carte, Erreur } from './LotEnCours';

const GRIS = '#555D6B';
const champ = { padding: '9px 12px', border: '1px solid #D6CFBF', borderRadius: 10, fontSize: 14, fontFamily: 'inherit', background: '#FFFFFF' } as const;
const ETATS: Record<string, string> = { 'a-venir': 'à venir', 'en-cours': 'en cours', 'a-tester': 'à tester', 'en-revue': 'en revue', bloque: 'bloqué', valide: 'validé', livre: 'livré', abandonne: 'abandonné' };
const VUES = ['Phases', 'Par module', 'Par état'] as const;
const fait = (l: LotDuPlan) => l.etat === 'valide' || l.etat === 'livre';
const lien = { border: 'none', background: 'none', padding: 0, color: '#2B4C8C', font: 'inherit', fontWeight: 700, cursor: 'pointer' } as const;

interface Actions {
  projet: string;
  onFiche: (projet: string, lot: string) => void;
  onLot: (projet: string, lot: string) => void;
  onNonConnecte: () => void;
}

function Lot({ l, projet, onFiche, onLot, onNonConnecte }: { l: LotDuPlan } & Actions) {
  const cle = `lancer:${projet}/${l.id}`;
  const [demande, setDemande] = useBrouillon(cle, '');
  const [ouvert, setOuvert] = useState(demande !== '');
  const { occupe, erreur, agir } = useAction(onNonConnecte);
  const defaut = [l.contenu ?? l.titre, l.preuve ? `Preuve attendue : ${l.preuve}` : ''].filter(Boolean).join('\n');
  const partir = () =>
    agir(async () => {
      await lancer(projet, l.id, demande || defaut);
      setDemande('');
      onLot(projet, l.id);
    });
  return (
    <div data-lot={l.id} className="flex flex-col" style={{ gap: 6, padding: '10px 0', borderTop: '1px solid #EFEBE3', fontSize: 14 }}>
      <div className="flex flex-wrap items-center" style={{ gap: 12 }}>
        <button type="button" style={lien} onClick={() => onFiche(projet, l.id)}>
          {l.id}
        </button>
        <span style={{ flex: '1 1 220px' }}>{l.titre}</span>
        <span style={{ color: fait(l) ? '#2F7D4F' : GRIS }}>{ETATS[l.etat] ?? l.etat}</span>
        {l.commit && <code style={{ fontSize: 12, color: GRIS }}>{l.commit.slice(0, 7)}</code>}
        {l.lancable && !ouvert && (
          <button type="button" style={bouton(false)} onClick={() => setOuvert(true)}>
            Lancer
          </button>
        )}
      </div>
      {l.blocage && <span style={{ color: '#9A4A0B', fontSize: 13 }}>{l.blocage}</span>}
      {l.taches.map((t, i) => (
        <span key={i} style={{ paddingLeft: 24, color: GRIS, fontSize: 13 }}>
          {t.fait ? '✓' : '○'} {t.titre}
        </span>
      ))}
      {l.lancable && ouvert && (
        <>
          <label className="flex flex-col" style={{ gap: 4, fontSize: 12, color: GRIS }}>
            Demande pour {l.id}
            <textarea rows={4} value={demande || defaut} onChange={(e) => setDemande(e.target.value)} style={champ} />
          </label>
          <div className="flex flex-wrap" style={{ gap: 10 }}>
            <button type="button" disabled={occupe} style={bouton(true, !occupe)} onClick={() => void partir()}>
              Lancer {l.id}
            </button>
            <button type="button" style={bouton(false)} onClick={() => (setDemande(''), setOuvert(false))}>
              Fermer
            </button>
          </div>
        </>
      )}
      <Erreur texte={erreur} />
    </div>
  );
}

function Ecart({ e, projet, lectureSeule, onFait, onNonConnecte }: { e: VuePlan['ecarts'][number]; projet: string; lectureSeule: boolean; onFait: () => void; onNonConnecte: () => void }) {
  const [motif, setMotif] = useBrouillon(`ecart:${projet}/${e.id}`, '');
  const { occupe, erreur, agir } = useAction(onNonConnecte);
  const decider = (accepte: boolean) =>
    agir(async () => {
      await trancher(projet, e.id, accepte, motif);
      setMotif('');
      onFait();
    });
  return (
    <div data-ecart className="flex flex-col" style={{ gap: 8, fontSize: 14 }}>
      <span>
        <b>{e.id}</b> · {e.le.slice(0, 10)} : {e.texte}
        {e.lots.length > 0 && <span style={{ color: GRIS }}> (bloque {e.lots.join(', ')})</span>}
      </span>
      {!lectureSeule && (
        <>
          <input type="text" aria-label={`Motif pour ${e.id}`} placeholder="Motif (obligatoire pour refuser)" value={motif} onChange={(x) => setMotif(x.target.value)} style={champ} />
          <div className="flex flex-wrap" style={{ gap: 8 }}>
            <button type="button" disabled={occupe} style={bouton(true, !occupe)} onClick={() => void decider(true)}>
              Accepter
            </button>
            <button type="button" disabled={occupe || !motif.trim()} style={bouton(false, !occupe && !!motif.trim())} onClick={() => void decider(false)}>
              Refuser
            </button>
          </div>
        </>
      )}
      <Erreur texte={erreur} />
    </div>
  );
}

interface Props extends Omit<Actions, 'projet'> {
  /** Projet choisi dans la barre du haut (« tous » : choix dans la page). */
  projet: string;
  projets: { id: string; nom: string }[];
  onProjet: (p: string) => void;
  tic: number;
}

export function Plan({ projet, projets, onProjet, tic, onFiche, onLot, onNonConnecte }: Props) {
  const choisi = projet === 'tous' ? projets[0]?.id : projet;
  const [donnees, setDonnees] = useState<{ p: string; v: VuePlan } | null>(null);
  const [vue, setVue] = useState<(typeof VUES)[number]>('Phases');
  const [copie, setCopie] = useState<string | null>(null);
  const { occupe, erreur, agir, echec } = useAction(onNonConnecte);

  const relire = useCallback(() => {
    if (choisi) lirePlan(choisi).then((v) => setDonnees({ p: choisi, v }), echec);
  }, [choisi, echec]);
  useEffect(relire, [relire, tic]);
  useEffect(() => setCopie(null), [choisi]);

  if (!choisi) return <Carte titre="Plan">Aucun projet suivi.</Carte>;
  const v = donnees?.p === choisi ? donnees.v : null;
  const lots = v?.phases.flatMap((p) => p.lots) ?? [];
  const groupes =
    !v || vue === 'Phases'
      ? (v?.phases.map((p) => ({ cle: p.id, titre: `${p.id} · ${p.titre}`, lots: p.lots })) ?? [])
      : [...new Set(lots.map((l) => (vue === 'Par module' ? (l.module ?? '—') : l.etat)))].map((k) => ({
          cle: k,
          titre: vue === 'Par module' ? k : (ETATS[k] ?? k),
          lots: lots.filter((l) => (vue === 'Par module' ? (l.module ?? '—') : l.etat) === k),
        }));

  return (
    <>
      <div className="flex min-w-0 flex-col" style={{ flex: '999 1 640px', gap: 22 }}>
        <div className="flex flex-wrap items-center" style={{ gap: 12 }}>
          <h1 className="m-0" style={{ flex: '1 1 260px', fontSize: 28, fontWeight: 700 }}>
            Plan · {v?.nom ?? choisi}
          </h1>
          {projet === 'tous' && projets.length > 1 && (
            <select aria-label="Plan affiché" value={choisi} onChange={(e) => onProjet(e.target.value)} style={champ}>
              {projets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nom}
                </option>
              ))}
            </select>
          )}
          <span role="group" aria-label="Affichage" className="flex" style={{ gap: 6 }}>
            {VUES.map((x) => (
              <button key={x} type="button" aria-pressed={vue === x} style={bouton(vue === x)} onClick={() => setVue(x)}>
                {x}
              </button>
            ))}
          </span>
        </div>
        <Erreur texte={erreur} />
        <Demande key={choisi} titre="Nouvelle demande" projet={choisi} onNonConnecte={onNonConnecte} onAjoute={relire} />
        {!v && <Carte titre="Plan">Lecture…</Carte>}
        {groupes.map((g) => {
          const comptes = g.lots.filter((l) => l.etat !== 'abandonne');
          const n = comptes.filter(fait).length;
          return (
            <details key={`${vue}:${g.cle}`} className="carte" open={n < comptes.length}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 16 }}>
                {g.titre}
                <span style={{ fontWeight: 400, fontSize: 13, color: GRIS }}>
                  {' '}
                  · {n} / {comptes.length} lots
                </span>
              </summary>
              {g.lots.map((l) => (
                <Lot key={`${choisi}/${l.id}`} l={l} projet={choisi} onFiche={onFiche} onLot={onLot} onNonConnecte={onNonConnecte} />
              ))}
            </details>
          );
        })}
      </div>
      <aside aria-label="Widgets" className="flex flex-col" style={{ flex: '1 1 300px', maxWidth: 400, gap: 18 }}>
        <Carte titre="Supervision">
          <span style={{ fontSize: 14 }}>
            {v?.controle
              ? `Dernier contrôle après ${v.controle.lot}, le ${new Date(v.controle.le).toLocaleDateString('fr-FR')} : ${v.controle.ecarts.length} écart(s), ${v.controle.nonControle.length} point(s) non contrôlé(s).`
              : "Aucun contrôle pour l'instant."}
          </span>
        </Carte>
        <Carte titre="Écarts">
          {!v?.ecarts.length && <span style={{ fontSize: 14, color: GRIS }}>Aucun écart à décider.</span>}
          {v?.ecarts.map((e) => (
            <Ecart key={e.id} e={e} projet={choisi} lectureSeule={!!v.maitre} onFait={relire} onNonConnecte={onNonConnecte} />
          ))}
        </Carte>
        <Carte titre="Copie principale">
          <span style={{ fontSize: 13, color: GRIS }}>Après la fusion d'une MR sur GitHub (avance rapide seulement).</span>
          <button
            type="button"
            disabled={occupe}
            style={bouton(false, !occupe)}
            onClick={() =>
              void agir(async () => {
                setCopie((await synchroniser(choisi)).dernier);
                relire();
              })
            }
          >
            Mettre à jour la copie
          </button>
          {copie && <span role="status" style={{ fontSize: 13 }}>À jour : {copie}</span>}
        </Carte>
      </aside>
    </>
  );
}
