import React, { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { Search, Plus, Check } from 'lucide-react';
import { interactionService, interactionError, isCancelled } from '../../services/interactionService';

const MedicinePicker = forwardRef(function MedicinePicker({ onPick, onResolve, selectedIds, atLimit }, forwardedRef) {
  const [text, setText] = useState('');
  const [options, setOptions] = useState([]);
  const [state, setState] = useState('idle');
  const [error, setError] = useState('');
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [resolving, setResolving] = useState(false);
  const inputRef = useRef(null);
  const resolution = useRef(null);
  const serial = useRef(0);
  const uid = useId();
  const listId = `${uid}-options`;
  const query = text.trim();
  const open = focused && query.length >= 2 && !atLimit;

  useEffect(() => {
    const controller = new AbortController();
    const requestId = ++serial.current;
    setActive(-1);
    setOptions([]);
    setError('');
    if (query.length < 2 || atLimit) { setState('idle'); return () => controller.abort(); }
    setState('loading');
    const timer = setTimeout(async () => {
      try {
        const response = await interactionService.search(query, { signal: controller.signal });
        if (!controller.signal.aborted && requestId === serial.current) {
          setOptions(response.data.medicines);
          setState('done');
        }
      } catch (failure) {
        if (!controller.signal.aborted && !isCancelled(failure) && requestId === serial.current) {
          setError(interactionError(failure)); setState('error');
        }
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, atLimit]);

  useEffect(() => () => resolution.current?.abort(), []);
  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${uid}-option-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open, uid]);

  const choose = medicine => {
    onPick(medicine);
    setText(''); setFocused(false); setActive(-1);
    inputRef.current?.focus();
  };

  const submit = async event => {
    event.preventDefault();
    if (!query || atLimit || resolving) return;
    resolution.current?.abort();
    const controller = new AbortController();
    resolution.current = controller;
    setResolving(true); setFocused(false);
    try {
      const added = await onResolve(query, controller.signal);
      if (!controller.signal.aborted && added) setText('');
    } finally {
      if (!controller.signal.aborted) setResolving(false);
    }
  };

  return <form onSubmit={submit} className="ddi-picker" aria-label="Add a medicine">
    <label htmlFor={`${uid}-input`} className="ddi-label">Generic medicine name</label>
    <div className="ddi-search-row">
      <div className="ddi-input-wrap">
        <Search size={18} aria-hidden="true" className="ddi-search-icon" />
        <input id={`${uid}-input`} ref={node => {
          inputRef.current = node;
          if (typeof forwardedRef === 'function') forwardedRef(node);
          else if (forwardedRef) forwardedRef.current = node;
        }} type="text" role="combobox" aria-autocomplete="list" aria-haspopup="listbox"
          aria-controls={listId} aria-expanded={open}
          aria-activedescendant={open && active >= 0 && options[active] ? `${uid}-option-${active}` : undefined}
          aria-describedby={`${uid}-hint ${uid}-search-state`}
          autoComplete="off" spellCheck="false" maxLength={100} disabled={atLimit}
          placeholder="Search a generic name" value={text}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChange={event => {
            resolution.current?.abort(); setResolving(false);
            setText(event.target.value); setFocused(true); setActive(-1);
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); setFocused(false); setActive(-1); }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault(); setFocused(true);
              if (options.length) setActive(current => event.key === 'ArrowDown'
                ? (current + 1) % options.length : (current <= 0 ? options.length - 1 : current - 1));
            }
            if (event.key === 'Enter' && open && active >= 0 && options[active]) {
              event.preventDefault(); choose(options[active]);
            }
          }} />
      </div>
      <button type="submit" className="ddi-button ddi-button-outline" disabled={!query || resolving || atLimit}>
        <Plus size={16} aria-hidden="true" />{resolving ? 'Resolving…' : 'Add name'}
      </button>
    </div>
    <p id={`${uid}-hint`} className="ddi-hint">Search with at least 2 characters, or use Add name to resolve a spelling. Generic names only.</p>
    <div id={`${uid}-search-state`} className="ddi-hint" role="status" aria-live="polite">
      {atLimit ? '20 medicines selected. Remove one before adding another.' : open && state === 'loading' ? 'Searching the reference database…' :
        open && state === 'done' && !options.length ? 'No matching generic names. Use Add name to check for suggestions.' :
        open && state === 'done' ? `${options.length} matches available. Use arrow keys and Enter to select.` : ''}
    </div>
    {open && error && <p className="ddi-error" role="alert">{error}</p>}
    {open && <ul id={listId} role="listbox" aria-label="Matching generic medicines" className={options.length ? 'ddi-options' : 'ddi-options-empty'}>
      {options.map((medicine, index) => <li id={`${uid}-option-${index}`} key={medicine.id}
        role="option" aria-selected={active === index} className={`ddi-option ${active === index ? 'ddi-option-active' : ''}`}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(medicine)}>
        <span>{medicine.genericName}</span>
        {selectedIds.has(medicine.id) && <span className="ddi-added"><Check size={14} aria-hidden="true" />Added</span>}
      </li>)}
    </ul>}
  </form>;
});

export default MedicinePicker;
