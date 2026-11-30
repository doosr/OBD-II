import React from 'react';

export default function Toast({ toast }) {
  if (!toast) return null;
  const isOk = toast.type === 'ok';
  return (
    <div
      style={{
        position: 'fixed',
        bottom: 20,
        right: 20,
        zIndex: 9999,
        padding: '12px 20px',
        borderRadius: 10,
        fontSize: '0.85rem',
        backdropFilter: 'blur(10px)',
        border: `1px solid ${isOk ? 'rgba(0,230,118,0.45)' : 'rgba(255,23,68,0.45)'}`,
        background: isOk ? 'rgba(0,230,118,0.16)' : 'rgba(255,23,68,0.16)',
        color: isOk ? '#00e676' : '#ff1744',
        animation: 'slideUp 0.25s ease'
      }}
    >
      {toast.text}
    </div>
  );
}
