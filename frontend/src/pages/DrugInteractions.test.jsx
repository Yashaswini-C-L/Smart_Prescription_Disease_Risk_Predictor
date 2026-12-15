import React from 'react';
import { act, fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import DrugInteractions, { DISCLAIMER } from './DrugInteractions';
import InteractionResults from '../components/ddi/InteractionResults';
import fixture from '../components/ddi/__fixtures__/reference.json';
import { interactionService } from '../services/interactionService';

jest.mock('../services/interactionService', () => ({
  ...jest.requireActual('../services/interactionService'),
  interactionService: { search: jest.fn(), resolve: jest.fn(), check: jest.fn(), meta: jest.fn() }
}));

beforeEach(() => {
  jest.clearAllMocks();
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
  fireEvent.change(input(), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Add name', exact: true }));
  // A duplicate's chip already exists. Wait for this request to finish before
  // treating that chip as evidence of a completed addition or checking notices.
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Resolving…', exact: true })).not.toBeInTheDocument());
  await screen.findByRole('button', { name: `Remove ${name}`, exact: true });
}

async function choosePair(result) {
  for (const medicine of result.data.check.checkedMedicines) await add(medicine.genericName);
}

test('empty page always shows the disclaimer and loads actual source/citation', async () => {
  render(<DrugInteractions />);
  expect(screen.getByText(DISCLAIMER)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Check interactions' })).toBeDisabled();
  expect(await screen.findByText(fixture.meta.data.citation)).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Add medicines to begin' })).toBeVisible();
});

test('autocomplete debounces, aborts replaced requests and ignores stale results', async () => {
  jest.useFakeTimers();
  let finishOld;
  interactionService.search.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
  render(<DrugInteractions />);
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
  render(<DrugInteractions />);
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
  render(<DrugInteractions />);
  fireEvent.change(input(), { target: { value: 'zzzzzzzzzzzz' } });
  expect(screen.getByText('Searching the reference database…')).toBeVisible();
  expect(await screen.findByText(/No matching generic names/)).toBeVisible();
});

test('a real misspelling is never accepted until its suggestion is clicked', async () => {
  render(<DrugInteractions />);
  fireEvent.change(input(), { target: { value: 'metformn' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add name', exact: true }));
  expect(await screen.findByText(/Did you mean/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Remove Metformin' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add Metformin', exact: true }));
  expect(screen.getByRole('button', { name: 'Remove Metformin', exact: true })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Names needing your attention' })).not.toBeInTheDocument();
});

test('brand input stays unresolved and requests a generic name', async () => {
  render(<DrugInteractions />);
  fireEvent.change(input(), { target: { value: 'Panadol' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add name', exact: true }));
  expect((await screen.findAllByText(/brand names are not supported/)).length).toBeGreaterThan(0);
  expect(screen.getByLabelText('0 of 20 medicines selected')).toBeVisible();
});

test('duplicate IDs are not added and removal clears previous results', async () => {
  render(<DrugInteractions />);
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
  render(<DrugInteractions />);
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
  render(<DrugInteractions />);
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
  render(<DrugInteractions />);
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
  render(<DrugInteractions />);
  await choosePair(fixture.unknown);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  expect(await screen.findByText('Recorded, severity not classified')).toBeVisible();
  expect(screen.getByLabelText('1 unknown interactions')).toBeVisible();
  expect(screen.getByLabelText('0 minor interactions')).toBeVisible();
});

test('a real absent pair uses database-specific no-record wording', async () => {
  interactionService.check.mockResolvedValue(fixture.noRecord);
  render(<DrugInteractions />);
  await choosePair(fixture.noRecord);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  expect(await screen.findByRole('heading', { name: 'No interaction found in this database' })).toBeVisible();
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
  render(<DrugInteractions />);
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
  render(<DrugInteractions />);
  await choosePair(fixture.major);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  const signal = interactionService.check.mock.calls[0][1].signal;
  fireEvent.click(screen.getByRole('button', { name: 'Remove Warfarin' }));
  expect(signal.aborted).toBe(true);
  await act(async () => { finish(fixture.major); });
  expect(screen.queryByRole('heading', { name: 'Warfarin + Acetylsalicylic acid' })).not.toBeInTheDocument();
});

test('dose/form stripping is reported from the real resolver response', async () => {
  render(<DrugInteractions />);
  fireEvent.change(input(), { target: { value: 'metformin 500mg tablet' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add name', exact: true }));
  await screen.findByRole('button', { name: 'Remove Metformin' });
  expect(screen.getByText(/500mg, tablet/)).toBeVisible();
});

test('network and backend failures remain errors with an always-visible disclaimer', async () => {
  interactionService.meta.mockRejectedValue(new Error('Network Error'));
  interactionService.check.mockRejectedValue({ response: { status: 503 } });
  render(<DrugInteractions />);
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
  render(<DrugInteractions />);
  await choosePair(fixture.major);
  fireEvent.click(screen.getByRole('button', { name: 'Check interactions' }));
  await screen.findByRole('heading', { name: 'Warfarin + Acetylsalicylic acid' });
  expect(storage).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
  expect(info).not.toHaveBeenCalled();
});
