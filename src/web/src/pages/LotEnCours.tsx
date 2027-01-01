/**
 * Onglet « Lot en cours » (page Main de la maquette) : frise du lot (étapes de la machine réelle), « À toi de jouer »
 * selon l'attente de David, contrôles P0 / P1, ce qui s'est passé, widgets « Le lot » et « Décision ».
 * Seules les vraies données de la tâche ; pas d'avant / après (L3-10) ni de supervision (L1-07c).
 */
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { ErreurNonConnecte } from '../donnees';
import {
  annulerLeLot,
  duree,
  envoyerDecision,
  heure,
  lireLotsMenes,
  lireVueLot,
  nb,
  NOMS_ETAPES,
  NOMS_ISSUES,
  pastilleLot,
  type Decision,
  type LigneChecklist,
  type LotMene,
  type VueLot,
} from '../lot';
import { oublierBrouillons, useBrouillon } from '../saisie';

const GRIS = '#555D6B';
const TEXTE = '#3F4652';
const BORD = '#D6CFBF';

export const bouton = (principal: boolean, actif = true): CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  padding: '10px 18px',
  minHeight: 44,
  borderRadius: 10,
  border: principal ? 'none' : `1px solid ${BORD}`,
  background: principal ? '#2B4C8C' : '#FFFFFF',
  color: principal ? '#FFFFFF' : '#1C1F26',
  fontWeight: 600,
  fontSize: 14,
  fontFamily: 'inherit',
  opacity: actif ? 1 : 0.5,
  cursor: actif ? 'pointer' : 'not-allowed',
});

const champ: CSSProperties = { padding: '9px 12px', border: `1px solid ${BORD}`, borderRadius: 10, fontSize: 14, fontFamily: 'inherit', background: '#FFFFFF' };
const etiquette: CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#8A5A12' };

export function Carte({ titre, sous, children, style }: { titre?: string; sous?: ReactNode; children: ReactNode; style?: CSSProperties }) {
  return (
    <section className="carte" style={style} aria-label={titre}>
      {titre && (
        <div className="flex flex-wrap items-baseline" style={{ gap: 10 }}>
          <h2 className="m-0" style={{ fontSize: 17, fontWeight: 600, color: '#1C1F26' }}>
            {titre}
          </h2>
          {sous && <span style={{ fontSize: 13, color: GRIS }}>{sous}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Erreur({ texte }: { texte: string | null }) {
  if (!texte) return null;
  return (
    <p role="alert" className="m-0 rounded-md px-3 py-2 text-sm" style={{ background: '#FDECEA', color: '#B42318' }}>
      {texte}
    </p>
  );
}

/** Frise : une pastille par étape de la frise (fait, en cours, à toi, bloqué, arrêté, à venir). */
function Frise({ v }: { v: VueLot }) {
  const styles: Record<string, { rond: CSSProperties; couleur: string }> = {
    fait: { rond: { background: '#2F7D4F' }, couleur: '#2F7D4F' },
    courant: { rond: { background: '#2B4C8C', boxShadow: '0 0 0 4px #E8EEF8' }, couleur: '#2B4C8C' },
    'a-toi': { rond: { background: '#B45309', boxShadow: '0 0 0 4px #FDF0E1' }, couleur: '#9A4A0B' },
    bloque: { rond: { background: '#B42318', boxShadow: '0 0 0 4px #FDECEA' }, couleur: '#B42318' },
    arrete: { rond: { background: '#B42318' }, couleur: '#B42318' },
    'a-venir': { rond: { border: `2px solid ${BORD}`, boxSizing: 'border-box', background: '#FFFFFF' }, couleur: GRIS },
  };
  return (
    <section className="carte" aria-label="Frise du lot" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: '18px 16px' }}>
      {v.frise.map((e) => {
        const s = styles[e.etat] ?? styles['a-venir']!;
        return (
          <span
            key={e.id}
            data-etat={e.etat}
            className="flex flex-col items-center text-center"
            style={{ gap: 6, flex: '1 1 72px', fontSize: 12, fontWeight: 600, color: s.couleur }}
          >
            <span className="flex items-center justify-center" style={{ width: 26, height: 26, borderRadius: 13, color: '#FFFFFF', fontSize: 13, ...s.rond }}>
              {e.etat === 'fait' ? '✓' : e.etat === 'bloque' || e.etat === 'arrete' ? '!' : e.etat === 'a-venir' ? '' : '•'}
            </span>
            {e.titre}
          </span>
        );
      })}
    </section>
  );
}

/** Trois colonnes d'une ligne de test : préparation, manipulation, attendu (empilées sur téléphone). */
function TroisColonnes({ l }: { l: { preparation: string; manipulation: string; attendu: string } }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
      {(
        [
          ['Préparation', l.preparation],
          ['Manipulation', l.manipulation],
          ['Attendu', l.attendu],
        ] as const
      ).map(([t, x]) => (
        <div key={t} className="flex flex-col" style={{ gap: 4 }}>
          <span style={etiquette}>{t}</span>
          <span style={{ fontSize: 14, color: TEXTE, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{x}</span>
        </div>
      ))}
    </div>
  );
}

const Numero = ({ n }: { n: number }) => (
  <span className="flex items-center justify-center" style={{ width: 26, height: 26, borderRadius: 13, background: '#1E2A44', color: '#FFFFFF', fontSize: 13, fontWeight: 700, flexShrink: 0 }}>
    {n}
  </span>
);

const fondAToi: CSSProperties = { background: '#FDF6EC', borderColor: '#EBDDC6' };
const sousCarte: CSSProperties = { padding: 16, borderRadius: 14, background: '#FFFFFF', border: '1px solid #EBDDC6', display: 'flex', flexDirection: 'column', gap: 12 };

type Envoyer = (d: Omit<Decision, 'tache' | 'etape'>) => Promise<boolean>;

/** Début des clés de brouillon d'un lot, puis de la question en cours. */
const prefixeLot = (v: VueLot) => `lot:${v.projet.id}/${v.lot.id}:`;
const cleQuestion = (v: VueLot) => `${prefixeLot(v)}${v.tache?.id}:${v.tache?.etape}:${v.tache?.majLe}:`;
const SANS_REPONSE: Record<number, { ok?: boolean; commentaire: string }> = {};

function PlanAValider({ v, envoyer, occupe }: { v: VueLot; envoyer: Envoyer; occupe: boolean }) {
  const [commentaire, setCommentaire] = useBrouillon(`${cleQuestion(v)}plan`, '');
  const p = v.plan;
  if (!p) return <p className="m-0 text-sm">Plan absent.</p>;
  return (
    <>
      <div style={sousCarte}>
        <b style={{ fontSize: 15 }}>Objectif</b>
        <span style={{ fontSize: 14, color: TEXTE, whiteSpace: 'pre-wrap' }}>{p.objectif}</span>
        <b style={{ fontSize: 15 }}>Critères d'acceptation</b>
        <ul className="m-0" style={{ paddingLeft: 20, fontSize: 14, color: TEXTE }}>
          {p.criteres.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
        <span style={{ fontSize: 13, color: GRIS }}>
          Fichiers : <code>{p.fichiers.join(', ')}</code>
          <br />
          Tests : {p.tests.length ? <code>{p.tests.join(', ')}</code> : 'aucun (P1 : suite complète)'}
        </span>
        {p.dependances.length > 0 && (
          <span role="note" className="rounded-md px-3 py-2 text-sm" style={{ background: '#FDF0E1', color: '#9A4A0B' }}>
            Attention, dépendances : {p.dependances.join(' ; ')}
          </span>
        )}
      </div>
      <div style={sousCarte}>
        <b style={{ fontSize: 15 }}>Tâches</b>
        {p.taches.map((t, i) => (
          <div key={i} className="flex items-start" style={{ gap: 10, fontSize: 14 }}>
            <Numero n={i + 1} />
            <span>
              {t.titre}
              <br />
              <code style={{ fontSize: 12, color: GRIS }}>{t.fichiers.join(', ')}</code>
            </span>
          </div>
        ))}
      </div>
      <div style={sousCarte}>
        <b style={{ fontSize: 15 }}>Tests que tu feras</b>
        {p.checklist.map((l, i) => (
          <div key={i} className="flex flex-col" style={{ gap: 8 }}>
            <span className="flex items-center" style={{ gap: 10 }}>
              <Numero n={i + 1} />
              <b style={{ fontSize: 14 }}>Test {i + 1}</b>
            </span>
            <TroisColonnes l={l} />
          </div>
        ))}
      </div>
      {v.refusPlan && <span style={{ fontSize: 13, color: GRIS }}>Ton commentaire sur le plan précédent : « {v.refusPlan} »</span>}
      <label className="flex flex-col" style={{ gap: 4, fontSize: 12, color: GRIS }}>
        Commentaire (obligatoire pour demander un nouveau plan)
        <textarea rows={3} value={commentaire} onChange={(e) => setCommentaire(e.target.value)} style={champ} />
      </label>
      <div className="flex flex-wrap" style={{ gap: 10 }}>
        <button type="button" disabled={occupe} style={bouton(true, !occupe)} onClick={() => void envoyer({ oui: true, commentaire })}>
          Valider le plan
        </button>
        <button
          type="button"
          disabled={occupe || !commentaire.trim()}
          style={bouton(false, !occupe && !!commentaire.trim())}
          onClick={() => void envoyer({ oui: false, commentaire }).then((ok) => ok && setCommentaire(''))}
        >
          Demander un nouveau plan
        </button>
      </div>
    </>
  );
}

function Checklist({ v, envoyer, occupe }: { v: VueLot; envoyer: Envoyer; occupe: boolean }) {
  const lignes = v.plan?.checklist ?? [];
  const [reponses, setReponses] = useBrouillon(`${cleQuestion(v)}tests`, SANS_REPONSE);
  const r = (n: number) => reponses[n] ?? { commentaire: '' };
  const changer = (n: number, p: Partial<{ ok: boolean; commentaire: string }>) => setReponses((x) => ({ ...x, [n]: { ...r(n), ...p } }));
  const complet = lignes.every((_, i) => r(i + 1).ok !== undefined && (r(i + 1).ok || r(i + 1).commentaire.trim()));
  const nbOk = lignes.filter((_, i) => r(i + 1).ok === true).length;
  const envoyerTout = () => {
    const l: LigneChecklist[] = lignes.map((_, i) => ({ n: i + 1, ok: r(i + 1).ok === true, commentaire: r(i + 1).ok ? '' : r(i + 1).commentaire.trim() }));
    void envoyer({ oui: l.every((x) => x.ok), checklist: l });
  };
  return (
    <>
      {lignes.map((l, i) => {
        const n = i + 1;
        const ok = r(n).ok;
        return (
          <div key={n} style={sousCarte} aria-label={`Test ${n}`}>
            <span className="flex items-center" style={{ gap: 10 }}>
              <Numero n={n} />
              <b style={{ fontSize: 15 }}>Test {n}</b>
            </span>
            <TroisColonnes l={l} />
            <div className="flex flex-wrap items-end" style={{ gap: 10 }}>
              <span role="group" aria-label={`Résultat du test ${n}`} className="flex" style={{ borderRadius: 10, overflow: 'hidden', border: `1px solid ${BORD}` }}>
                <button
                  type="button"
                  aria-pressed={ok === true}
                  onClick={() => changer(n, { ok: true })}
                  style={{ padding: '10px 20px', minHeight: 44, border: 'none', background: ok === true ? '#E7F3EC' : '#FFFFFF', color: '#2F7D4F', fontWeight: 700, fontSize: 14, fontFamily: 'inherit' }}
                >
                  OK
                </button>
                <button
                  type="button"
                  aria-pressed={ok === false}
                  onClick={() => changer(n, { ok: false })}
                  style={{ padding: '10px 20px', minHeight: 44, border: 'none', borderLeft: `1px solid ${BORD}`, background: ok === false ? '#FDECEA' : '#FFFFFF', color: '#B42318', fontWeight: 700, fontSize: 14, fontFamily: 'inherit' }}
                >
                  KO
                </button>
              </span>
              {ok === false && (
                <label className="flex flex-col" style={{ flex: '1 1 260px', gap: 4, fontSize: 12, color: GRIS }}>
                  Dis ce qui ne va pas : Claude corrige
                  <input type="text" value={r(n).commentaire} onChange={(e) => changer(n, { commentaire: e.target.value })} style={champ} />
                </label>
              )}
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center" style={{ gap: 12 }}>
        <button type="button" disabled={occupe || !complet} style={bouton(true, !occupe && complet)} onClick={envoyerTout}>
          Envoyer mes tests
        </button>
        <span style={{ fontSize: 13, color: GRIS }}>
          {nbOk}/{lignes.length} OK{complet ? '' : ' · chaque test OK ou KO (KO avec commentaire)'}
        </span>
      </div>
    </>
  );
}

function AvecCommentaire(props: { cle: string; libelle: string; oui: string; non: string; nonObligatoire?: boolean; confirmerNon?: string; envoyer: Envoyer; occupe: boolean }) {
  const [commentaire, setCommentaire] = useBrouillon(props.cle, '');
  const nonPossible = !props.occupe && (!props.nonObligatoire || !!commentaire.trim());
  return (
    <>
      <label className="flex flex-col" style={{ gap: 4, fontSize: 12, color: GRIS }}>
        {props.libelle}
        <textarea rows={2} value={commentaire} onChange={(e) => setCommentaire(e.target.value)} style={champ} />
      </label>
      <div className="flex flex-wrap" style={{ gap: 10 }}>
        <button type="button" disabled={props.occupe} style={bouton(true, !props.occupe)} onClick={() => void envoyer(true)}>
          {props.oui}
        </button>
        <button type="button" disabled={!nonPossible} style={bouton(false, nonPossible)} onClick={() => (!props.confirmerNon || window.confirm(props.confirmerNon)) && void envoyer(false)}>
          {props.non}
        </button>
      </div>
    </>
  );
  function envoyer(oui: boolean) {
    return props.envoyer({ oui, commentaire }).then((ok) => ok && setCommentaire(''));
  }
}

/** Écarts de la supervision du lot, en lecture. */
function Ecarts({ s }: { s: VueLot['supervision'] }) {
  if (!s) return null;
  return (
    <div style={sousCarte}>
      <span style={etiquette}>Supervision{s.maitre ? ` — à reporter dans ${s.maitre}` : ''}</span>
      {!s.ecarts.length && <span style={{ fontSize: 14, color: TEXTE }}>Rien ne dérive.</span>}
      {s.ecarts.map((e) => (
        <span key={e.id} data-ecart style={{ fontSize: 14, color: TEXTE }}>
          <b>{e.id}</b> : {e.texte}
          {e.proposition && <span style={{ color: GRIS }}> — proposition : {e.proposition}</span>}
        </span>
      ))}
      {s.nonControle.map((x) => (
        <span key={x} style={{ fontSize: 13, color: GRIS }}>Non contrôlé : {x}</span>
      ))}
    </div>
  );
}

const AUCUN_CHOIX: Record<string, { accepte?: boolean; motif: string }> = {};

/** Écarts tranchés un par un ; ceux sans décision restent ouverts. */
function Trancher({ v, envoyer, occupe }: { v: VueLot; envoyer: Envoyer; occupe: boolean }) {
  const [choix, setChoix] = useBrouillon(`${cleQuestion(v)}ecarts`, AUCUN_CHOIX);
  const ecarts = v.supervision?.ecarts ?? [];
  const changer = (id: string, p: Partial<{ accepte: boolean; motif: string }>) => setChoix((x) => ({ ...x, [id]: { ...(x[id] ?? { motif: '' }), ...p } }));
  const pris = ecarts.flatMap((e) => (choix[e.id]?.accepte === undefined ? [] : [{ id: e.id, accepte: choix[e.id]!.accepte!, motif: choix[e.id]!.motif.trim() }]));
  const incomplet = pris.some((x) => !x.accepte && !x.motif);
  return (
    <>
      <Ecarts s={v.supervision} />
      {ecarts.map((e) => (
        <div key={e.id} style={sousCarte} aria-label={`Décision ${e.id}`}>
          <b style={{ fontSize: 14 }}>{e.id}</b>
          <div className="flex flex-wrap" style={{ gap: 8 }}>
            <button type="button" aria-pressed={choix[e.id]?.accepte === true} style={bouton(choix[e.id]?.accepte === true)} onClick={() => changer(e.id, { accepte: true })}>
              Accepter
            </button>
            <button type="button" aria-pressed={choix[e.id]?.accepte === false} style={bouton(choix[e.id]?.accepte === false)} onClick={() => changer(e.id, { accepte: false })}>
              Refuser
            </button>
          </div>
          <input type="text" aria-label={`Motif pour ${e.id}`} placeholder="Motif (obligatoire pour refuser)" value={choix[e.id]?.motif ?? ''} onChange={(x) => changer(e.id, { motif: x.target.value })} style={champ} />
        </div>
      ))}
      <div>
        <button type="button" disabled={occupe || incomplet} style={bouton(true, !occupe && !incomplet)} onClick={() => void envoyer({ oui: pris.length > 0, ecarts: pris })}>
          {pris.length ? `Enregistrer mes ${pris.length} décision(s)` : 'Laisser les écarts ouverts'}
        </button>
      </div>
    </>
  );
}

/** « À toi de jouer » : ce que la tâche attend de David, selon l'étape. */
function AToiDeJouer({ v, envoyer, occupe }: { v: VueLot; envoyer: Envoyer; occupe: boolean }) {
  const t = v.tache!;
  const nbTests = v.plan?.checklist.length ?? 0;
  const entetes: Record<string, [string, string]> = {
    'valider-plan': [`À toi de jouer : valider le plan (v${v.plan?.version ?? 1})`, 'Non : je refais le plan avec ton commentaire.'],
    checklist: [`À toi de jouer : ${nbTests} test${nbTests > 1 ? 's' : ''}`, `Mes contrôles sont passés. Manipulations dans le dossier du lot${v.worktree ? ` : ${v.worktree}` : ''}.`],
    'hors-plan': ['À toi de jouer : fichiers hors du plan', 'La réponse de Claude touche des fichiers que le plan ne prévoit pas.'],
    'valider-lot': ['À toi de jouer : valider le lot', 'Oui : commit, push et demande de fusion. Non : retour au code avec ton motif.'],
    bloque: ['À toi de jouer : lot bloqué', `Reprise prévue à l'étape « ${NOMS_ETAPES[v.blocage?.reprise ?? ''] ?? v.blocage?.reprise ?? '?'} ».`],
  };
  entetes.trancher = ['À toi de jouer : écarts de supervision', 'Accepte ou refuse chaque écart ; ceux sans décision restent ouverts.'];
  const [titre, sous] = entetes[t.etape] ?? ['À toi de jouer', v.question ?? ''];
  let contenu: ReactNode;
  switch (t.etape) {
    case 'valider-plan':
      contenu = <PlanAValider key={`${t.id}-${v.plan?.version}`} v={v} envoyer={envoyer} occupe={occupe} />;
      break;
    case 'checklist':
      contenu = <Checklist key={`${t.id}-${v.passages.length}`} v={v} envoyer={envoyer} occupe={occupe} />;
      break;
    case 'hors-plan':
      contenu = (
        <>
          <code style={{ fontSize: 13 }}>{v.horsPlan?.join(', ')}</code>
          <AvecCommentaire cle={`${cleQuestion(v)}commentaire`} libelle="Commentaire (facultatif)" oui="Autoriser ces fichiers" non="Refuser (nouvel appel)" envoyer={envoyer} occupe={occupe} />
        </>
      );
      break;
    case 'valider-lot':
      contenu = (
        <>
          <Ecarts s={v.supervision} />
          {v.fiche ? (
            <div style={sousCarte}>
              {Object.entries(v.fiche).map(([r, x]) => (
                <div key={r} className="flex flex-col" style={{ gap: 4 }}>
                  <span style={etiquette}>{r}</span>
                  <span style={{ fontSize: 14, color: TEXTE, whiteSpace: 'pre-wrap' }}>{x}</span>
                </div>
              ))}
            </div>
          ) : (
            <span style={{ fontSize: 13, color: GRIS }}>Fiche du lot non lue.</span>
          )}
          <AvecCommentaire cle={`${cleQuestion(v)}commentaire`} libelle="Motif si tu refuses (obligatoire pour refuser)" oui="Valider le lot" non="Refuser : retour au code" nonObligatoire envoyer={envoyer} occupe={occupe} />
        </>
      );
      break;
    case 'bloque':
      contenu = (
        <>
          <pre className="m-0" style={{ fontSize: 12, whiteSpace: 'pre-wrap', color: '#B42318', background: '#FFFFFF', padding: 12, borderRadius: 10, border: '1px solid #EBDDC6' }}>
            {v.blocage?.raison}
          </pre>
          <AvecCommentaire cle={`${cleQuestion(v)}commentaire`}
            libelle="Consigne pour la reprise, ou motif de l'abandon (facultatif)"
            oui="Reprendre le lot"
            non="Abandonner le lot"
            confirmerNon="Abandonner le lot ? La tâche finit en échec."
            envoyer={envoyer}
            occupe={occupe}
          />
        </>
      );
      break;
    case 'trancher':
      contenu = <Trancher v={v} envoyer={envoyer} occupe={occupe} />;
      break;
    default:
      contenu = <span style={{ fontSize: 14 }}>{v.question}</span>;
  }
  return (
    <Carte titre={titre} sous={sous} style={fondAToi}>
      {contenu}
    </Carte>
  );
}

function Etat({ v }: { v: VueLot }) {
  const t = v.tache;
  if (!t) return <Carte titre="Lot pas encore lancé">{null}</Carte>;
  if (t.etat === 'finie') {
    const d = v.livraison?.demande;
    return (
      <Carte titre={t.issue === 'reussite' ? 'Lot validé' : 'Lot arrêté'}>
        {t.issue === 'reussite' ? (
          <span style={{ fontSize: 14 }}>
            Commit <code>{v.livraison?.commit?.slice(0, 7) ?? '?'}</code>
            {d && (
              <>
                {' '}
                · demande de fusion{' '}
                <a href={d.url} target="_blank" rel="noreferrer">
                  #{d.numero}
                </a>{' '}
                ({d.etat})
              </>
            )}
          </span>
        ) : (
          <span style={{ fontSize: 14, color: '#B42318' }}>{t.erreur ?? 'Tâche finie en échec.'}</span>
        )}
      </Carte>
    );
  }
  return (
    <Carte titre="Je travaille sur ce lot" sous={`Étape « ${NOMS_ETAPES[t.etape] ?? t.etape} »`}>
      <span style={{ fontSize: 14, color: GRIS }}>Rien à faire pour toi pour l'instant : cette page se met à jour toute seule.</span>
    </Carte>
  );
}

function Controles({ v }: { v: VueLot }) {
  const cases: { titre: string; valeur: string; detail: string; ton: 'ok' | 'ko' | 'attente' | 'neutre' }[] = [];
  for (const [nom, titre] of [
    ['P0', 'P0 · Build'],
    ['P1', 'P1 · Tests'],
  ] as const) {
    const p = v.portes?.[nom];
    cases.push(
      p
        ? { titre, valeur: p.statut === 'ok' ? 'OK' : 'KO', detail: `${p.commande} · ${duree(p.dureeMs)}`, ton: p.statut === 'ok' ? 'ok' : 'ko' }
        : { titre, valeur: '—', detail: 'pas encore lancé', ton: 'neutre' },
    );
  }
  const total = v.plan?.checklist.length ?? 0;
  const derniere = v.derniereChecklist;
  if (v.tache?.etape === 'checklist' && v.tache.etat === 'attente') cases.push({ titre: 'Tes tests', valeur: `0/${total}`, detail: 'à faire', ton: 'attente' });
  else if (derniere) {
    const ok = derniere.lignes.filter((l) => l.ok).length;
    cases.push({ titre: 'Tes tests', valeur: `${ok}/${derniere.lignes.length}`, detail: derniere.ok ? 'tous OK' : 'au moins un KO', ton: derniere.ok ? 'ok' : 'ko' });
  } else cases.push({ titre: 'Tes tests', valeur: total ? `0/${total}` : '—', detail: 'après les contrôles', ton: 'neutre' });
  cases.push({ titre: 'Corrections', valeur: `${v.correctionsPortes ?? 0}/${v.correctionsMax}`, detail: 'depuis le dernier retour au code', ton: 'neutre' });
  const fonds = { ok: ['#E7F3EC', '#2F7D4F'], ko: ['#FDECEA', '#B42318'], attente: ['#FDF0E1', '#9A4A0B'], neutre: ['#F1EEE7', '#4A515E'] } as const;
  return (
    <Carte titre="Contrôles" sous="lancés par moi, pas déclarés par l'IA">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
        {cases.map((c) => (
          <div key={c.titre} aria-label={c.titre} className="flex flex-col" style={{ padding: 14, borderRadius: 14, background: fonds[c.ton][0], gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: TEXTE }}>{c.titre}</span>
            <span className="font-titre" style={{ fontSize: 26, fontWeight: 700, color: fonds[c.ton][1] }}>
              {c.valeur}
            </span>
            <span style={{ fontSize: 12, color: TEXTE }}>{c.detail}</span>
          </div>
        ))}
      </div>
    </Carte>
  );
}

function Passages({ v }: { v: VueLot }) {
  if (!v.passages.length) return null;
  return (
    <Carte titre="Ce qui s'est passé" sous={`${v.passages.length} passage${v.passages.length > 1 ? 's' : ''}`}>
      <div className="flex flex-col" style={{ gap: 10, maxHeight: 520, overflowY: 'auto' }}>
        {v.passages.map((p) => {
          const issue = p.issue ? (NOMS_ISSUES[p.issue] ?? p.issue) : p.type === 'attente' ? 'en attente de toi' : 'en cours';
          const ko = ['echec', 'bloque', 'non', 'annule', 'interrompue'].includes(p.issue ?? '');
          return (
            <div key={p.id} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, fontSize: 14 }}>
              <span>
                <b>{NOMS_ETAPES[p.etape] ?? p.etape}</b> <span style={{ color: ko ? '#B42318' : GRIS }}>· {issue}</span>
                {p.resume && (
                  <>
                    <br />
                    <span style={{ color: TEXTE, fontSize: 13, overflowWrap: 'anywhere' }}>{p.resume}</span>
                  </>
                )}
              </span>
              <span style={{ fontSize: 12, color: GRIS, whiteSpace: 'nowrap' }}>
                {heure(p.debut)}
                {p.fin ? ` · ${duree(p.fin - p.debut)}` : ''}
              </span>
            </div>
          );
        })}
      </div>
    </Carte>
  );
}

function WidgetLot({ v, onFiche }: { v: VueLot; onFiche: () => void }) {
  const lignes: [string, ReactNode][] = [];
  if (v.lot.module) lignes.push(['Module', v.lot.module]);
  if (v.lot.type) lignes.push(['Type', v.lot.type]);
  if (v.origine) lignes.push(['Origine', v.origine]);
  if (v.demande) lignes.push(['Demande', <span style={{ whiteSpace: 'pre-wrap' }}>{v.demande.length > 400 ? `${v.demande.slice(0, 400)}…` : v.demande}</span>]);
  if (v.plan) lignes.push(['Plan', `v${v.plan.version} · ${v.plan.taches.length} tâche(s) · ${v.plan.fichiers.length} fichier(s)`]);
  if (v.touches?.length) lignes.push(['Changements', <code style={{ fontSize: 12 }}>{v.touches.join(', ')}</code>]);
  if (v.worktree) lignes.push(['Dossier', <code style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{v.worktree}</code>]);
  if (v.cout) lignes.push(['Coût', `${v.cout.appels} appel(s) d'IA · ${nb(v.cout.entree + v.cout.sortie)} tokens · ${duree(v.cout.dureeMs)}`]);
  return (
    <Carte titre="Le lot">
      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '8px 14px', fontSize: 14 }}>
        {lignes.map(([k, x]) => (
          <span key={k} style={{ display: 'contents' }}>
            <span style={{ color: GRIS }}>{k}</span>
            <span style={{ minWidth: 0 }}>{x}</span>
          </span>
        ))}
      </div>
      <button type="button" style={bouton(false)} onClick={onFiche}>
        Voir la fiche
      </button>
    </Carte>
  );
}

function WidgetDecision({ v, envoyer, annuler, occupe }: { v: VueLot; envoyer: Envoyer; annuler: () => void; occupe: boolean }) {
  const t = v.tache;
  const aValider = t?.etat === 'attente' && t.etape === 'valider-lot';
  const nbTests = v.plan?.checklist.length ?? 0;
  const raison = aValider
    ? 'Tes tests sont OK et la fiche est écrite.'
    : t?.etat === 'finie'
      ? 'Lot terminé.'
      : `Possible quand tes ${nbTests || ''} test${nbTests > 1 ? 's' : ''} sont OK et la fiche écrite.`;
  return (
    <Carte titre="Décision">
      <button type="button" disabled={!aValider || occupe} style={bouton(true, aValider && !occupe)} onClick={() => void envoyer({ oui: true })}>
        Valider le lot
      </button>
      <span style={{ fontSize: 13, color: GRIS }}>{raison}</span>
      <button
        type="button"
        disabled={!v.annulable || occupe}
        style={bouton(false, v.annulable && !occupe)}
        onClick={() => window.confirm(`Annuler le lot ${v.lot.id} ? Demande de fusion fermée, branches et dossier de travail retirés.`) && annuler()}
      >
        Annuler le lot (revert)
      </button>
      {!v.annulable && <span style={{ fontSize: 13, color: GRIS }}>Possible quand je ne travaille pas sur ce lot.</span>}
    </Carte>
  );
}

interface Props {
  /** Projet choisi dans la barre du haut (« tous » : tous les projets). */
  projet: string;
  /** Lot choisi (« projet/lot ») ; null : le premier (attentes d'abord). */
  choix: string | null;
  onChoisir: (cle: string) => void;
  /** Change à chaque événement du flux : la page relit. */
  tic: number;
  onNonConnecte: () => void;
  onFiche: (projet: string, lot: string) => void;
}

export function LotEnCours({ projet, choix, onChoisir, tic, onNonConnecte, onFiche }: Props) {
  const [lots, setLots] = useState<LotMene[] | null>(null);
  const [vue, setVue] = useState<VueLot | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);

  const visibles = (lots ?? []).filter((l) => projet === 'tous' || l.projet === projet);
  const cle = (l: LotMene) => `${l.projet}/${l.lot}`;
  const courant = visibles.find((l) => cle(l) === choix) ?? visibles[0];

  const echec = useCallback(
    (e: unknown) => {
      if (e instanceof ErreurNonConnecte) onNonConnecte();
      else setErreur(e instanceof Error ? e.message : String(e));
    },
    [onNonConnecte],
  );

  useEffect(() => {
    let actif = true;
    lireLotsMenes().then((l) => actif && setLots(l), echec);
    return () => {
      actif = false;
    };
  }, [tic, echec]);

  const projetCourant = courant?.projet;
  const lotCourant = courant?.lot;
  const relire = useCallback(async () => {
    if (!projetCourant || !lotCourant) return setVue(null);
    try {
      const v = await lireVueLot(projetCourant, lotCourant);
      setVue(v);
      oublierBrouillons(prefixeLot(v), v.tache?.etat === 'attente' ? cleQuestion(v) : undefined);
    } catch (e) {
      echec(e);
    }
  }, [projetCourant, lotCourant, echec]);

  useEffect(() => {
    void relire();
  }, [relire, tic]);

  const agir = async (action: () => Promise<unknown>): Promise<boolean> => {
    setOccupe(true);
    setErreur(null);
    try {
      await action();
      await relire();
      return true;
    } catch (e) {
      echec(e);
      await relire();
      return false;
    } finally {
      setOccupe(false);
    }
  };

  if (lots === null) return <Carte titre="Lot en cours">{erreur ? <Erreur texte={erreur} /> : <span style={{ fontSize: 14, color: GRIS }}>Lecture…</span>}</Carte>;
  if (!courant)
    return (
      <Carte titre="Lot en cours">
        <span style={{ fontSize: 14, color: GRIS }}>Aucun lot mené{projet === 'tous' ? '' : ' dans ce projet'} pour l'instant.</span>
        <Erreur texte={erreur} />
      </Carte>
    );

  // Dès qu'on touche au lot affiché, il reste affiché (et il est repris après un rechargement).
  const v = vue && vue.projet.id === courant.projet && vue.lot.id === courant.lot ? vue : null;
  const envoyer: Envoyer = (d) => (v?.tache ? agir(() => envoyerDecision(v.projet.id, v.lot.id, { ...d, tache: v.tache!.id, etape: v.tache!.etape })) : Promise.resolve(false));
  const annuler = () => v && void agir(() => annulerLeLot(v.projet.id, v.lot.id));
  const pastille = v ? pastilleLot(v) : null;
  const d = v?.livraison?.demande;
  const meta = v
    ? [v.branche, d && `MR #${d.numero}`, v.cout && `${nb(v.cout.entree + v.cout.sortie)} tokens`, v.tache && duree((v.tache.etat === 'finie' ? v.tache.majLe : Date.now()) - v.tache.creeLe)].filter(Boolean).join(' · ')
    : '';

  return (
    <div className="flex w-full flex-col" style={{ gap: 20 }}>
      {visibles.length > 1 && (
        <nav aria-label="Lots menés" className="flex flex-wrap" style={{ gap: 8 }}>
          {visibles.map((l) => {
            const actif = cle(l) === cle(courant);
            return (
              <button
                key={cle(l)}
                type="button"
                aria-current={actif ? 'true' : undefined}
                onClick={() => onChoisir(cle(l))}
                style={{ padding: '6px 12px', borderRadius: 16, border: `1px solid ${actif ? '#1E2A44' : BORD}`, background: actif ? '#1E2A44' : '#FFFFFF', color: actif ? '#FFFFFF' : '#1C1F26', fontSize: 13, fontWeight: 600, fontFamily: 'inherit' }}
              >
                {l.lot}
                {l.etat === 'attente' ? ' · à toi' : l.etat === 'finie' ? '' : ' · en cours'}
              </button>
            );
          })}
        </nav>
      )}
      <Erreur texte={erreur} />
      {!v ? (
        <Carte titre={courant.titre ?? courant.lot}>
          <span style={{ fontSize: 14, color: GRIS }}>Lecture…</span>
        </Carte>
      ) : (
        <div className="flex w-full flex-col" style={{ gap: 20 }} onPointerDownCapture={() => onChoisir(cle(courant))} onFocusCapture={() => onChoisir(cle(courant))}>
          <div className="flex flex-wrap items-end" style={{ gap: 12 }}>
            <div className="flex flex-col" style={{ flex: '1 1 400px', gap: 6 }}>
              <span style={{ fontSize: 13, color: GRIS }}>{[v.projet.nom, v.lot.module, v.lot.id].filter(Boolean).join(' › ')}</span>
              <div className="flex flex-wrap items-center" style={{ gap: 12 }}>
                <h1 className="m-0" style={{ fontSize: 28, fontWeight: 700 }}>
                  {v.lot.titre}
                </h1>
                {pastille && (
                  <span style={{ padding: '3px 10px', borderRadius: 10, background: pastille.fond, color: pastille.couleur, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {pastille.texte}
                  </span>
                )}
              </div>
            </div>
            {meta && <span style={{ fontSize: 13, color: GRIS }}>{meta}</span>}
          </div>
          <Frise v={v} />
          <div className="flex flex-wrap items-start" style={{ gap: 24 }}>
            <div className="flex min-w-0 flex-col" style={{ flex: '999 1 560px', gap: 20 }}>
              {v.tache?.etat === 'attente' ? <AToiDeJouer v={v} envoyer={envoyer} occupe={occupe} /> : <Etat v={v} />}
              <Controles v={v} />
              <Passages v={v} />
            </div>
            <aside aria-label="Widgets" className="flex flex-col" style={{ flex: '1 1 300px', maxWidth: 400, gap: 18 }}>
              <WidgetLot v={v} onFiche={() => onFiche(v.projet.id, v.lot.id)} />
              <WidgetDecision v={v} envoyer={envoyer} annuler={annuler} occupe={occupe} />
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
