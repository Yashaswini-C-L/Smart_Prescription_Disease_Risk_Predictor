import React from 'react';
import { Plus, X } from 'lucide-react';

export default function ResolutionFeedback({ items, onConfirm, onDismiss, atLimit }) {
  if (!items.length) return null;
  return <section className="ddi-pending" aria-labelledby="ddi-pending-title">
    <h3 id="ddi-pending-title">Names needing your attention</h3>
    <p className="ddi-hint">These names are not included in an interaction check until you select a medicine.</p>
    {items.map(item => <div key={item.key} className="ddi-pending-item">
      <div className="ddi-row">
        <strong className="ddi-wrap">{item.input}</strong>
        <button type="button" className="ddi-icon-button" onClick={() => onDismiss(item.key)} aria-label={`Dismiss unresolved name ${item.input}`}><X size={16} aria-hidden="true" /></button>
      </div>
      {item.status === 'suggestions' ? <>
        <p className="ddi-hint">Did you mean…? Choose only the medicine you intended.</p>
        <ul className="ddi-suggestions">
          {item.candidates.map(candidate => <li key={candidate.medicine.id}>
            <button type="button" className="ddi-button ddi-button-outline ddi-candidate" disabled={atLimit}
              onClick={() => onConfirm(item.key, candidate.medicine)}>
              <Plus size={16} aria-hidden="true" /><span>Add {candidate.medicine.genericName}</span>
            </button>
          </li>)}
        </ul>
      </> : <p className="ddi-hint">No matching generic medicine found. Enter the generic name; brand names are not supported.</p>}
    </div>)}
  </section>;
}
