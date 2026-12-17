import React, { forwardRef } from 'react';
import { ClipboardList, Info } from 'lucide-react';
import SeverityBadge, { SEVERITIES } from './SeverityBadge';

const InteractionResults = forwardRef(function InteractionResults({ response, pending, loading, error = '', selectedCount = 0 }, ref) {
  const data = response?.data;
  const check = data?.check;
  const unresolved = [...(data?.unresolved || []), ...pending];
  const notices = [...new Set(unresolved.map(item => item.input))];
  const records = [...(check?.interactions || [])].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  return <section className="ddi-card ddi-results" aria-labelledby="ddi-results-title" aria-busy={loading}>
    <div className="ddi-section-heading">
      <div><span className="ddi-eyebrow">REFERENCE RESULTS</span><h2 id="ddi-results-title" tabIndex={-1} ref={ref}>Interaction overview</h2></div>
      <ClipboardList size={21} aria-hidden="true" />
    </div>
    {loading ? <p className="ddi-empty" role="status">Checking recorded interactions…</p> : error ? <div className="ddi-empty">
      <h3>Check not completed</h3><p>No result is available for the current selection. Resolve the error and try again.</p>
    </div> : !response ? <div className="ddi-empty">
      <div className="ddi-empty-icon"><ClipboardList size={28} aria-hidden="true" /></div>
      <h3>{selectedCount >= 2 ? 'Ready to check' : 'Add medicines to begin'}</h3><p>{selectedCount >= 2 ? 'Use Check interactions to compare the selected medicines.' : 'Select at least two medicines, then check their recorded interactions.'}</p>
      <p className="ddi-hint">Results will appear here. A missing record cannot rule out an interaction.</p>
    </div> : <>
      {(data?.complete === false || notices.length > 0) && <div className="ddi-notice" role="status">
        <strong>{data?.checked ? 'This check is incomplete.' : 'No interaction check was performed.'}</strong>
        <p>{data?.checked ? 'Only the confirmed medicines were checked.' : response.message}</p>
        {notices.length > 0 && <><p>Not checked:</p><ul>{notices.map(name => <li key={name} className="ddi-wrap">{name}</li>)}</ul></>}
      </div>}
      {check && <>
        <p className="ddi-hint">{check.checkedMedicines.length} medicines · {check.totalPairsChecked} unique {check.totalPairsChecked === 1 ? 'pair' : 'pairs'} checked</p>
        <div className="ddi-summary" aria-label="Recorded interaction counts by severity">
          {SEVERITIES.map(severity => <div key={severity} className="ddi-summary-item">
            <SeverityBadge severity={severity} /><strong aria-label={`${check.summary[severity]} ${severity} interactions`}>{check.summary[severity]}</strong>
          </div>)}
        </div>
        {records.length > 0 && <div className="ddi-records">
          {records.map(record => <article className="ddi-record" key={JSON.stringify([record.medicineA.id, record.medicineB.id])}>
            <SeverityBadge severity={record.severity} />
            <h3 className="ddi-wrap">{record.medicineA.genericName} <span className="ddi-pair-plus">+</span> {record.medicineB.genericName}</h3>
            {record.severity === 'unknown' && <p className="ddi-unknown">Recorded, severity not classified</p>}
            <p className="ddi-hint">Description not available in the reference data</p>
            <p className="ddi-advice">Consult your doctor or pharmacist. Do not stop any medicine without professional advice.</p>
          </article>)}
        </div>}
        {check.noRecordPairCount > 0 && <section className="ddi-no-record">
          <div className="ddi-notice-heading"><Info size={18} aria-hidden="true" /><h3>No interaction found in this database</h3></div>
          <p className="ddi-hint">{check.noRecordPairCount} of {check.totalPairsChecked} checked pairs have no record.</p>
          <p>Coverage is limited. Consult your doctor or pharmacist.</p>
          <details><summary>View pairs with no record ({check.noRecordPairCount})</summary>
            <ul>{check.pairsChecked.filter(pair => pair.status === 'no_record').map(pair => <li className="ddi-wrap" key={JSON.stringify([pair.medicineA.id, pair.medicineB.id])}>
              {pair.medicineA.genericName} + {pair.medicineB.genericName}
            </li>)}</ul>
          </details>
        </section>}
      </>}
    </>}
  </section>;
});

export default InteractionResults;
