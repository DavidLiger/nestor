/** Nouvelle demande : saisie, proposition de Nestor, puis ajout au plan sur accord (bloc « Une demande ? »). */
import { useEffect, useState } from 'react';
import { ajouter, lirePlan, proposer, type Proposition, type VuePlan } from '../plan';
import { bouton, Carte, Erreur } from '../pages/LotEnCours';
import { useBrouillon } from '../saisie';
import { useAction } from './action';

const champ = { padding: '9px 12px', border: '1px solid #D6CFBF', borderRadius: 10, fontSize: 14, fontFamily: 'inherit', background: '#FFFFFF' } as const;
const GRIS = '#555D6B';
const AUCUNE: Proposition | null = null;

interface Props {
  titre: string;
  projet: string;
  onNonConnecte: () => void;
  onAjoute?: () => void;
}

export function Demande({ titre, projet, onNonConnecte, onAjoute }: Props) {
  const [demande, setDemande] = useBrouillon(`demande:${projet}`, '');
  const [prop, setProp] = useBrouillon<Proposition | null>(`proposition:${projet}`, AUCUNE);
  const [autre, setAutre] = useState('');
  const [plan, setPlan] = useState<VuePlan | null>(null);
  const [fait, setFait] = useState<string | null>(null);
  const { occupe, erreur, agir, echec } = useAction(onNonConnecte);

  useEffect(() => {
    let actif = true;
    setFait(null);
    setAutre('');
    lirePlan(projet).then((p) => actif && setPlan(p), echec);
    return () => {
      actif = false;
    };
  }, [projet, echec]);

  const envoyer = () =>
    agir(async () => {
      setFait(null);
      setProp((await proposer(projet, demande)).proposition);
    });
  const confirmer = () =>
    agir(async () => {
      const r = await ajouter(projet, prop!, autre || undefined);
      setFait(`Ajouté au plan : ${r.lot} (commit ${r.commit}, poussé sur main).`);
      setProp(null);
      setDemande('');
      setAutre('');
      onAjoute?.();
    });
  const aVenir = plan?.phases.flatMap((p) => p.lots).filter((l) => l.etat === 'a-venir') ?? [];

  if (plan?.maitre)
    return (
      <Carte titre={titre}>
        <span style={{ fontSize: 14, color: GRIS }}>Plan de {plan.nom} en lecture seule : le document maître est {plan.maitre}.</span>
      </Carte>
    );
  return (
    <Carte titre={titre}>
      <label className="flex flex-col" style={{ gap: 4, fontSize: 12, color: GRIS }}>
        Ta demande{plan ? ` · ${plan.nom}` : ''}
        <textarea rows={2} value={demande} onChange={(e) => (setDemande(e.target.value), setProp(null))} style={champ} />
      </label>
      {!prop && (
        <div>
          <button type="button" disabled={occupe || !demande.trim()} style={bouton(true, !occupe && !!demande.trim())} onClick={() => void envoyer()}>
            {occupe ? 'Je cherche sa place…' : 'Envoyer à Nestor'}
          </button>
        </div>
      )}
      {prop && (
        <div aria-label="Proposition" className="flex flex-col" style={{ gap: 8, fontSize: 14 }}>
          <span>
            Je l'ajoute au plan : <b>{autre ? `contenu de ${autre}` : prop.type === 'nouveau-lot' ? `nouveau lot ${prop.lot.id} (phase ${prop.phase}, ${prop.lot.module})` : `contenu de ${prop.lot}`}</b>
          </span>
          <span style={{ color: GRIS }}>{prop.type === 'nouveau-lot' ? `${prop.lot.titre} — ${prop.lot.contenu}${prop.lot.preuve ? ` · Preuve : ${prop.lot.preuve}` : ''}` : prop.apres}</span>
          <label className="flex flex-col" style={{ gap: 4, fontSize: 12, color: GRIS }}>
            Choisir un autre lot
            <select value={autre} onChange={(e) => setAutre(e.target.value)} style={champ}>
              <option value="">Garder la proposition</option>
              {aVenir.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.id} · {l.titre}
                </option>
              ))}
            </select>
          </label>
          <span style={{ fontSize: 13, color: GRIS }}>Au clic : copie mise à jour, puis commit et push du plan sur main.</span>
          <div className="flex flex-wrap" style={{ gap: 10 }}>
            <button type="button" disabled={occupe} style={bouton(true, !occupe)} onClick={() => void confirmer()}>
              Ajouter au plan
            </button>
            <button type="button" disabled={occupe} style={bouton(false, !occupe)} onClick={() => setProp(null)}>
              Abandonner la proposition
            </button>
          </div>
        </div>
      )}
      {fait && <span role="status" style={{ fontSize: 14, color: '#2F7D4F' }}>{fait}</span>}
      <Erreur texte={erreur} />
    </Carte>
  );
}
