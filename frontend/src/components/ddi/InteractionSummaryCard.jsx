import React, { useEffect, useState } from 'react';
import { CircleHelp, Info } from 'lucide-react';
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
  if (error || !selectedPatient?._id) {
    return <p className="ddi-card" role="status">{error ? 'Patient profiles are unavailable.' : 'Select a patient in Family Management.'}</p>;
  }
  // Remount on account/profile changes so the previous result cannot flash on screen.
  return <SavedResults key={[user?._id || user?.id, selectedPatient?._id].join('/')}
    profileId={selectedPatient._id} showPrescriptions={showPrescriptions} />;
}

function CheckOutcome({ summary, showPrescriptions }) {
  const { prescriptions, highestSeverity, prescriptionsWithInteractions } = summary;
  if (prescriptionsWithInteractions === 0) {
    const complete = prescriptions.every(rx => rx.status === 'complete');
    const Icon = complete ? Info : CircleHelp;
    let detail = 'No medicine pairs could be compared. Review the individual prescriptions for details.';
    if (complete) {
      detail = 'Coverage is limited. Consult your doctor or pharmacist.';
    } else if (summary.prescriptionsAnalyzed > 0) {
      detail = 'No interaction was found among the pairs checked. Some medicines or prescriptions could not be checked.';
    }
    return <div className="ddi-outcome" role="status">
      <Icon size={22} aria-hidden="true" />
      <div>
        <h2>{complete ? 'No interaction found in this database' : 'Interaction check incomplete'}</h2>
        <p>{detail}</p>
      </div>
    </div>;
  }

  // The summary covers the latest window even when the user pages through older records.
  const index = prescriptions.findIndex(rx => rx.interactions.some(hit => hit.severity === highestSeverity));
  const pair = prescriptions[index]?.interactions.find(hit => hit.severity === highestSeverity);
  return <div role="status" className="ddi-findings">
    <header>
      <h2>Interactions found in saved prescriptions</h2>
      {highestSeverity && <span className="ddi-highest">Highest severity <SeverityBadge severity={highestSeverity} /></span>}
    </header>
    {showPrescriptions && pair && <div className={`ddi-featured-pair ddi-badge-${pair.severity}`}>
      <span>Prescription #{index + 1}</span>
      <strong>{pair.medicineA.genericName} + {pair.medicineB.genericName}</strong>
      <p>Consult your doctor or pharmacist before taking these medicines together.</p>
    </div>}
  </div>;
}

function SavedResults({ profileId, showPrescriptions }) {
  const [response, setResponse] = useState(null);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    interactionService.summary(profileId, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setResponse(result);
    }).catch(error => {
      if (controller.signal.aborted || isCancelled(error)) return;
      setFailure(interactionError(error));
    });
    return () => controller.abort();
  }, [attempt, profileId]);

  if (failure) return <div className="ddi-card ddi-rx" role="alert">
    <p>{failure}</p>
    <button className="ddi-button ddi-button-outline" onClick={() => {
      setFailure(''); setAttempt(n => n + 1);
    }} type="button">Try again</button>
  </div>;
  if (!response) return <p className="ddi-card" role="status">Checking saved prescriptions…</p>;

  const summary = response.data;
  const { prescriptions, severityTotals } = summary;
  if (summary.analysisStatus === 'unavailable') {
    return <p className="ddi-card" role="alert">Interaction reference data is unavailable.</p>;
  }
  if (!prescriptions.length) return <p className="ddi-card" role="status">No saved prescriptions found for this patient profile.</p>;

  // The API's prescriptionsNotChecked also includes prescriptions over the medicine limit.
  const tooFew = prescriptions.filter(rx => rx.status === 'not_enough_medicines').length;
  const medicinesNotChecked = prescriptions.reduce((total, rx) => total + rx.notChecked.length, 0);

  return <div className="ddi-rx-stack">
    {response.demoLabel && <strong className="ddi-demo">{response.demoLabel}</strong>}
    <section className="ddi-card ddi-rx" aria-label="Drug interaction summary">
      {summary.truncated && <span className="ddi-eyebrow">Latest {summary.boundedToLatest} prescriptions</span>}
      <CheckOutcome summary={summary} showPrescriptions={showPrescriptions} />
      <p>Based on saved prescriptions. This does not confirm that you are currently taking these medicines.</p>
      <p>Analyzed {summary.prescriptionsAnalyzed} of {summary.totalPrescriptions} saved prescriptions.
        {summary.truncated && <> Summary covers only the latest {summary.boundedToLatest} prescriptions.</>}
      </p>
      <dl className="ddi-metrics" aria-live="polite">
        <div><dt>Analyzed</dt><dd>{summary.prescriptionsAnalyzed}</dd></div>
        <div><dt>With interactions</dt><dd>{summary.prescriptionsWithInteractions}</dd></div>
        <div><dt>Prescriptions with too few medicines</dt><dd>{tooFew}</dd></div>
      </dl>
      {medicinesNotChecked > 0 && <div className="ddi-notice" role="note">
        <strong>Medicines not checked: {medicinesNotChecked}</strong>
        <p>Check the spelling or use generic names.</p>
      </div>}
      <div className="ddi-summary">{SEVERITIES.map(level =>
        <div className="ddi-summary-item" key={level}>
          <SeverityBadge severity={level} /><strong>{severityTotals[level]}</strong>
        </div>)}</div>
      {severityTotals.unknown > 0 && <p>Unknown — Recorded, severity not classified.</p>}
      {prescriptions.some(p => p.status === 'partial') && <p>Some prescriptions were only partially checked.</p>}
      {!showPrescriptions && <>
        <p>Interactions across different prescriptions are not detected.</p>
        <p>{response.disclaimer}</p>
      </>}
    </section>
    {showPrescriptions && <PrescriptionHistory profileId={profileId} summary={summary} />}
  </div>;
}

function PrescriptionHistory({ profileId, summary }) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState('');
  const size = summary.boundedToLatest;
  useEffect(() => {
    if (page === 1) return;
    const controller = new AbortController();
    interactionService.prescriptions(profileId, page, size, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (data.analysisStatus === 'unavailable') setFailure('Interaction reference data is unavailable.');
        else setResult(data);
      }).catch(error => {
        if (!controller.signal.aborted && !isCancelled(error)) setFailure(interactionError(error));
      });
    return () => controller.abort();
  }, [profileId, page, size, attempt]);

  const records = page === 1 ? summary.prescriptions : result?.prescriptions;
  const pages = result?.pagination.totalPages ?? Math.ceil(summary.totalPrescriptions / size);
  const changePage = next => {
    setFailure('');
    setResult(null);
    setPage(next);
  };
  return <>
    {(page > 1 || summary.truncated) && <nav className="ddi-history" aria-label="Prescription history">
      <button type="button" className="ddi-button ddi-button-outline" disabled={page === 1}
        onClick={() => changePage(page - 1)}>Newer</button>
      <span role="status">Page {page} of {pages}</span>
      <button type="button" className="ddi-button ddi-button-outline" disabled={!records || page >= pages}
        onClick={() => changePage(page + 1)}>Older</button>
    </nav>}
    {failure ? <div role="alert">{failure} <button type="button" className="ddi-button" onClick={() => {
      setFailure(''); setAttempt(n => n + 1);
    }}>Try again</button></div> :
      !records ? <p role="status">Loading saved prescriptions…</p> :
      !records.length ? <p role="status">No prescriptions on this page.</p> :
      records.map((analysis, i) => <PrescriptionCard key={analysis.id} analysis={analysis}
        number={(page - 1) * size + i + 1} />)}
  </>;
}
