import React from 'react';
import { FileText } from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';

export default function ClearDtcDialog({ open, count, onCancel, onConfirm, onOpenReport }) {
  return (
    <ConfirmDialog
      open={open}
      title={count > 0 ? `Effacer ${count} code(s) défaut ?` : 'Effacer les codes défaut ?'}
      confirmLabel="Effacer les codes"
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
        Contact mis, moteur à l’arrêt. Imprimez le rapport avant si vous devez garder une trace.
      </p>
    </ConfirmDialog>
  );
}
