import React from 'react';
import { FileText } from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';

// mode 'all' : tous les codes moteur (mode 04). mode 'selection' : codes choisis (UDS 14),
// chacun dans son calculateur. Dans les deux cas c'est le boîtier qui efface, dans la voiture.
export default function ClearDtcDialog({ open, count, mode = 'all', codes = [], onCancel, onConfirm, onOpenReport }) {
  const selection = mode === 'selection';
  return (
    <ConfirmDialog
      open={open}
      title={
        selection
          ? `Effacer ${count} code(s) choisi(s) dans la voiture ?`
          : count > 0 ? `Effacer ${count} code(s) défaut ?` : 'Effacer les codes défaut ?'
      }
      confirmLabel={selection ? 'Effacer dans la voiture' : 'Effacer les codes'}
      danger
      onCancel={onCancel}
      onConfirm={onConfirm}
      extraAction={
        onOpenReport && (
          <button className="topbar-btn" onClick={onOpenReport}>
            <FileText size={14} /> Imprimer le rapport d’abord
          </button>
        )
      }
    >
      {selection ? (
        <>
          {codes.length > 0 && (
            <p className="mono" style={{ color: 'var(--orange)' }}>{codes.join(', ')}</p>
          )}
          <p>Le boîtier envoie l’effacement (UDS 14) à chaque calculateur concerné :</p>
          <ul>
            <li>
              beaucoup de calculateurs <strong>n’effacent pas un code seul</strong> : le résultat le dira, et vous pourrez
              effacer tous les codes de ce calculateur ;
            </li>
            <li>un code moteur effacé peut remettre des <strong>moniteurs OBD à « incomplet »</strong> ;</li>
            <li>après l’effacement, le boîtier relit les défauts : un code qui revient = panne toujours présente.</li>
          </ul>
        </>
      ) : (
        <>
          <p>L’effacement envoie le mode 04 au calculateur. Il va aussi :</p>
          <ul>
            <li>supprimer les <strong>données figées</strong> (freeze frame) ;</li>
            <li>
              remettre les <strong>moniteurs OBD à « incomplet »</strong> : le véhicule ne passera pas le contrôle technique
              avant un cycle de conduite complet ;
            </li>
            <li>éteindre le voyant moteur, qui se rallumera si la panne n’est pas réparée.</li>
          </ul>
          <p style={{ color: 'var(--text3)' }}>
            Le mode 04 efface les codes moteur / émissions. Les codes des autres calculateurs (ABS, airbags, carrosserie…)
            s’effacent depuis la page Moniteurs, carte « Calculateurs du véhicule ».
          </p>
        </>
      )}
      <p style={{ color: 'var(--text3)' }}>
        Contact mis, moteur à l’arrêt. La page ne change qu’après la réponse de la voiture. Imprimez le rapport avant si vous
        devez garder une trace.
      </p>
    </ConfirmDialog>
  );
}
