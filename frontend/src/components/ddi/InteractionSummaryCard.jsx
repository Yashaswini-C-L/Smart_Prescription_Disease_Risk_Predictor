import React, { useEffect, useState } from 'react';
import { usePatient } from '../../services/PatientContext';
import { useAuth } from '../../services/AuthContext';
import { interactionService, interactionError, isCancelled } from '../../services/interactionService';
import SeverityBadge, { SEVERITIES } from './SeverityBadge';
import PrescriptionCard from './PrescriptionCard';
import './ddi.css';

export default function InteractionSummaryCard({ showPrescriptions = false }) {
  const { selectedPatient, loading, error } = usePatient();
  const { user } = useAuth() || {};
  if (loading) return <p role="status">Loading patient profile…</p>;
  if (error || (selectedPatient && selectedPatient.relationship !== 'self')) {
    return <p className="ddi-card" role="status">Interaction results are available only for your own profile.</p>;
  }
  // Remount on account/profile changes so the previous result cannot flash on screen.
  return <CurrentResults key={[user?._id || user?.id, selectedPatient?._id].join('/')}
    showPrescriptions={showPrescriptions} />;
}

function CurrentResults({ showPrescriptions }) {
  const [response, setResponse] = useState(null);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    interactionService.summary({ signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setResponse(result);
    }).catch(error => {
      if (controller.signal.aborted || isCancelled(error)) return;
      setFailure(error.response?.status === 503
        ? 'Prescription records are not available yet.' : interactionError(error));
    });
    return () => controller.abort();
  }, [attempt]);

  if (failure) return <div className="ddi-card ddi-rx" role="alert">
    <p>{failure}</p>
    <button className="ddi-button ddi-button-outline" onClick={() => {
      setFailure(''); setAttempt(n => n + 1);
    }} type="button">Try again</button>
  </div>;
  if (!response) return <p className="ddi-card" role="status">Checking current prescriptions…</p>;

  const summary = response.data;
  const { prescriptions, severityTotals, highestSeverity } = summary;
  if (!prescriptions.length) return <p className="ddi-card" role="status">No current prescriptions.</p>;
  return <div className="ddi-rx-stack">
    {response.demoLabel && <strong className="ddi-demo">{response.demoLabel}</strong>}
    <section className="ddi-card ddi-rx" aria-label="Drug interaction summary">
      <header><h2>Interaction summary</h2>
        {highestSeverity && <span className="ddi-highest">Highest severity <SeverityBadge severity={highestSeverity} /></span>}
      </header>
      <dl className="ddi-metrics" aria-live="polite">
        <div><dt>Analyzed</dt><dd>{summary.prescriptionsAnalyzed}</dd></div>
        <div><dt>With interactions</dt><dd>{summary.prescriptionsWithInteractions}</dd></div>
        <div><dt>Not checked</dt><dd>{summary.prescriptionsNotChecked}</dd></div>
      </dl>
      <div className="ddi-summary">{SEVERITIES.map(level =>
        <div className="ddi-summary-item" key={level}>
          <SeverityBadge severity={level} /><strong>{severityTotals[level]}</strong>
        </div>)}</div>
      {severityTotals.unknown > 0 && <p>Unknown — Recorded, severity not classified.</p>}
      {prescriptions.some(p => p.status === 'partial') && <p>Some prescriptions were only partially checked.</p>}
      {!showPrescriptions && <>
        <p>Only medicines within the same prescription are compared.</p>
        <p>{response.disclaimer}</p>
      </>}
    </section>
    {showPrescriptions && prescriptions.map((analysis, i) =>
      <PrescriptionCard key={analysis.id} analysis={analysis} number={i + 1} />)}
  </div>;
}
