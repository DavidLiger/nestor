/**
 * Fiche d'un lot (page Fiche de la maquette), ouverte dans l'onglet Plan : objectif, ce qui a été fait, décisions,
 * limites, contrôles et tests, patch, liens, coût, annulation.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Diff } from '../composants/Diff';
import { ErreurNonConnecte } from '../donnees';
import { reprendre } from '../plan';
import { useBrouillon } from '../saisie';
import { annulerLeLot, duree, lireFiche, lirePatch, lireVueLot, nb, pastilleLot, type FicheLot, type VueLot } from '../lot';
import { bouton, Carte, Erreur } from './LotEnCours';

const GRIS = '#555D6B';

const Rubrique = ({ titre, texte }: { titre: string; texte: string | null | undefined }) =>
  texte ? (
    <div className="flex flex-col" style={{ gap: 4 }}>
      <h2 className="m-0" style={{ fontSize: 17, fontWeight: 600 }}>
        {titre}
      </h2>
      <span style={{ fontSize: 14, color: '#3F4652', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{texte}</span>
    </div>
  ) : null;

const Lien = ({ url, children }: { url: string | null; children: ReactNode }) =>
  url ? (
    <a href={url} target="_blank" rel="noreferrer" style={{ fontSize: 14, overflowWrap: 'anywhere' }}>
      {children}
    </a>
  ) : (
    <span style={{ fontSize: 14 }}>{children}</span>
  );

interface Props {
  /** « projet/lot ». */
  cle: string;
  tic: number;
  onPlan: () => void;
  onNonConnecte: () => void;
}

export function Fiche({ cle, tic, onPlan, onNonConnecte }: Props) {
  const [projet, lot] = cle.split('/') as [string, string];
  const [donnees, setDonnees] = useState<{ cle: string; v: VueLot; f: FicheLot } | null>(null);
  const [patch, setPatch] = useState<{ cle: string; texte: string; coupe: boolean } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [reprise, setReprise] = useBrouillon(`reprise:${cle}`, '');
  const [cree, setCree] = useState<{ cle: string; texte: string } | null>(null);

  const echec = useCallback(
    (e: unknown) => {
      if (e instanceof ErreurNonConnecte) onNonConnecte();
      else setErreur(e instanceof Error ? e.message : String(e));
    },
    [onNonConnecte],
  );

  const relire = useCallback(async () => {
    try {
      const [v, f] = await Promise.all([lireVueLot(projet, lot), lireFiche(projet, lot)]);
      setDonnees({ cle, v, f });
    } catch (e) {
      echec(e);
    }
  }, [cle, projet, lot, echec]);

  useEffect(() => {
    void relire();
  }, [relire, tic]);

  if (!donnees || donnees.cle !== cle) return <Carte titre={lot}>{erreur ? <Erreur texte={erreur} /> : <span style={{ fontSize: 14, color: GRIS }}>Lecture…</span>}</Carte>;
  const { v, f } = donnees;
  const pastille = pastilleLot(v);
  const r = f.rubriques;
  const l = f.liens;
  const tests = v.derniereChecklist?.lignes;
  const controles: [string, string][] = [
    ...(['P0', 'P1'] as const).flatMap((p) => {
      const x = v.portes?.[p];
      return x ? [[p === 'P0' ? 'Build' : 'Tests automatiques', x.statut] as [string, string]] : [];
    }),
    ...(tests ? [['Tes tests', `${tests.filter((x) => x.ok).length} / ${tests.length}`] as [string, string]] : []),
  ];
  const voirPatch = async () => {
    if (patch?.cle === cle) return setPatch(null);
    try {
      const p = await lirePatch(projet, lot);
      setPatch({ cle, texte: p.source ? p.texte : 'Pas de patch pour ce lot.', coupe: p.coupe });
    } catch (e) {
      echec(e);
    }
  };
  const annuler = async () => {
    if (!window.confirm(`Annuler le lot ${lot} ? Demande de fusion fermée, branches et dossier de travail retirés.`)) return;
    setOccupe(true);
    setErreur(null);
    try {
      await annulerLeLot(projet, lot);
      await relire();
    } catch (e) {
      echec(e);
    } finally {
      setOccupe(false);
    }
  };

  const creerReprise = async () => {
    setOccupe(true);
    setErreur(null);
    try {
      const x = await reprendre(projet, lot, reprise);
      setReprise('');
      setCree({ cle, texte: `Lot ${x.lot} ajouté au plan (commit ${x.commit}) : il se lance depuis le Plan.` });
    } catch (e) {
      echec(e);
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="flex w-full flex-col" style={{ gap: 20 }}>
      <div className="flex flex-col" style={{ gap: 6 }}>
        <span style={{ fontSize: 13, color: GRIS }}>
          <button type="button" onClick={onPlan} style={{ border: 'none', background: 'none', padding: 0, color: '#2B4C8C', font: 'inherit', cursor: 'pointer' }}>
            Plan
          </button>
          {` › ${[v.projet.nom, v.lot.module, v.lot.id].filter(Boolean).join(' › ')}`}
        </span>
        <div className="flex flex-wrap items-center" style={{ gap: 12 }}>
          <h1 className="m-0" style={{ fontSize: 28, fontWeight: 700 }}>
            {v.lot.titre}
          </h1>
          <span style={{ padding: '3px 10px', borderRadius: 10, background: pastille.fond, color: pastille.couleur, fontSize: 12, fontWeight: 600 }}>{pastille.texte}</span>
        </div>
        {v.tache && (
          <div>
            <button type="button" disabled={!v.annulable || occupe} style={bouton(false, v.annulable && !occupe)} onClick={() => void annuler()}>
              Annuler ce lot (revert)
            </button>
          </div>
        )}
      </div>
      <Erreur texte={erreur} />
      <div className="flex flex-wrap items-start" style={{ gap: 24 }}>
        <div className="flex min-w-0 flex-col" style={{ flex: '999 1 560px', gap: 20 }}>
          <section className="carte" aria-label="Fiche" style={{ gap: 18 }}>
            {!Object.keys(r).length && !v.plan && !f.contenu && !f.preuve && <span style={{ fontSize: 14, color: GRIS }}>Pas de fiche pour ce lot.</span>}
            <Rubrique titre="Objectif" texte={r['Objectif'] ?? v.plan?.objectif ?? f.contenu} />
            <Rubrique titre="Ce qui a été fait" texte={r['Ce qui a été fait']} />
            <Rubrique titre="Décisions" texte={r['Décisions']} />
            <Rubrique titre="Limites connues" texte={r['Limites connues']} />
            <Rubrique titre="Comment vérifier" texte={r['Comment vérifier'] ?? f.preuve} />
          </section>
          {controles.length > 0 && (
            <Carte titre="Contrôles et tests">
              <div className="flex flex-wrap" style={{ gap: 24, fontSize: 14 }}>
                {controles.map(([k, x]) => (
                  <span key={k} className="flex flex-col">
                    <span style={{ color: GRIS }}>{k}</span>
                    <b>{x}</b>
                  </span>
                ))}
              </div>
            </Carte>
          )}
          {(v.lot.etat === 'valide' || v.lot.etat === 'livre' || v.tache?.issue === 'reussite') && (
            <Carte titre="Reprendre ce lot">
              <label className="flex flex-col" style={{ gap: 4, fontSize: 12, color: GRIS }}>
                Que faut-il reprendre ?
                <textarea rows={2} value={reprise} onChange={(e) => setReprise(e.target.value)} style={{ padding: '9px 12px', border: '1px solid #D6CFBF', borderRadius: 10, fontSize: 14, fontFamily: 'inherit' }} />
              </label>
              <span style={{ fontSize: 13, color: GRIS }}>Ajoute au plan un lot de reprise : commit et push du plan sur main.</span>
              <div>
                <button type="button" disabled={occupe || !reprise.trim()} style={bouton(true, !occupe && !!reprise.trim())} onClick={() => void creerReprise()}>
                  Reprendre ce lot
                </button>
              </div>
              {cree?.cle === cle && <span role="status" style={{ fontSize: 14, color: '#2F7D4F' }}>{cree.texte}</span>}
            </Carte>
          )}
          <Carte titre="Patch du lot">
            <div>
              <button type="button" aria-expanded={patch?.cle === cle} style={bouton(false)} onClick={() => void voirPatch()}>
                {patch?.cle === cle ? 'Masquer le patch' : 'Voir le patch (diff)'}
              </button>
            </div>
            {patch?.cle === cle && <Diff texte={patch.texte} />}
            {patch?.cle === cle && patch.coupe && <span style={{ fontSize: 13, color: GRIS }}>Patch coupé : trop long pour l'écran.</span>}
          </Carte>
        </div>
        <aside aria-label="Widgets" className="flex flex-col" style={{ flex: '1 1 300px', maxWidth: 400, gap: 18 }}>
          <Carte titre="Liens">
            {l.branche && <Lien url={l.branche.url}>Branche {l.branche.nom}</Lien>}
            {l.demande && (
              <Lien url={l.demande.url}>
                MR #{l.demande.numero} : {l.demande.url}
              </Lien>
            )}
            {l.commit && <Lien url={l.commit.url}>Commit {l.commit.id.slice(0, 7)}</Lien>}
            {l.preuves && <Lien url={l.preuves}>Preuves : réponses de Claude, sorties des commandes</Lien>}
            {!l.branche && !l.demande && !l.commit && <span style={{ fontSize: 14, color: GRIS }}>Aucun lien pour l'instant.</span>}
          </Carte>
          {v.cout && (
            <Carte titre="Coût">
              <span style={{ fontSize: 14 }}>
                {v.cout.appels} appel(s) à Claude · {nb(v.cout.entree + v.cout.sortie)} tokens · {duree(v.cout.dureeMs)} d'IA
              </span>
            </Carte>
          )}
        </aside>
      </div>
    </div>
  );
}
