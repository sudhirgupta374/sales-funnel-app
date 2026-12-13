import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'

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
  type?: 'text' | 'number' | 'select' | 'month' | 'textarea' | 'checkbox' | 'email' | 'password' | 'tel'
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
  const common = { id, name: p.name, required: p.required, disabled: p.disabled }
  if (p.type === 'checkbox') {
    return (
      <div className={`field check ${p.wide ? 'wide' : ''}`}>
        <input {...common} type="checkbox" defaultChecked={!!p.defaultValue} />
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
      <select {...common} {...valueProps}>
        {p.noBlank ? null : <option value="">{p.placeholder ?? '—'}</option>}
        {(p.options ?? []).map((o) => {
          const [v, text] = Array.isArray(o) ? o : [o, String(o)]
          return <option key={String(v)} value={String(v)}>{text}</option>
        })}
      </select>
    )
  } else if (p.type === 'textarea') {
    input = <textarea {...common} {...valueProps} rows={3} placeholder={p.placeholder} />
  } else {
    input = (
      <input {...common} {...valueProps} type={p.type ?? 'text'} list={p.list} placeholder={p.placeholder}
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
export function Modal({ title, onClose, children, small }: { title: string; onClose: () => void; children: ReactNode; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    ref.current?.querySelector<HTMLElement>('input, select, textarea')?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className={`modal ${small ? 'small' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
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
