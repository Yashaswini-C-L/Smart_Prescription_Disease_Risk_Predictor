import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Info, ShieldCheck, Trash2, X } from 'lucide-react';
import InteractionSummaryCard from '../components/ddi/InteractionSummaryCard';
import MedicinePicker from '../components/ddi/MedicinePicker';
import ResolutionFeedback from '../components/ddi/ResolutionFeedback';
import InteractionResults from '../components/ddi/InteractionResults';
import { interactionService, interactionError, isCancelled } from '../services/interactionService';
import '../components/ddi/ddi.css';

export const DISCLAIMER = 'Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice.';

const SHOW_MANUAL_CHECK = false;

export default function DrugInteractions() {
  if (SHOW_MANUAL_CHECK) return <ManualChecker />;
  return <div className="ddi-page">
    <header className="ddi-page-heading">
      <div>
        <p className="ddi-eyebrow">CURRENT PRESCRIPTIONS</p>
        <h1>Drug Interaction Check</h1>
        <p>Each prescription is checked separately. Interactions across different prescriptions are not detected.</p>
      </div>
      <span className="ddi-source-tag"><ShieldCheck size={16} aria-hidden="true" /> DDInter</span>
    </header>
    <InteractionSummaryCard showPrescriptions />
    <aside className="ddi-notice">{DISCLAIMER}</aside>
    <ReferenceNote />
  </div>;
}

function ReferenceNote() {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState('');
  const [metaAttempt, setMetaAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setMetaError('');
    interactionService.meta({ signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setMeta(result.data);
    }).catch(failure => {
      if (!controller.signal.aborted && !isCancelled(failure)) setMetaError(interactionError(failure));
    });
    return () => controller.abort();
  }, [metaAttempt]);

  return (
    <footer className="ddi-reference" aria-label="Reference source and citation">
      {meta ? <><h2>Reference source · {meta.source}</h2><p className="ddi-citation">{meta.citation}</p>
        <details><summary>Dataset version and attribution</summary><p className="ddi-version">{meta.datasetVersion}</p>
          <p>DDInter 2.0, © Computational Biology &amp; Drug Design Group. <a href="https://ddinter2.scbdd.com/download/" target="_blank" rel="noreferrer">Original data</a> · <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a> · <a href="https://ddinter2.scbdd.com/terms/" target="_blank" rel="noreferrer">Source disclaimer</a></p>
          <p>Raw CSVs unchanged. Names normalized and duplicate pairs consolidated for this academic project. Adapted reference data uses the same license.</p>
        </details></> : metaError ? <><h2>Reference details unavailable</h2><p role="alert">{metaError}</p>
        <button type="button" className="ddi-text-button" onClick={() => setMetaAttempt(attempt => attempt + 1)}>Retry reference details</button></> : <p role="status">Loading DDInter source and citation…</p>}
    </footer>
  );
}

export function ManualChecker() {
  const [selected, setSelected] = useState([]);
  const [pending, setPending] = useState([]);
  const [response, setResponse] = useState(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const selectedRef = useRef([]);
  const checkRequest = useRef(null);
  const pendingKey = useRef(0);
  const pickerRef = useRef(null);
  const resultsRef = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; checkRequest.current?.abort(); };
  }, []);

  const replaceSelection = useCallback(next => {
    checkRequest.current?.abort();
    selectedRef.current = next;
    setSelected(next); setResponse(null); setChecking(false); setError('');
  }, []);

  const addMedicine = useCallback(medicine => {
    if (selectedRef.current.some(item => item.id === medicine.id)) {
      setNotice('That medicine is already selected. No duplicate was added.');
      return false;
    }
    if (selectedRef.current.length >= 20) {
      setNotice('You can select up to 20 medicines. Remove one before adding another.');
      return false;
    }
    replaceSelection([...selectedRef.current, medicine]);
    setNotice(`Medicine added. ${selectedRef.current.length} of 20 selected.`);
    return true;
  }, [replaceSelection]);

  const resolveName = async (input, signal) => {
    setError('');
    try {
      const result = await interactionService.resolve([input], { signal });
      if (signal.aborted || !mounted.current) return false;
      const item = result.data.items[0];
      if (!item) return false;
      if (item.status === 'matched') {
        const added = addMedicine(item.medicine);
        if (added && item.stripped?.length) setNotice(`Medicine added. Recognized dose or form text removed: ${item.stripped.join(', ')}.`);
        return added;
      }
      const key = ++pendingKey.current;
      setPending(previous => previous.some(entry => entry.input === item.input) ? previous : [...previous, { ...item, key }]);
      setNotice(item.status === 'suggestions' ? 'Suggestions need your confirmation. No medicine was added.' : 'No matching generic medicine found. Enter the generic name; brand names are not supported.');
      return false;
    } catch (failure) {
      if (!signal.aborted && mounted.current && !isCancelled(failure)) setError(interactionError(failure));
      return false;
    }
  };

  const check = async () => {
    if (selectedRef.current.length < 2 || checking) return;
    checkRequest.current?.abort();
    const controller = new AbortController();
    checkRequest.current = controller;
    setChecking(true); setResponse(null); setError(''); setNotice('Checking recorded interactions.');
    try {
      const result = await interactionService.check(selectedRef.current.map(item => item.id), { signal: controller.signal });
      if (controller.signal.aborted || !mounted.current) return;
      setResponse(result);
      const checked = result.data.check;
      setNotice(checked ? `${checked.interactions.length} recorded ${checked.interactions.length === 1 ? 'interaction' : 'interactions'} across ${checked.totalPairsChecked} ${checked.totalPairsChecked === 1 ? 'pair' : 'pairs'}. ${checked.noRecordPairCount} ${checked.noRecordPairCount === 1 ? 'pair has' : 'pairs have'} no record.${!result.data.complete || result.data.unresolved?.length || pending.length ? ' Some inputs were not checked.' : ''}` : result.message);
      // Run after the result heading is rendered; the timeout stores no health input.
      setTimeout(() => { if (!controller.signal.aborted && mounted.current) resultsRef.current?.focus(); }, 0);
    } catch (failure) {
      if (!controller.signal.aborted && mounted.current && !isCancelled(failure)) {
        setError(interactionError(failure)); setNotice('The interaction check could not be completed.');
      }
    } finally {
      if (!controller.signal.aborted && mounted.current) setChecking(false);
    }
  };

  return <div className="ddi-page">
    <header className="ddi-page-heading">
      <div><p className="ddi-eyebrow">MEDICINE REFERENCE</p><h1>Drug interactions</h1>
        <p>Compare your selected medicines with recorded DDInter interactions.</p></div>
      <span className="ddi-source-tag"><ShieldCheck size={17} aria-hidden="true" />Generic names only</span>
    </header>

    <aside className="ddi-disclaimer" aria-label="Medical disclaimer">
      <Info size={20} aria-hidden="true" /><p>{DISCLAIMER}</p>
    </aside>

    <div className="ddi-workspace">
      <section className="ddi-card ddi-selection" aria-labelledby="ddi-selection-title">
        <div className="ddi-section-heading"><div><span className="ddi-eyebrow">01 / SELECT</span><h2 id="ddi-selection-title">Your medicines</h2></div>
          <span className="ddi-counter" aria-label={`${selected.length} of 20 medicines selected`}>{selected.length} / 20</span></div>
        <MedicinePicker ref={pickerRef} onPick={addMedicine} onResolve={resolveName}
          selectedIds={new Set(selected.map(item => item.id))} atLimit={selected.length >= 20} />

        <div className="ddi-selected-area">
          <div className="ddi-row"><h3>Selected medicines</h3>{selected.length > 0 && <button className="ddi-text-button" type="button" onClick={() => {
            replaceSelection([]); setNotice('Selected medicines cleared.'); pickerRef.current?.focus();
          }}><Trash2 size={14} aria-hidden="true" />Clear all</button>}</div>
          {selected.length ? <ul className="ddi-chips" aria-label="Selected medicines">
            {selected.map(medicine => <li className="ddi-chip" key={medicine.id}>
              <span>{medicine.genericName}</span><button type="button" aria-label={`Remove ${medicine.genericName}`} onClick={() => {
                replaceSelection(selectedRef.current.filter(item => item.id !== medicine.id));
                setNotice(`Medicine removed. ${selectedRef.current.length} of 20 selected.`);
                setTimeout(() => pickerRef.current?.focus(), 0);
              }}><X size={15} aria-hidden="true" /></button>
            </li>)}
          </ul> : <p className="ddi-selected-empty">No medicines selected yet.</p>}
        </div>

        <ResolutionFeedback items={pending} atLimit={selected.length >= 20}
          onDismiss={key => { setPending(items => items.filter(item => item.key !== key)); pickerRef.current?.focus(); }}
          onConfirm={(key, medicine) => {
            const accepted = addMedicine(medicine);
            if (accepted || selectedRef.current.some(item => item.id === medicine.id)) setPending(items => items.filter(item => item.key !== key));
            pickerRef.current?.focus();
          }} />

        <button className="ddi-button ddi-button-primary ddi-check" type="button" disabled={selected.length < 2 || checking} onClick={check}>
          {checking ? 'Checking…' : 'Check interactions'}<ArrowRight size={18} aria-hidden="true" />
        </button>
        <p className="ddi-hint">Select 2–20 medicines. Only confirmed selections are checked.</p>
        <p className="ddi-feedback" role="status" aria-live="polite" aria-atomic="true">{notice}</p>
        {error && <p className="ddi-error" role="alert">{error}</p>}
      </section>
      <InteractionResults ref={resultsRef} response={response} pending={pending} loading={checking} error={error} selectedCount={selected.length} />
    </div>

    <ReferenceNote />
  </div>;
}
