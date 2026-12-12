// A text box with a dropdown list under it: pick a ready-made option, or type anything. Used for column types,
// where there are common choices (`uuid`, `varchar(255)`) but any text is allowed (`varchar(120)`, `ref(users)[]`).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { TypeGroup } from '../core/dbTypes.ts';
import { Icon } from './ui.tsx';

interface Props {
  value: string;
  groups: TypeGroup[];
  ariaLabel: string;
  className?: string;
  style?: CSSProperties;
  placeholder?: string;
  autoFocus?: boolean;
  /** Show the list as soon as the box appears, not only after a click. */
  openOnMount?: boolean;
  selectOnFocus?: boolean;
  /** Draw the chevron button inside the box. */
  chevron?: boolean;
  /** An option was chosen from the list. */
  onPick: (value: string) => void;
  /** Typed text was accepted (Enter or leaving the box). Not called when it is unchanged. Ignored when `onKeyDown` and `onBlur` are given. */
  onCommit?: (value: string) => void;
  /** Keys the list did not use (Enter, Escape, Tab). When given, the owner decides what they do. */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: (e: FocusEvent<HTMLInputElement>) => void;
}

export function ComboInput(p: Props) {
  const input = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(!!p.openOnMount);
  const [typed, setTyped] = useState<string | null>(null);
  const [hi, setHi] = useState(-1);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null);

  // Typing narrows the list; until something is typed, the whole list is shown.
  const q = typed?.trim().toLowerCase() ?? '';
  const groups = useMemo(() => (q ? p.groups.map((g) => ({ ...g, types: g.types.filter((t) => t.toLowerCase().includes(q)) })).filter((g) => g.types.length) : p.groups), [p.groups, q]);
  const flat = useMemo(() => groups.flatMap((g) => g.types), [groups]);
  const custom = typed !== null && typed.trim() !== '' && !flat.includes(typed.trim());

  const position = () => {
    const r = input.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.max(r.width, 220);
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
    if (window.innerHeight - r.bottom < 260 && r.top > 260) setPlace({ left, bottom: window.innerHeight - r.top + 4, width });
    else setPlace({ left, top: r.bottom + 4, width });
  };
  useLayoutEffect(() => { if (open) position(); }, [open, typed]);
  useEffect(() => {
    if (!open) return;
    const move = () => position();
    window.addEventListener('resize', move);
    window.addEventListener('scroll', move, true);
    return () => { window.removeEventListener('resize', move); window.removeEventListener('scroll', move, true); };
  }, [open]);
  useEffect(() => { pop.current?.querySelector<HTMLElement>('[data-hi="true"]')?.scrollIntoView({ block: 'nearest' }); }, [hi, open]);

  const text = () => input.current?.value ?? '';
  const close = () => { setOpen(false); setHi(-1); };
  const pick = (v: string) => { close(); setTyped(null); p.onPick(v); };

  return (
    <div className={`combo ${p.chevron === false ? '' : 'has-chevron'}`}>
      <input
        ref={input} key={p.value} className={p.className} style={p.style} defaultValue={p.value} aria-label={p.ariaLabel} placeholder={p.placeholder}
        role="combobox" aria-expanded={open} aria-autocomplete="list" autoComplete="off" spellCheck={false} autoFocus={p.autoFocus}
        onFocus={(e) => { if (p.selectOnFocus) e.currentTarget.select(); }}
        onMouseDown={() => setOpen(true)}
        onChange={(e) => { setTyped(e.target.value); setOpen(true); setHi(-1); }}
        onBlur={(e) => {
          close();
          if (p.onBlur) p.onBlur(e);
          else if (e.target.value !== p.value) p.onCommit?.(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault(); e.stopPropagation();
            if (!open) { setOpen(true); return; }
            if (flat.length) setHi((h) => (e.key === 'ArrowDown' ? (h + 1) % flat.length : (h - 1 + flat.length) % flat.length));
            return;
          }
          if (e.key === 'Enter' && open && hi >= 0 && flat[hi] !== undefined) { e.preventDefault(); e.stopPropagation(); pick(flat[hi]); return; }
          if (e.key === 'Escape') setOpen(false);
          if (p.onKeyDown) { p.onKeyDown(e); return; }
          // Stand-alone behaviour: Enter accepts what is typed, Escape puts the old value back.
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
          else if (e.key === 'Escape') { e.currentTarget.value = p.value; e.currentTarget.blur(); }
        }}
      />
      {p.chevron !== false && (
        <button type="button" tabIndex={-1} className="combo-chevron" aria-label={`Show ${p.ariaLabel} options`} onMouseDown={(e) => { e.preventDefault(); if (open) close(); else { input.current?.focus(); setOpen(true); } }}>
          <Icon name="chevron-down" size={12} />
        </button>
      )}
      {open && createPortal(
        <div
          ref={pop} className="combo-pop" role="listbox" aria-label={`${p.ariaLabel} options`}
          style={place ? { left: place.left, top: place.top, bottom: place.bottom, width: place.width } : { visibility: 'hidden' }}
          onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => e.stopPropagation()}
        >
          {custom && <button type="button" role="option" aria-selected={false} className="combo-row custom" onClick={() => pick(typed!.trim())}>Use <b>{typed!.trim()}</b></button>}
          {groups.map((g) => (
            <div key={g.label} className="combo-group">
              <div className="combo-head">{g.label}</div>
              {g.types.map((t) => {
                const i = flat.indexOf(t);
                return (
                  <button key={t} type="button" role="option" aria-selected={t === p.value} data-hi={i === hi} className={`combo-row ${i === hi ? 'hi' : ''} ${t === p.value ? 'on' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => pick(t)}>
                    <span className="combo-label">{t}</span>{t === p.value && <Icon name="check" size={13} />}
                  </button>
                );
              })}
            </div>
          ))}
          {!flat.length && !custom && <p className="muted small combo-empty">No matching type. Press Enter to use what you typed.</p>}
        </div>,
        document.body,
      )}
    </div>
  );
}
