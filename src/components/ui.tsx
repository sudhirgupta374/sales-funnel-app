import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// ---------- formatting ----------
const nf = (d: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: d, minimumFractionDigits: 0 })
export const fmtNum = (v: number | null | undefined, d = 2) => (v == null ? '' : nf(d).format(Number(v)))
export const fmtL = (v: number | null | undefined) => (v == null ? '' : `₹${fmtNum(v, 2)} L`)
export const fmtPct = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}%`)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const fmtMonth = (k: string | null | undefined) => {
  if (!k || !/^\d{4}-\d{2}$/.test(k)) return k || ''
  const [y, m] = k.split('-')
  return `${MONTHS[Number(m) - 1]} ${y}`
}
export const fmtDate = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''
export const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function Badge({ text, kind }: { text: string; kind?: string }) {
  return text ? <span className={`badge ${kind ?? text}`}>{text}</span> : null
}

/** Win probability level: 10% Low, 30% Medium, 70% High. */
export function ProbBadge({ pct }: { pct: number | null | undefined }) {
  if (pct == null) return null
  return <span className={`prob p${pct}`}>{pct}% {pct >= 70 ? 'High' : pct >= 30 ? 'Medium' : 'Low'}</span>
}

export function Kpi({ label, value, sub, kind = '' }: { label: string; value: ReactNode; sub?: ReactNode; kind?: string }) {
  return (
    <div className={`card kpi ${kind}`}>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  )
}

// ---------- form fields ----------
type Option = string | number | [string | number, string]
export interface FieldProps {
  name: string
  label: string
  type?: 'text' | 'number' | 'select' | 'month' | 'date' | 'textarea' | 'checkbox' | 'email' | 'password' | 'tel'
  options?: readonly Option[]
  required?: boolean
  hint?: ReactNode
  wide?: boolean
  list?: string
  placeholder?: string
  noBlank?: boolean
  autoComplete?: string
  defaultValue?: string | number | boolean | null
  value?: string | number
  onChange?: (value: string) => void
  disabled?: boolean
}

export function Field(p: FieldProps) {
  const id = useId()
  // key = name: when one field replaces another in the same spot (e.g. "Expected month" → "Won month"),
  // the browser gets a fresh input instead of keeping the old one's typed value.
  const common = { id, name: p.name, required: p.required, disabled: p.disabled }
  if (p.type === 'checkbox') {
    return (
      <div className={`field check ${p.wide ? 'wide' : ''}`}>
        <input key={p.name} {...common} type="checkbox" defaultChecked={!!p.defaultValue} />
        <label htmlFor={id}>{p.label}</label>
      </div>
    )
  }
  const controlled = p.value !== undefined
  const valueProps = controlled
    ? { value: p.value ?? '', onChange: (e: { target: { value: string } }) => p.onChange?.(e.target.value) }
    : { defaultValue: p.defaultValue == null ? '' : String(p.defaultValue), onChange: p.onChange ? (e: { target: { value: string } }) => p.onChange!(e.target.value) : undefined }
  let input: ReactNode
  if (p.type === 'select') {
    input = (
      <SearchSelect key={p.name} id={id} name={p.name} required={p.required} disabled={p.disabled} options={toOptions(p.options ?? [])}
        placeholder={p.placeholder} noBlank={p.noBlank}
        {...(controlled ? { value: p.value == null ? '' : String(p.value) } : { defaultValue: p.defaultValue == null ? '' : String(p.defaultValue) })}
        onChange={p.onChange} />
    )
  } else if (p.type === 'month') {
    input = (
      <MonthPicker key={p.name} id={id} name={p.name} required={p.required} disabled={p.disabled} placeholder={p.placeholder}
        {...(controlled ? { value: p.value == null ? '' : String(p.value) } : { defaultValue: p.defaultValue == null ? '' : String(p.defaultValue) })}
        onChange={p.onChange} />
    )
  } else if (p.type === 'textarea') {
    input = <textarea key={p.name} {...common} {...valueProps} rows={3} placeholder={p.placeholder} />
  } else {
    input = (
      <input key={p.name} {...common} {...valueProps} type={p.type ?? 'text'} list={p.list} placeholder={p.placeholder}
        step={p.type === 'number' ? 'any' : undefined} min={p.type === 'number' ? 0 : undefined}
        autoComplete={p.autoComplete ?? 'off'} />
    )
  }
  return (
    <div className={`field ${p.wide ? 'wide' : ''}`}>
      <label htmlFor={id}>{p.label}{p.required ? ' *' : ''}</label>
      {input}
      {p.hint ? <div className="hint">{p.hint}</div> : null}
    </div>
  )
}

// ---------- searchable dropdown ----------
export type SelectOption = { value: string; label: string; group?: string }
export const toOptions = (opts: readonly Option[]): SelectOption[] =>
  opts.map((o) => { const [v, text] = Array.isArray(o) ? o : [o, String(o)]; return { value: String(v), label: String(text) } })

/**
 * A dropdown you can type into to filter. Works like a <select> inside forms: the value is posted from a hidden
 * input called `name` (which also carries `required`). The list opens in a layer over the page, so it is never
 * clipped by scrolling tables or dialogs.
 */
export function SearchSelect({ id, name, options, value, defaultValue, onChange, required, disabled, placeholder = '—', noBlank, ariaLabel, className }: {
  id?: string; name?: string; options: SelectOption[]; value?: string; defaultValue?: string; onChange?: (value: string) => void
  required?: boolean; disabled?: boolean; placeholder?: string; noBlank?: boolean; ariaLabel?: string; className?: string
}) {
  const controlled = value !== undefined
  const [inner, setInner] = useState(defaultValue ?? '')
  const current = controlled ? value : inner
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const listId = useId()
  const selected = options.find((o) => o.value === current)

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const hits = needle ? options.filter((o) => `${o.label} ${o.group ?? ''}`.toLowerCase().includes(needle)) : options
    return !noBlank && !needle ? [{ value: '', label: placeholder }, ...hits] : hits
  }, [options, q, noBlank, placeholder])

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom
    const up = below < 260 && r.top > below
    const width = Math.max(r.width, 240)
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
    setPos(up ? { left, bottom: window.innerHeight - r.top + 4, width, maxHeight: Math.min(360, r.top - 16) }
      : { left, top: r.bottom + 4, width, maxHeight: Math.min(360, below - 16) })
  }, [])

  const show = (initial = '') => {
    if (disabled) return
    setQ(initial)
    const i = items.findIndex((o) => o.value === current)
    setActive(initial ? 0 : Math.max(0, i))
    place()
    setOpen(true)
  }
  const close = (refocus = true) => { setOpen(false); if (refocus) btn.current?.focus() }
  const choose = (v: string) => {
    if (!controlled) setInner(v)
    if (v !== current) onChange?.(v)
    close()
  }

  useLayoutEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) close(false)
    }
    const onMove = (e: Event) => { if (!pop.current?.contains(e.target as Node)) place() }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onMove, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onMove, true)
      window.removeEventListener('resize', place)
    }
  }, [open, place])

  useEffect(() => { if (open) pop.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }) }, [active, open])

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) choose(items[active].value) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'Tab') close(false)
  }
  const onButtonKey = (e: React.KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show() }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); show(e.key) }
  }

  let lastGroup: string | undefined
  return (
    <span className={`select-wrap ${className ?? ''}`}>
      <button type="button" id={id} ref={btn} className="select-btn" disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? listId : undefined} aria-label={ariaLabel} onClick={() => (open ? close() : show())} onKeyDown={onButtonKey}>
        <span className={selected?.value ? 'select-value' : 'select-value placeholder'}>{selected?.value ? selected.label : (current && !selected ? current : placeholder)}</span>
        <span className="caret" aria-hidden>▾</span>
      </button>
      {name !== undefined ? (
        <input className="select-proxy" tabIndex={-1} aria-hidden="true" name={name} value={current} required={required} disabled={disabled}
          onChange={() => {}} onFocus={() => btn.current?.focus()} />
      ) : null}
      {open && pos && typeof document !== 'undefined' ? createPortal(
        <div ref={pop} className="select-pop" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width }}>
          <input autoFocus className="select-search" value={q} placeholder="Type to search…" aria-label="Search"
            aria-controls={listId} aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
            onChange={(e) => { setQ(e.target.value); setActive(0) }} onKeyDown={onSearchKey} />
          <ul id={listId} role="listbox" style={{ maxHeight: Math.max(120, pos.maxHeight - 50) }}>
            {items.length ? items.map((o, i) => {
              const head = o.group && o.group !== lastGroup ? <li key={`g-${o.group}`} className="select-group" role="presentation">{o.group}</li> : null
              lastGroup = o.group
              return [head, (
                <li key={`${o.value}-${i}`} id={`${listId}-${i}`} data-i={i} role="option" aria-selected={o.value === current}
                  className={`${i === active ? 'active' : ''} ${o.value === current ? 'chosen' : ''} ${o.value === '' ? 'blank' : ''}`}
                  onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); choose(o.value) }}>{o.label}</li>
              )]
            }) : <li className="select-none">No match for “{q}”</li>}
          </ul>
        </div>, document.body) : null}
    </span>
  )
}

// ---------- month picker ----------
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Pick a month in two clicks: the box shows a year with ‹ › arrows and the twelve months as buttons.
 * Works like an <input> inside forms: the value (YYYY-MM) is posted from a hidden input called `name`.
 */
export function MonthPicker({ id, name, value, defaultValue, onChange, required, disabled, placeholder = '— month —', ariaLabel }: {
  id?: string; name?: string; value?: string; defaultValue?: string; onChange?: (value: string) => void
  required?: boolean; disabled?: boolean; placeholder?: string; ariaLabel?: string
}) {
  const controlled = value !== undefined
  const [inner, setInner] = useState(defaultValue ?? '')
  const current = controlled ? value : inner
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(new Date().getFullYear())
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const valid = /^\d{4}-\d{2}$/.test(current)

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 268))
    setPos(below < 250 && r.top > below ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 })
  }, [])
  const show = () => {
    if (disabled) return
    setYear(valid ? Number(current.slice(0, 4)) : new Date().getFullYear())
    place()
    setOpen(true)
  }
  const close = (refocus = true) => { setOpen(false); if (refocus) btn.current?.focus() }
  const choose = (v: string) => {
    if (!controlled) setInner(v)
    if (v !== current) onChange?.(v)
    close()
  }
  useLayoutEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) close(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, place])

  const now = new Date()
  const thisKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  return (
    <span className="select-wrap">
      <button type="button" id={id} ref={btn} className="select-btn" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => { if (['ArrowDown', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show() } }}>
        <span className={valid ? 'select-value' : 'select-value placeholder'}>{valid ? fmtMonth(current) : placeholder}</span>
        <span className="caret" aria-hidden>▾</span>
      </button>
      {name !== undefined ? (
        <input className="select-proxy" tabIndex={-1} aria-hidden="true" name={name} value={current} required={required} disabled={disabled}
          onChange={() => {}} onFocus={() => btn.current?.focus()} />
      ) : null}
      {open && pos && typeof document !== 'undefined' ? createPortal(
        <div ref={pop} className="select-pop month-pop" role="dialog" aria-label="Choose a month" style={{ left: pos.left, top: pos.top, bottom: pos.bottom }}>
          <div className="month-year">
            <button type="button" className="link" onClick={() => setYear((y) => y - 1)} aria-label="Previous year">‹</button>
            <strong>{year}</strong>
            <button type="button" className="link" onClick={() => setYear((y) => y + 1)} aria-label="Next year">›</button>
          </div>
          <div className="month-grid">
            {MONTH_NAMES.map((mn, i) => {
              const key = `${year}-${String(i + 1).padStart(2, '0')}`
              return (
                <button key={key} type="button" className={`${key === current ? 'chosen' : ''} ${key === thisKey ? 'today' : ''}`}
                  onClick={() => choose(key)} autoFocus={key === current || (!valid && key === thisKey)}>{mn}</button>
              )
            })}
          </div>
          <div className="month-foot">
            <button type="button" className="link" onClick={() => choose(thisKey)}>This month</button>
            {!required && current ? <button type="button" className="link" onClick={() => choose('')}>Clear</button> : null}
          </div>
        </div>, document.body) : null}
    </span>
  )
}

// ---------- side panel ----------
export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal-back, .select-pop')) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="drawer-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </aside>
    </div>,
    document.body,
  )
}

// Reads all named inputs of a form into a plain object (checkboxes become booleans).
export function readForm(form: HTMLFormElement): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const el of Array.from(form.querySelectorAll<HTMLInputElement>('input[name], select[name], textarea[name]'))) {
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value
  }
  return out
}

export function ErrorBox({ error }: { error: string | null }) {
  return error ? <div className="error-box" role="alert">{error}</div> : null
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

// Wraps a form submit: prevents default, tracks busy state and error text.
export function useSubmit(action: (data: Record<string, unknown>, form: HTMLFormElement) => Promise<unknown>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    e.stopPropagation() // a dialog's form is portalled; don't let its submit reach a form behind it
    setBusy(true)
    setError(null)
    try {
      await action(readForm(e.currentTarget), e.currentTarget)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, onSubmit }
}

// ---------- table ----------
export interface Column<T> { label: string; render: (row: T) => ReactNode; num?: boolean; footer?: ReactNode }

export function Table<T extends { id?: number | string }>({ columns, rows, onRow, empty = 'Nothing here yet.', footer = false }: {
  columns: (Column<T> | null | false)[]; rows: T[]; onRow?: (row: T) => void; empty?: ReactNode; footer?: boolean
}) {
  const cols = columns.filter(Boolean) as Column<T>[]
  if (!rows.length) return <div className="table-wrap"><div className="empty">{empty}</div></div>
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{cols.map((c, i) => <th key={i} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={r.id ?? ri} className={onRow ? 'clickable' : ''} tabIndex={onRow ? 0 : undefined}
              onClick={onRow ? () => onRow(r) : undefined}
              onKeyDown={onRow ? (e) => { if (e.key === 'Enter') onRow(r) } : undefined}>
              {cols.map((c, i) => <td key={i} className={c.num ? 'num' : ''}>{c.render(r)}</td>)}
            </tr>
          ))}
        </tbody>
        {footer ? <tfoot><tr>{cols.map((c, i) => <td key={i} className={c.num ? 'num' : ''}>{c.footer ?? ''}</td>)}</tr></tfoot> : null}
      </table>
    </div>
  )
}

// ---------- modal ----------
// Rendered into <body> so a dialog can open from inside another form (e.g. "+ New account" on the project form).
export function Modal({ title, onClose, children, small }: { title: string; onClose: () => void; children: ReactNode; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const open = document.querySelectorAll('.modal-back')
      if (e.key === 'Escape' && open[open.length - 1] === back.current && !document.querySelector('.select-pop')) onClose() // only the top-most dialog closes
    }
    document.addEventListener('keydown', onKey)
    ref.current?.querySelector<HTMLElement>('input:not(.select-proxy), select, textarea, .select-btn')?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  if (typeof document === 'undefined') return null
  return createPortal(
    <div ref={back} className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className={`modal ${small ? 'small' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

// ---------- toasts & confirmation (app-wide) ----------
interface Feedback {
  toast: (message: string, kind?: '' | 'error') => void
  confirm: (message: string, okLabel?: string) => Promise<boolean>
}
const FeedbackContext = createContext<Feedback>({ toast: () => {}, confirm: async () => false })
export const useFeedback = () => useContext(FeedbackContext)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toastState, setToast] = useState<{ message: string; kind: string } | null>(null)
  const [ask, setAsk] = useState<{ message: string; ok: string; resolve: (v: boolean) => void } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const toast = useCallback((message: string, kind: '' | 'error' = '') => {
    setToast({ message, kind })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(null), kind === 'error' ? 5000 : 2500)
  }, [])
  const confirm = useCallback((message: string, ok = 'Delete') => new Promise<boolean>((resolve) => setAsk({ message, ok, resolve })), [])
  const answer = (v: boolean) => { ask?.resolve(v); setAsk(null) }
  return (
    <FeedbackContext.Provider value={{ toast, confirm }}>
      {children}
      {toastState ? <div className={`toast ${toastState.kind}`} role="status">{toastState.message}</div> : null}
      {ask ? (
        <Modal title="Please confirm" onClose={() => answer(false)} small>
          <p>{ask.message}</p>
          <div className="form-actions">
            <button type="button" onClick={() => answer(false)}>Cancel</button>
            <button type="button" className="danger" onClick={() => answer(true)}>{ask.ok}</button>
          </div>
        </Modal>
      ) : null}
    </FeedbackContext.Provider>
  )
}

/** Placeholder for `ssr: 'data-only'` routes (sent in the server HTML) and for streamed sections. */
export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="empty" role="status" aria-live="polite">{label}</div>
}
