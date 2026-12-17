import React from 'react';
import SeverityBadge from './SeverityBadge';

export default function PrescriptionCard({ analysis, number }) {
  const { date, status, medicinesInvolved, notChecked, interactions } = analysis;
  const skipped = status === 'not_enough_medicines' || status === 'review_required';
  const missingNames = medicinesInvolved.length === 0 && notChecked.length === 0;
  return <article className="ddi-card ddi-rx" aria-label={`Prescription ${number}`}>
    <header>
      <h2>Prescription analysis <span>#{number}</span></h2>
      <time dateTime={date}>{new Date(date).toLocaleDateString('en-GB', {
        day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
      })}</time>
    </header>
    {skipped ? <div className="ddi-notice">
      <strong>{analysis.message}</strong>
      {missingNames && <p>No medicine names were saved. Enter generic names under Medicine Details when uploading a prescription. Names are not read from the file.</p>}
    </div> :
      <section className="ddi-rx-result">
        <h3>{status === 'partial' && !interactions.length
          ? 'No interaction found in this database for the medicines checked'
          : analysis.message}</h3>
        {interactions.length === 0 ? <p>Coverage is limited. Consult your doctor or pharmacist.</p> : <>
          <p>{analysis.explanation}</p>
          <ul>{interactions.map(hit => <li key={hit.medicineA.id + '/' + hit.medicineB.id}>
            <div><strong>{hit.medicineA.genericName} + {hit.medicineB.genericName}</strong>
              {hit.severity === 'unknown' && <p>{hit.message}</p>}
            </div>
            <SeverityBadge severity={hit.severity} />
          </li>)}</ul>
          <p><strong>{analysis.recommendation}</strong></p>
        </>}
      </section>}
    {!missingNames && <section>
      <h3>Medicines involved</h3>
      {medicinesInvolved.length > 0 && <ul className="ddi-rx-list">
        {medicinesInvolved.map(m => <li key={m.id}>
          {m.matchedVia === 'synonym' ? `${m.alias} (checked as ${m.genericName})` : m.genericName}
        </li>)}
      </ul>}
      {notChecked.length > 0 && <div className="ddi-notice">
        <strong>Some medicines were not checked.</strong>
        <ul>{notChecked.map((item, i) => <li key={i}>{item.input} — not checked</li>)}</ul>
      </div>}
    </section>}
    <p>{analysis.advice}</p>
  </article>;
}
