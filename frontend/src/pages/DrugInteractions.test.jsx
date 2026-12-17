import React from 'react';
import { act, fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import DrugInteractions, { DISCLAIMER, ManualChecker } from './DrugInteractions';
import InteractionSummaryCard from '../components/ddi/InteractionSummaryCard';
import { usePatient } from '../services/PatientContext';
import InteractionResults from '../components/ddi/InteractionResults';
import fixture from '../components/ddi/__fixtures__/reference.json';
import { interactionService } from '../services/interactionService';

jest.mock('../services/AuthContext', () => ({ useAuth: () => ({}) }));
jest.mock('../services/PatientContext', () => ({ usePatient: jest.fn() }));

jest.mock('../services/interactionService', () => ({
  ...jest.requireActual('../services/interactionService'),
  interactionService: { summary: jest.fn(), prescriptions: jest.fn(), search: jest.fn(), resolve: jest.fn(), check: jest.fn(), meta: jest.fn() }
}));

beforeEach(() => {
  jest.clearAllMocks();
  usePatient.mockReturnValue({ selectedPatient: { _id: 'self', relationship: 'self' } });
  interactionService.meta.mockResolvedValue(fixture.meta);
  interactionService.search.mockResolvedValue(fixture.search);
  interactionService.resolve.mockImplementation(async ([name]) => {
    if (name === 'metformn') return fixture.suggestions;
    if (name === 'Panadol') return fixture.brand;
    if (name === 'metformin 500mg tablet') return fixture.dose;
    if (!fixture.exact[name]) throw new Error('Test input absent from the real reference fixture');
    return fixture.exact[name];
  });
  interactionService.check.mockResolvedValue(fixture.major);
});

afterEach(() => { cleanup(); jest.restoreAllMocks(); jest.useRealTimers(); });
const input = () => screen.getByRole('combobox', { name: 'Generic medicine name' });

async function add(name) {
  const picker = within(screen.getByRole('form', { name: 'Add a medicine' }));
  fireEvent.change(picker.getByRole('combobox', { name: 'Generic medicine name' }), { target: { value: name } });
  fireEvent.click(picker.getByRole('button', { name: 'Add name', exact: true }));
  // A duplicate's chip already exists. Wait for this request to finish before
  // treating that chip as evidence of a completed addition or checking notices.
  await waitFor(() => expect(picker.queryByRole('button', { name: 'Resolving…', exact: true })).not.toBeInTheDocument());
  const remove = await screen.findByLabelText('Remove ' + name, { selector: 'button', exact: true });
  expect(remove).toHaveAccessibleName('Remove ' + name);
}

async function choosePair(result) {
  for (const medicine of result.data.check.checkedMedicines) await add(medicine.genericName);
}

test('empty page always shows the disclaimer and loads actual source/citation', async () => {
  render(<ManualChecker />);
  expect(screen.getByText(DISCLAIMER)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Check interactions' })).toBeDisabled();
  expect(await screen.findByText(fixture.meta.data.citation)).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Add medicines to begin' })).toBeVisible();
});

test('autocomplete debounces, aborts replaced requests and ignores stale results', async () => {
  jest.useFakeTimers();
  let finishOld;
  interactionService.search.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
  render(<ManualChecker />);
  fireEvent.change(input(), { target: { value: 'wa' } });
  await act(async () => { jest.advanceTimersByTime(200); });
  expect(interactionService.search).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(50); });
  const oldSignal = interactionService.search.mock.calls[0][1].signal;
  fireEvent.change(input(), { target: { value: 'war' } });
  expect(oldSignal.aborted).toBe(true);
  await act(async () => { finishOld({ ...fixture.search, data: { medicines: fixture.catalog.slice(0, 1) } }); });
  expect(screen.queryByRole('option', { name: fixture.catalog[0].genericName })).not.toBeInTheDocument();
  await act(async () => { jest.advanceTimersByTime(250); });
  expect(screen.getByRole('option', { name: 'Warfarin', exact: true })).toBeVisible();
  expect(interactionService.search).toHaveBeenLastCalledWith('war', expect.objectContaining({ signal: expect.any(AbortSignal) }));
});

test('combobox arrow keys, Escape and Enter support explicit selection', async () => {
  render(<ManualChecker />);
  fireEvent.change(input(), { target: { value: 'war' } });
  await screen.findByRole('option', { name: 'Warfarin', exact: true });
  fireEvent.keyDown(input(), { key: 'ArrowDown' });
  expect(input()).toHaveAttribute('aria-activedescendant');
  fireEvent.keyDown(input(), { key: 'Escape' });
  expect(input()).toHaveAttribute('aria-expanded', 'false');
  fireEvent.keyDown(input(), { key: 'ArrowDown' });
  fireEvent.keyDown(input(), { key: 'Enter' });
  expect(screen.getByRole('button', { name: 'Remove Warfarin', exact: true })).toBeVisible();
  expect(input()).toHaveFocus();
});

test('autocomplete loading and no-match states are announced', async () => {
  interactionService.search.mockResolvedValue({ ...fixture.search, data: { medicines: [] } });
  render(<ManualChecker />);
  fireEvent.change(input(), { target: { value: 'zzzzzzzzzzzz' } });
  expect(screen.getByText('Searching the reference database…')).toBeVisible();
  expect(await screen.findByText(/No matching generic names/)).toBeVisible();
});

test('a real misspelling is never accepted until its suggestion is clicked', async () => {
  render(<ManualChecker />);
  fireEvent.change(input(), { target: { value: 'metformn' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add name', exact: true }));
  expect(await screen.findByText(/Did you mean/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Remove Metformin' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add Metformin', exact: true }));
  expect(screen.getByRole('button', { name: 'Remove Metformin', exact: true })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Names needing your attention' })).not.toBeInTheDocument();
});

test('brand input stays unresolved and requests a generic name', async () => {
  render(<ManualChecker />);
  fireEvent.change(input(), { target: { value: 'Panadol' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add name', exact: true }));
  expect((await screen.findAllByText(/brand names are not supported/)).length).toBeGreaterThan(0);
  expect(screen.getByLabelText('0 of 20 medicines selected')).toBeVisible();
});

test('duplicate IDs are not added and removal clears previous results', async () => {
  render(<ManualChecker />);
  await choosePair(fixture.major);
  await add('Warfarin');
  expect(screen.getByText(/already selected/)).toBeVisible();
  expect(within(screen.getByRole('list', { name: 'Selected medicines' })).getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  await screen.findByRole('heading', { name: 'Warfarin + Acetylsalicylic acid' });
  fireEvent.click(screen.getByRole('button', { name: 'Remove Warfarin' }));
  expect(screen.queryByRole('heading', { name: 'Warfarin + Acetylsalicylic acid' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Check interactions' })).toBeDisabled();
});

test('duplicate addition waits for the current response even when its chip already exists', async () => {
  render(<ManualChecker />);
  await add('Warfarin');
  let release;
  interactionService.resolve.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  let completed = false;
  const adding = add('Warfarin').then(() => { completed = true; });
  // Flush the existing-element lookup's zero-delay wrapper, not the held response.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const completedBeforeResponse = completed;
  expect(screen.getByRole('button', { name: 'Resolving…', exact: true })).toBeDisabled();
  await act(async () => { release(fixture.exact.Warfarin); });
  await adding;
  expect(completedBeforeResponse).toBe(false);
  expect(screen.getByText(/already selected/)).toBeVisible();
  expect(within(screen.getByRole('list', { name: 'Selected medicines' })).getAllByRole('listitem')).toHaveLength(1);
});

test('20 actual catalog medicines are allowed; a 21st cannot be added until one is removed', async () => {
  render(<ManualChecker />);
  for (const medicine of fixture.catalog.slice(0, 20)) await add(medicine.genericName);
  expect(screen.getByLabelText('20 of 20 medicines selected')).toBeVisible();
  expect(input()).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Add name', exact: true })).toBeDisabled();
  fireEvent.change(input(), { target: { value: fixture.catalog[20].genericName } });
  fireEvent.submit(screen.getByRole('form', { name: 'Add a medicine' }));
  expect(interactionService.resolve).toHaveBeenCalledTimes(20);
  fireEvent.click(screen.getByRole('button', { name: `Remove ${fixture.catalog[0].genericName}`, exact: true }));
  expect(input()).toBeEnabled();
  await add(fixture.catalog[20].genericName);
  expect(screen.getByLabelText('20 of 20 medicines selected')).toBeVisible();
});

test('real major record displays severity, absent description, advice and focuses result heading', async () => {
  render(<ManualChecker />);
  await choosePair(fixture.major);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  await screen.findByRole('heading', { name: 'Warfarin + Acetylsalicylic acid' });
  expect(interactionService.check.mock.calls[0][0]).toEqual(fixture.major.data.check.checkedMedicines.map(m => m.id));
  expect(screen.getByText('Description not available in the reference data')).toBeVisible();
  expect(screen.getByText('Consult your doctor or pharmacist. Do not stop any medicine without professional advice.')).toBeVisible();
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Interaction overview' })).toHaveFocus());
});

test('real unknown severity is recorded but not classified, never minor', async () => {
  interactionService.check.mockResolvedValue(fixture.unknown);
  render(<ManualChecker />);
  await choosePair(fixture.unknown);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  expect(await screen.findByText('Recorded, severity not classified')).toBeVisible();
  expect(screen.getByLabelText('1 unknown interactions')).toBeVisible();
  expect(screen.getByLabelText('0 minor interactions')).toBeVisible();
});

test('a real absent pair uses database-specific no-record wording', async () => {
  interactionService.check.mockResolvedValue(fixture.noRecord);
  render(<ManualChecker />);
  await choosePair(fixture.noRecord);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  expect(await screen.findByRole('heading', { name: 'No interaction found in this database' })).toBeVisible();
  expect(screen.getByText('Coverage is limited. Consult your doctor or pharmacist.')).toBeVisible();
  expect(screen.queryByText('Description not available in the reference data')).not.toBeInTheDocument();
});

test('partial responses list unresolved input and retain only the matched check', () => {
  render(<InteractionResults response={fixture.partial} pending={[]} loading={false} />);
  expect(screen.getByText('This check is incomplete.')).toBeVisible();
  expect(screen.getByText('Panadol')).toBeVisible();
  expect(screen.getByText('Only the confirmed medicines were checked.')).toBeVisible();
});

test('pending free text remains visibly excluded when checking confirmed IDs', async () => {
  interactionService.check.mockResolvedValue(fixture.noRecord);
  render(<ManualChecker />);
  await choosePair(fixture.noRecord);
  fireEvent.change(input(), { target: { value: 'Panadol' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add name', exact: true }));
  await screen.findByRole('button', { name: 'Dismiss unresolved name Panadol' });
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  expect(await screen.findByText('This check is incomplete.')).toBeVisible();
  expect(screen.getByText('Not checked:')).toBeVisible();
});

test('changing the selection aborts an in-flight check and ignores its stale response', async () => {
  let finish;
  interactionService.check.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<ManualChecker />);
  await choosePair(fixture.major);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  const signal = interactionService.check.mock.calls[0][1].signal;
  fireEvent.click(screen.getByRole('button', { name: 'Remove Warfarin' }));
  expect(signal.aborted).toBe(true);
  await act(async () => { finish(fixture.major); });
  expect(screen.queryByRole('heading', { name: 'Warfarin + Acetylsalicylic acid' })).not.toBeInTheDocument();
});

test('dose/form stripping is reported from the real resolver response', async () => {
  render(<ManualChecker />);
  fireEvent.change(input(), { target: { value: 'metformin 500mg tablet' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add name', exact: true }));
  await screen.findByRole('button', { name: 'Remove Metformin' });
  expect(screen.getByText(/500mg, tablet/)).toBeVisible();
});

test('network and backend failures remain errors with an always-visible disclaimer', async () => {
  interactionService.meta.mockRejectedValue(new Error('Network Error'));
  interactionService.check.mockRejectedValue({ response: { status: 503 } });
  render(<ManualChecker />);
  expect(await screen.findByText('Unable to reach the interaction service. Check your connection and try again.')).toBeVisible();
  expect(screen.getByText(DISCLAIMER)).toBeVisible();
  await choosePair(fixture.major);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  expect(await screen.findByText('The interaction service is unavailable. Please try again.')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'No interaction found in this database' })).not.toBeInTheDocument();
});

test('DDI selections and results never write to browser storage or console', async () => {
  const storage = jest.spyOn(Storage.prototype, 'setItem');
  const log = jest.spyOn(console, 'log');
  const info = jest.spyOn(console, 'info');
  render(<ManualChecker />);
  await choosePair(fixture.major);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  await screen.findByRole('heading', { name: 'Warfarin + Acetylsalicylic acid' });
  expect(storage).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
  expect(info).not.toHaveBeenCalled();
});

function snapshot() {
  const prescriptions = ['major', 'unknown', 'noRecord'].map(key => {
    const { checkedMedicines, interactions } = fixture[key].data.check;
    return {
      id: key, date: '2026-12-16', medicinesInvolved: checkedMedicines,
      status: 'complete', notChecked: [], interactions: interactions.map(hit => ({
        ...hit, message: hit.severity === 'unknown' ? 'Recorded, severity not classified.' : hit.message
      })),
      message: interactions.length ? 'Potential drug interaction detected' : 'No interaction found in this database for this prescription',
      explanation: 'These medicines may interact when taken together.',
      recommendation: 'Recommendation: Consult your doctor or pharmacist before taking them together.',
      advice: 'Do not stop or change any medicine without professional advice.'
    };
  });
  prescriptions.push({
    id: 'single', date: '2026-12-16', status: 'not_enough_medicines',
    medicinesInvolved: prescriptions[0].medicinesInvolved.slice(0, 1),
    notChecked: [fixture.suggestions.data.items[0]], interactions: [], message: 'Not enough medicines to compare.'
  });
  return { data: { prescriptions, totalPrescriptions: 4, boundedToLatest: 20, prescriptionsAnalyzed: 3, prescriptionsNotChecked: 1,
    prescriptionsWithInteractions: 2, highestSeverity: 'major',
    severityTotals: { major: 1, moderate: 0, minor: 0, unknown: 1 } }, disclaimer: DISCLAIMER };
}

test('prescription view has no catalog, isolates cards and displays all outcomes', async () => {
  interactionService.summary.mockResolvedValue(snapshot());
  render(<DrugInteractions />);
  expect(screen.getByText('Checking saved prescriptions…')).toBeVisible();
  const cards = await screen.findAllByRole('article');
  expect(cards).toHaveLength(4);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(interactionService.search).not.toHaveBeenCalled();
  expect(within(cards[0]).getByText('Major')).toBeVisible();
  expect(within(cards[0]).getByText(/Recommendation: Consult/)).toBeVisible();
  expect(within(cards[1]).getByText('Recorded, severity not classified.')).toBeVisible();
  expect(within(cards[2]).getByText('No interaction found in this database for this prescription')).toBeVisible();
  expect(within(cards[3]).getByText('Not enough medicines to compare.')).toBeVisible();
  expect(within(cards[3]).getByText(/— not checked/)).toBeVisible();
  expect(screen.getByText(DISCLAIMER)).toBeVisible();
});

function singlePrescription(rx) {
  const result = snapshot();
  const checked = ['partial', 'complete'].includes(rx.status);
  const severityTotals = { major: 0, moderate: 0, minor: 0, unknown: 0 };
  rx.interactions.forEach(hit => { severityTotals[hit.severity]++; });
  Object.assign(result.data, {
    prescriptions: [rx], totalPrescriptions: 1, prescriptionsAnalyzed: Number(checked),
    prescriptionsNotChecked: Number(!checked), prescriptionsWithInteractions: Number(rx.interactions.length > 0),
    highestSeverity: rx.interactions[0]?.severity ?? null, severityTotals
  });
  interactionService.summary.mockResolvedValue(result);
  render(<DrugInteractions />);
  return screen.findByRole('region', { name: 'Drug interaction summary' });
}

test('a synonym shows its saved spelling and checked catalog name once beside a major finding', async () => {
  const rx = snapshot().data.prescriptions[0];
  rx.medicinesInvolved = rx.medicinesInvolved.map(m => m.genericName === 'Acetylsalicylic acid'
    ? { ...m, matchedVia: 'synonym', alias: 'Aspirin' } : m);
  await singlePrescription(rx);
  const card = within(await screen.findByRole('article'));
  expect(card.getByText('Aspirin (checked as Acetylsalicylic acid)')).toBeVisible();
  expect(card.getByText('Major')).toBeVisible();
  expect(card.getByText('Warfarin')).toBeVisible();
  expect(card.queryByText(/not checked/i)).toBeNull();
});

test('summary highlights the highest-severity pair even when another prescription comes first', async () => {
  const result = snapshot();
  const [major, unknown, ...others] = result.data.prescriptions;
  result.data.prescriptions = [unknown, major, ...others];
  interactionService.summary.mockResolvedValue(result);
  render(<DrugInteractions />);
  const card = within(await screen.findByRole('region', { name: 'Drug interaction summary' }));
  const hit = major.interactions[0];
  expect(card.getByText('Prescription #2')).toBeVisible();
  expect(card.getByText(`${hit.medicineA.genericName} + ${hit.medicineB.genericName}`)).toBeVisible();
  expect(card.getByRole('status')).toHaveTextContent('Major');
  expect(card.getByRole('status')).toHaveTextContent(/Consult your doctor or pharmacist/);
});

test('only fully checked prescriptions with no recorded interaction get the no-record heading', async () => {
  const card = await singlePrescription(snapshot().data.prescriptions[2]);
  expect(within(card).getByRole('heading')).toHaveTextContent('No interaction found in this database');
  expect(within(card).getByText('Coverage is limited. Consult your doctor or pharmacist.')).toBeVisible();
  expect(screen.getByRole('article')).toHaveTextContent('Coverage is limited. Consult your doctor or pharmacist.');
  expect(card).not.toHaveTextContent('Medicines not checked:');
  expect(card).not.toHaveTextContent('Check the spelling or use generic names.');
  expect(card).not.toHaveTextContent(/\bsafe\b/i);
});

test('a major warning remains visible with one unmatched medicine counted separately', async () => {
  const major = snapshot().data.prescriptions[0];
  const unmatched = fixture.brand.data.items[0];
  const card = await singlePrescription({ ...major, status: 'partial', notChecked: [unmatched] });

  expect(within(card).getByRole('status')).toHaveTextContent('Major');
  expect(within(card).getByText('Medicines not checked: 1')).toBeVisible();
  expect(within(card).getByText('Check the spelling or use generic names.')).toBeVisible();
  expect(within(card).getByText('Prescriptions with too few medicines').nextElementSibling).toHaveTextContent(/^0$/);
  expect(screen.getByRole('article')).toHaveTextContent(unmatched.input + ' — not checked');
});

test('summary adds unmatched entries across prescriptions and counts too few separately', async () => {
  const result = snapshot();
  const [major, unknown, , single] = result.data.prescriptions;
  Object.assign(major, { status: 'partial', notChecked: [fixture.brand.data.items[0]] });
  Object.assign(unknown, { status: 'partial', notChecked: [fixture.suggestions.data.items[0]] });
  single.notChecked = [];
  interactionService.summary.mockResolvedValue(result);
  render(<DrugInteractions />);
  const card = await screen.findByRole('region', { name: 'Drug interaction summary' });
  expect(within(card).getByText('Medicines not checked: 2')).toBeVisible();
  expect(within(card).getByText('Prescriptions with too few medicines').nextElementSibling).toHaveTextContent(/^1$/);
  expect(within(card).queryByText('Not checked')).toBeNull();
});

test('over-limit prescriptions do not inflate the too-few count', async () => {
  const rx = snapshot().data.prescriptions[3];
  const card = await singlePrescription({ ...rx, status: 'review_required', medicinesInvolved: fixture.catalog.slice(0, 21), notChecked: [],
    message: 'Review required. This prescription exceeds the limit of 20 distinct medicines.' });
  expect(within(card).getByText('Prescriptions with too few medicines').nextElementSibling).toHaveTextContent(/^0$/);
  expect(card).not.toHaveTextContent('Medicines not checked:');
});

test('a partial check cannot clear the entire prescription', async () => {
  const rx = snapshot().data.prescriptions[2];
  const card = await singlePrescription({ ...rx, status: 'partial', notChecked: [fixture.suggestions.data.items[0]] });
  expect(within(card).getByRole('heading')).toHaveTextContent('Interaction check incomplete');
  expect(screen.getByRole('article')).toHaveTextContent('No interaction found in this database for the medicines checked');
  expect(screen.queryByText(rx.message)).toBeNull();
});

test('a saved prescription without medicine names explains why the file alone cannot be checked', async () => {
  const rx = snapshot().data.prescriptions[3];
  const card = await singlePrescription({ ...rx, medicinesInvolved: [], notChecked: [] });
  expect(card).toHaveTextContent('Interaction check incomplete');
  expect(screen.getByRole('article')).toHaveTextContent('Names are not read from the file.');
  expect(screen.queryByText(/No interaction found/i)).toBeNull();
});

test('an unknown-only finding remains a recorded interaction', async () => {
  const card = await singlePrescription(snapshot().data.prescriptions[1]);
  expect(within(card).getByRole('status')).toHaveTextContent('Unknown');
  expect(card).toHaveTextContent('Recorded, severity not classified.');
  expect(screen.queryByText(/No interaction found/i)).toBeNull();
});

test('dashboard card shows counts without medicine cards and hides self data on a family profile', async () => {
  interactionService.summary.mockResolvedValue(snapshot());
  const view = render(<InteractionSummaryCard />);
  expect(await screen.findByText('With interactions')).toBeVisible();
  expect(screen.getByText('2')).toBeVisible();
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.queryByText(/Warfarin/i)).toBeNull();
  usePatient.mockReturnValue({ selectedPatient: { _id: 'family', relationship: 'parent' } });
  interactionService.summary.mockResolvedValueOnce({ data: { prescriptions: [] } });
  view.rerender(<InteractionSummaryCard />);
  expect(await screen.findByText('No saved prescriptions found for this patient profile.')).toBeVisible();
  expect(screen.queryByText('With interactions')).toBeNull();
  expect(interactionService.summary.mock.calls.map(call => call[0])).toEqual(['self', 'family']);
});

test.each([
  [{ response: { status: 500 } }, 'The interaction service is unavailable. Please try again.'],
  [new Error('Network Error'), 'Unable to reach the interaction service. Check your connection and try again.']
])('failure is distinct from a successful empty retry (%#)', async (failure, message) => {
  interactionService.summary.mockRejectedValueOnce(failure).mockResolvedValueOnce({ data: { prescriptions: [] } });
  render(<DrugInteractions />);
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.queryByText('No saved prescriptions found for this patient profile.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('No saved prescriptions found for this patient profile.')).toBeVisible();
});

test('no profile means no prescription request', () => {
  usePatient.mockReturnValue({ selectedPatient: null });
  render(<InteractionSummaryCard />);
  expect(screen.getByText(/Select a patient/)).toBeVisible();
  expect(interactionService.summary).not.toHaveBeenCalled();
});

test('an unavailable reference is not a zero or empty state', async () => {
  interactionService.summary.mockResolvedValueOnce({ data: { analysisStatus: 'unavailable', prescriptions: [] } });
  render(<InteractionSummaryCard />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Interaction reference data is unavailable.');
  expect(screen.queryByText('With interactions')).toBeNull();
});

test('recent totals stay visible when paging through older saved prescriptions', async () => {
  const recent = snapshot();
  Object.assign(recent.data, { totalPrescriptions: 21, truncated: true });
  interactionService.summary.mockResolvedValueOnce(recent);
  interactionService.prescriptions.mockResolvedValueOnce({
    data: { pagination: { totalPages: 2 }, prescriptions: recent.data.prescriptions.slice(-1) }
  });
  render(<DrugInteractions />);
  expect(await screen.findByText('Interactions found in saved prescriptions')).toBeVisible();
  expect(screen.getByText(/Based on saved prescriptions/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Older' }));
  expect(await screen.findByRole('article', { name: 'Prescription 21' })).toBeVisible();
  expect(interactionService.prescriptions).toHaveBeenCalledWith('self', 2, 20, expect.any(Object));
  expect(screen.getByText(/Analyzed 3 of 21/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Newer' }));
  expect(await screen.findByRole('article', { name: 'Prescription 1' })).toBeVisible();
});
