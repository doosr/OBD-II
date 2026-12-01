import React, { useEffect, useRef } from 'react';

export default function ConfirmDialog({ open, title, children, confirmLabel, danger, onConfirm, onCancel, extraAction }) {
  const cancelRef = useRef(null);
  // Le parent se re-rend à chaque trame télémétrie : on garde onCancel dans une ref
  // pour ne pas relancer l'effet (et voler le focus) toutes les 1,2 s.
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!open) return undefined;
    cancelRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onCancelRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="confirm-title" className="modal-title">{title}</h3>
        <div className="modal-body">{children}</div>
        <div className="modal-actions">
          {extraAction}
          <div style={{ flex: 1 }} />
          <button ref={cancelRef} className="topbar-btn" onClick={onCancel}>
            Annuler
          </button>
          <button className={`action-btn ${danger ? 'danger' : ''}`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
