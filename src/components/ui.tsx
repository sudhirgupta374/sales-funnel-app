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
/** Date and time, always in India time (the server runs in UTC: the same text on the server and in the browser). */
export const fmtDate = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) : ''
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
  /** month / date fields: the latest value allowed (YYYY-MM or YYYY-MM-DD) */
  max?: string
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
  } else if (p.type === 'month' || p.type === 'date') {
    const Picker = p.type === 'month' ? MonthPicker : DatePicker
    input = (
      <Picker key={p.name} id={id} name={p.name} required={p.required} disabled={p.disabled} placeholder={p.placeholder} max={p.max}
        {...(controlled ? { value: p.value == null ? '' : String(p.value) } : { defaultValue: p.defaultValue == null ? '' : String(p.defaultValue) })}
        onChange={p.onChange} />
    )
  } else if (p.type === 'textarea') {
    input = <textarea key={p.name} {...common} {...valueProps} rows={3} placeholder={p.placeholder} />
  } else {
    input = (
      <input key={p.name} {...common} {...valueProps} type={p.type ?? 'text'} list={p.list} placeholder={p.placeholder}
        inputMode={p.type === 'number' ? 'decimal' : p.type === 'tel' ? 'tel' : undefined}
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
      {open && pos && typeof document !== 'undefined' ? <SelectLock /> : null}
      {open && pos && typeof document !== 'undefined' ? createPortal(
        <div ref={pop} className="select-pop" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width }}>
          <input ref={(el) => { if (el && document.activeElement !== el) el.focus({ preventScroll: true }) }} className="select-search" value={q} placeholder="Type to search…" aria-label="Search"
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

// ---------- month and date pickers ----------
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad2 = (n: number) => String(n).padStart(2, '0')
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }

/** The pop-up behind the month and date pickers: placed under (or above) the button, closed by Escape or a click outside. */
function usePickerPopup(disabled?: boolean, width = 268, height = 250) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width))
    setPos(below < height && r.top > below ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 })
  }, [width, height])
  const close = (refocus = true) => { setOpen(false); if (refocus) btn.current?.focus() }
  const show = () => { if (disabled) return; place(); setOpen(true) }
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
  return { open, pos, btn, pop, show, close }
}

type PickerProps = {
  id?: string; name?: string; value?: string; defaultValue?: string; onChange?: (value: string) => void
  required?: boolean; disabled?: boolean; placeholder?: string; ariaLabel?: string; max?: string
}

/** The picker's button and the hidden input that posts the value (`name`) inside forms. */
function PickerButton({ p, popup, shown, current, valid }: {
  p: PickerProps; popup: ReturnType<typeof usePickerPopup>; shown: string; current: string; valid: boolean
}) {
  return <>
    <button type="button" id={p.id} ref={popup.btn} className="select-btn" disabled={p.disabled} aria-haspopup="dialog" aria-expanded={popup.open} aria-label={p.ariaLabel}
      onClick={() => (popup.open ? popup.close() : popup.show())}
      onKeyDown={(e) => { if (['ArrowDown', 'Enter', ' '].includes(e.key)) { e.preventDefault(); popup.show() } }}>
      <span className={valid ? 'select-value' : 'select-value placeholder'}>{shown}</span>
      <span className="caret" aria-hidden>▾</span>
    </button>
    {p.name !== undefined ? (
      <input className="select-proxy" tabIndex={-1} aria-hidden="true" name={p.name} value={current} required={p.required} disabled={p.disabled}
        onChange={() => {}} onFocus={() => popup.btn.current?.focus()} />
    ) : null}
  </>
}

/**
 * Pick a month in two clicks: the box shows a year with ‹ › arrows and the twelve months as buttons.
 * Works like an <input> inside forms: the value (YYYY-MM) is posted from a hidden input called `name`.
 */
export function MonthPicker(p: PickerProps) {
  const { value, defaultValue, onChange, required, placeholder = '— month —', max } = p
  const controlled = value !== undefined
  const [inner, setInner] = useState(defaultValue ?? '')
  const current = controlled ? value : inner
  const [year, setYear] = useState(new Date().getFullYear())
  const valid = /^\d{4}-\d{2}$/.test(current)
  const popup = usePickerPopup(p.disabled)
  const choose = (v: string) => {
    if (!controlled) setInner(v)
    if (v !== current) onChange?.(v)
    popup.close()
  }
  const thisKey = todayKey().slice(0, 7)
  const tooLate = (k: string) => !!max && k > max
  return (
    <span className="select-wrap">
      <PickerButton p={p} popup={{ ...popup, show: () => { setYear(valid ? Number(current.slice(0, 4)) : new Date().getFullYear()); popup.show() } }}
        shown={valid ? fmtMonth(current) : placeholder} current={current} valid={valid} />
      {popup.open && popup.pos && typeof document !== 'undefined' ? createPortal(
        <div ref={popup.pop} className="select-pop month-pop" role="dialog" aria-label="Choose a month" style={popup.pos}>
          <div className="month-year">
            <button type="button" className="link" onClick={() => setYear((y) => y - 1)} aria-label="Previous year">‹</button>
            <strong>{year}</strong>
            <button type="button" className="link" onClick={() => setYear((y) => y + 1)} aria-label="Next year" disabled={!!max && year >= Number(max.slice(0, 4))}>›</button>
          </div>
          <div className="month-grid">
            {MONTH_NAMES.map((mn, i) => {
              const key = `${year}-${pad2(i + 1)}`
              return (
                <button key={key} type="button" className={`${key === current ? 'chosen' : ''} ${key === thisKey ? 'today' : ''}`} disabled={tooLate(key)}
                  onClick={() => choose(key)} autoFocus={key === current || (!valid && key === thisKey)}>{mn}</button>
              )
            })}
          </div>
          <div className="month-foot">
            <button type="button" className="link" onClick={() => choose(thisKey)} disabled={tooLate(thisKey)}>This month</button>
            {!required && current ? <button type="button" className="link" onClick={() => choose('')}>Clear</button> : null}
          </div>
        </div>, document.body) : null}
    </span>
  )
}

/** Pick a day: a month at a time (‹ › arrows), Monday first, with "Today". Value YYYY-MM-DD, like <input type="date">. */
export function DatePicker(p: PickerProps) {
  const { value, defaultValue, onChange, required, placeholder = '— date —', max } = p
  const controlled = value !== undefined
  const [inner, setInner] = useState(defaultValue ?? '')
  const current = controlled ? value : inner
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(current)
  const [view, setView] = useState(() => (valid ? current : todayKey()).slice(0, 7))
  const popup = usePickerPopup(p.disabled, 290, 320)
  const choose = (v: string) => {
    if (!controlled) setInner(v)
    if (v !== current) onChange?.(v)
    popup.close()
  }
  const today = todayKey()
  const [vy, vm] = view.split('-').map(Number)
  const first = (new Date(vy, vm - 1, 1).getDay() + 6) % 7 // Monday = 0
  const days = new Date(vy, vm, 0).getDate()
  const move = (n: number) => { const d = new Date(vy, vm - 1 + n, 1); setView(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`) }
  const tooLate = (k: string) => !!max && k > max
  return (
    <span className="select-wrap">
      <PickerButton p={p} popup={{ ...popup, show: () => { setView((valid ? current : today).slice(0, 7)); popup.show() } }}
        shown={valid ? new Date(`${current}T00:00:00`).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : placeholder} current={current} valid={valid} />
      {popup.open && popup.pos && typeof document !== 'undefined' ? createPortal(
        <div ref={popup.pop} className="select-pop month-pop date-pop" role="dialog" aria-label="Choose a date" style={popup.pos}>
          <div className="month-year">
            <button type="button" className="link" onClick={() => move(-1)} aria-label="Previous month">‹</button>
            <strong>{MONTH_NAMES[vm - 1]} {vy}</strong>
            <button type="button" className="link" onClick={() => move(1)} aria-label="Next month" disabled={!!max && view >= max.slice(0, 7)}>›</button>
          </div>
          <div className="date-grid">
            {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d} className="date-dow">{d}</span>)}
            {Array.from({ length: first }, (_, i) => <span key={`b${i}`} />)}
            {Array.from({ length: days }, (_, i) => {
              const key = `${view}-${pad2(i + 1)}`
              return (
                <button key={key} type="button" className={`${key === current ? 'chosen' : ''} ${key === today ? 'today' : ''}`} disabled={tooLate(key)}
                  onClick={() => choose(key)} autoFocus={key === current || (!valid && key === today)}>{i + 1}</button>
              )
            })}
          </div>
          <div className="month-foot">
            <button type="button" className="link" onClick={() => choose(today)} disabled={tooLate(today)}>Today</button>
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

const NO_CONNECTION = 'No connection. Check your signal or Wi-Fi and try again; nothing was saved.'
const isNetworkError = (msg: string) => /failed to fetch|networkerror|load failed|network request failed|err_internet_disconnected/i.test(msg)
export const errorMessage = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e)
  return isNetworkError(msg) || (typeof navigator !== 'undefined' && navigator.onLine === false) ? NO_CONNECTION : msg
}

/** A bar at the bottom of the screen while the phone / computer is offline; also registers the service worker (home-screen app). */
export function ConnectionBanner() {
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {})
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  return offline ? <div className="offline-bar" role="status">📶 No connection. The app needs the internet; changes can’t be saved until you’re back online.</div> : null
}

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

/** While a dropdown is open the page behind it doesn't scroll (phones). */
function SelectLock() {
  useEffect(() => {
    const html = document.documentElement
    // phones: opening the keyboard can scroll the page; put it back where it was when the dropdown closes
    const y = window.scrollY
    html.classList.add('select-open')
    return () => {
      html.classList.remove('select-open')
      if (window.matchMedia('(max-width: 640px)').matches && Math.abs(window.scrollY - y) > 40) window.scrollTo({ top: y })
    }
  }, [])
  return null
}

// ---------- downloads ----------
/**
 * Downloads a file from the app without leaving it (phones would otherwise open the file in the browser's own
 * viewer, with no way back to the app). The file name comes from the server.
 */
export async function downloadFile(url: string, fallbackName = 'download.xlsx') {
  const res = await fetch(url, { credentials: 'same-origin' })
  if (!res.ok) throw new Error(res.status === 401 ? 'Please sign in again' : 'The file could not be downloaded')
  const cd = res.headers.get('Content-Disposition') ?? ''
  const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(cd)?.[1] ?? '') || /filename="([^"]+)"/.exec(cd)?.[1] || fallbackName
  const href = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
  return name
}

/** A button that downloads a file (see downloadFile), showing "Preparing…" while it loads. */
export function DownloadButton({ url, children, title, className = 'btn' }: { url: string; children: ReactNode; title?: string; className?: string }) {
  const { toast } = useFeedback()
  const [busy, setBusy] = useState(false)
  return (
    <button type="button" className={className} title={title} disabled={busy}
      onClick={async () => { setBusy(true); try { await downloadFile(url) } catch (e) { toast((e as Error).message, 'error') } finally { setBusy(false) } }}>
      {busy ? 'Preparing…' : children}
    </button>
  )
}

// ---------- ⋯ menu ----------
export type MenuItem = { label: ReactNode; onClick: () => void; danger?: boolean; hidden?: boolean }

/** A ⋯ button that opens a short list of actions (used on phones to keep pages uncluttered). */
export function MoreMenu({ items, className = '', label = 'More actions' }: { items: MenuItem[]; className?: string; label?: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ top: 0, right: 8 })
  const shown = items.filter((i) => !i.hidden)
  useLayoutEffect(() => {
    if (!anchor) return
    const r = anchor.getBoundingClientRect()
    setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) })
    const onDown = (e: MouseEvent | TouchEvent) => { if (!pop.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) setAnchor(null) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAnchor(null) }
    const close = () => setAnchor(null)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, { passive: true })
    return () => {
      document.removeEventListener('mousedown', onDown); document.removeEventListener('touchstart', onDown)
      document.removeEventListener('keydown', onKey); window.removeEventListener('scroll', close)
    }
  }, [anchor])
  if (!shown.length) return null
  return (
    <>
      <button type="button" className={`more-btn ${className}`} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!anchor}
        onClick={(e) => { e.stopPropagation(); setAnchor(anchor ? null : e.currentTarget) }}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="4" cy="10" r="1.8" fill="currentColor" /><circle cx="10" cy="10" r="1.8" fill="currentColor" /><circle cx="16" cy="10" r="1.8" fill="currentColor" /></svg>
      </button>
      {anchor && typeof document !== 'undefined' ? createPortal(
        <div ref={pop} className="more-pop" role="menu" style={{ top: pos.top, right: pos.right }}>
          {shown.map((it, i) => (
            <button key={i} type="button" role="menuitem" className={it.danger ? 'danger-text' : ''} onClick={() => { setAnchor(null); it.onClick() }}>{it.label}</button>
          ))}
        </div>, document.body) : null}
    </>
  )
}

// ---------- phone numbers ----------
/** WhatsApp link for an Indian number (10 digits get the 91 country code). */
export const whatsappUrl = (phone: string) => {
  const d = phone.replace(/\D/g, '').replace(/^0+/, '')
  return d ? `https://wa.me/${d.length === 10 ? `91${d}` : d}` : ''
}
/** A phone number you can tap to call, with a WhatsApp link next to it. */
export function PhoneLinks({ phone }: { phone?: string | null }) {
  if (!phone?.trim()) return null
  const wa = whatsappUrl(phone)
  return (
    <span className="phone-links">
      <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} onClick={(e) => e.stopPropagation()}>{phone}</a>
      {wa ? <a href={wa} target="_blank" rel="noreferrer" className="wa" title="WhatsApp" onClick={(e) => e.stopPropagation()}>WhatsApp</a> : null}
    </span>
  )
}

// ---------- table ----------
/** Every word of the search must appear somewhere in the row (any column's value, or `searchText`). */
export const matchesSearch = (haystack: string, q: string | undefined) => {
  const words = (q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const h = haystack.toLowerCase()
  return words.every((w) => h.includes(w))
}
/** The search box above a list (typing filters as you go; the text is kept with the table's state). */
/** A search box that filters as you type (debounced). */
export function SearchBox({ value, onChange, placeholder, id }: { value: string; onChange: (q: string) => void; placeholder: string; id?: string }) {
  const [q, setQ] = useState(value)
  useLayoutEffect(() => { setQ(value) }, [value])
  useLayoutEffect(() => {
    if (q === value) return
    const t = setTimeout(() => onChange(q), 250)
    return () => clearTimeout(t)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="field search">
      <input id={id} type="search" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} />
    </div>
  )
}

/** The one-row toolbar above every list: search · Filters · other actions · summary (right). */
export function ListToolbar({ search, children, summary }: {
  search?: { value: string; onChange: (q: string) => void; placeholder: string; id?: string }; children?: ReactNode; summary?: ReactNode
}) {
  return (
    <div className="toolbar list-toolbar">
      {search ? <SearchBox {...search} /> : null}
      {children}
      {summary ? <span className="toolbar-summary muted">{summary}</span> : null}
    </div>
  )
}

/** Small line icons for the list toolbars (phones show only the icon). */
export const FilterIcon = () => (
  <svg className="tb-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4h14l-5.5 6.5V16l-3 1.5v-7z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>
)
export const SortIcon = () => (
  <svg className="tb-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 15V4M3 7l3-3 3 3M14 5v11M11 13l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
)

/** The "Filters" button that opens a list's filter panel. */
export function FiltersButton({ open, onToggle, count }: { open: boolean; onToggle: () => void; count: number }) {
  return (
    <button type="button" className="tb-btn" onClick={onToggle} aria-expanded={open} aria-label="Filters" title="Filters">
      <FilterIcon /><span className="phone-hide">Filters</span>{count ? <span className="count">{count}</span> : null}<span className="phone-hide"> {open ? '▴' : '▾'}</span>
    </button>
  )
}


/** Keeps an element (e.g. a side menu) no taller than the screen space below its top, so it scrolls on its own to its last entry. */
export function useFitToScreen<E extends HTMLElement>(margin = 16) {
  const ref = useRef<E>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      if (getComputedStyle(el).position !== 'sticky') { el.style.maxHeight = ''; return } // small screens: menu wraps on top
      el.style.maxHeight = `${Math.max(200, Math.round(window.innerHeight - Math.max(el.getBoundingClientRect().top, 0) - margin))}px`
    }
    fit()
    const watch = new MutationObserver(() => setTimeout(fit, 220)) // the toolbar hiding / showing moves things
    watch.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, { passive: true })
    return () => { watch.disconnect(); window.removeEventListener('resize', fit); window.removeEventListener('scroll', fit) }
  }, [])
  return ref
}

/**
 * A list's table scrolls inside its own box that fits the screen, so the column headers (and the total row) stay in view.
 * Scrolling down hides the toolbar rows (search, Filters…) for more room; scrolling up brings them back.
 */
export function useListScroll(shown = true) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || el.closest('.modal')) return
    if (window.matchMedia('(max-width: 640px)').matches) { // phones: the page scrolls (lists are cards); the toolbar follows the page's direction
      let lastY = window.scrollY
      const onPage = () => {
        if (document.documentElement.classList.contains('modal-open')) return
        const y = window.scrollY, body = document.body.classList
        if (y < 60) body.remove('list-scrolled')
        else if (y > lastY + 6) body.add('list-scrolled')
        else if (y < lastY - 6) body.remove('list-scrolled')
        if (Math.abs(y - lastY) > 6 || y < 60) lastY = y
      }
      window.addEventListener('scroll', onPage, { passive: true })
      return () => { window.removeEventListener('scroll', onPage); document.body.classList.remove('list-scrolled') }
    }
    const fit = () => {
      const room = window.innerHeight - Math.max(el.getBoundingClientRect().top, 0) - 16
      el.style.maxHeight = `${Math.max(320, Math.round(room))}px`
    }
    // Only the user's own scrolling decides: down hides the toolbar (and it stays hidden, also at the end of the list),
    // up shows it. Moves the app causes itself (the box growing when the toolbar hides) are ignored.
    let last = el.scrollTop
    let quietUntil = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const setHidden = (hide: boolean) => {
      const body = document.body.classList
      if (hide === body.contains('list-scrolled')) return
      if (hide && el.scrollTop < 40) return
      body.toggle('list-scrolled', hide)
      quietUntil = Date.now() + 400
      clearTimeout(timer)
      timer = setTimeout(() => { fit(); last = el.scrollTop }, 220) // after the toolbar has slid away / back
    }
    const onWheel = (e: WheelEvent) => { if (Math.abs(e.deltaY) > 2) setHidden(e.deltaY > 0) }
    let touchY = 0
    const onTouchStart = (e: TouchEvent) => { touchY = e.touches[0]?.clientY ?? 0 }
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? 0
      if (Math.abs(y - touchY) > 8) { setHidden(y < touchY); touchY = y }
    }
    const onScroll = () => { // scrollbar dragging and keys (no wheel / touch event)
      const st = el.scrollTop
      if (Date.now() < quietUntil) { last = st; return }
      if (st <= 0) setHidden(false)
      else if (st > last + 4) setHidden(true)
      else if (st < last - 4) setHidden(false)
      last = st
    }
    fit()
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: true })
    el.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, { passive: true })
    return () => {
      clearTimeout(timer)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', fit)
      window.removeEventListener('scroll', fit)
      document.body.classList.remove('list-scrolled')
    }
  }, [shown])
  return ref
}

export interface Column<T> { label: string; render: (row: T) => ReactNode; num?: boolean; footer?: ReactNode }

export function Table<T extends { id?: number | string }>({ columns, rows: all, onRow, empty = 'Nothing here yet.', footer = false, search, toolbar, panel, summary }: {
  columns: (Column<T> | null | false)[]; rows: T[]; onRow?: (row: T) => void; empty?: ReactNode; footer?: boolean
  /** a search box: its placeholder and the text of a row it looks at */
  search?: { placeholder: string; text: (row: T) => string }
  /** more buttons on the toolbar row (Filters, actions), the filter panel under it, and a summary at the right */
  toolbar?: ReactNode; panel?: ReactNode; summary?: ReactNode
}) {
  const cols = columns.filter(Boolean) as Column<T>[]
  const [q, setQ] = useState('')
  const rows = search && q ? all.filter((r) => matchesSearch(search.text(r), q)) : all
  const wrap = useListScroll(rows.length > 0)
  const box = search || toolbar || summary ? <>
    <ListToolbar search={search ? { value: q, onChange: setQ, placeholder: search.placeholder } : undefined}
      summary={q ? `${rows.length} of ${all.length}` : summary}>{toolbar}</ListToolbar>
    {panel}
  </> : null
  if (!rows.length) return <>{box}<div className="table-wrap"><div className="empty">{all.length ? 'Nothing matches the search.' : empty}</div></div></>
  return (
    <>{box}
    <div className="table-wrap list" ref={wrap}>
      <table>
        <thead><tr>{cols.map((c, i) => <th key={i} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={r.id ?? ri} className={onRow ? 'clickable' : ''} tabIndex={onRow ? 0 : undefined}
              onClick={onRow ? () => onRow(r) : undefined}
              onKeyDown={onRow ? (e) => { if (e.key === 'Enter') onRow(r) } : undefined}>
              {cols.map((c, i) => <td key={i} className={c.num ? 'num' : ''} data-label={c.label}>{c.render(r)}</td>)}
            </tr>
          ))}
        </tbody>
        {footer ? <tfoot><tr>{cols.map((c, i) => <td key={i} className={c.num ? 'num' : ''} data-label={c.footer ? c.label : ''}>{c.footer ?? ''}</td>)}</tr></tfoot> : null}
      </table>
    </div>
    </>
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
  // While a dialog is open the page behind it doesn't scroll
  useEffect(() => {
    const html = document.documentElement
    html.dataset.modals = String(Number(html.dataset.modals ?? 0) + 1)
    html.classList.add('modal-open')
    return () => {
      const n = Number(html.dataset.modals ?? 1) - 1
      html.dataset.modals = String(n)
      if (n <= 0) html.classList.remove('modal-open')
    }
  }, [])
  // Phones: the dialog's last row of buttons (Cancel / Save) is pinned to the bottom of the screen
  useEffect(() => {
    const box = ref.current
    if (!box) return
    const pin = () => {
      // the main buttons: the last row with a primary (Save / Create…) button, else the last row
      const rows = [...box.querySelectorAll<HTMLElement>('.form-actions')]
      const main = [...rows].reverse().find((r) => r.querySelector('.primary')) ?? rows[rows.length - 1]
      rows.forEach((r) => r.classList.toggle('pinned', r === main))
      box.classList.toggle('has-pinned', !!main)
    }
    pin()
    const watch = new MutationObserver(pin)
    watch.observe(box, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [])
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
    setToast({ message: kind === 'error' ? errorMessage(new Error(message)) : message, kind })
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
