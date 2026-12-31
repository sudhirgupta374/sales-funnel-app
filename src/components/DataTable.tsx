// A table whose column headers sort (click; click again to reverse) and filter (▾: Excel-style).
// Filters: "values" — a searchable tick-list of the column's values; "range" — from / to numbers; "month" — from / to months.
// Sorting and filtering happen in the browser on the rows already loaded. The state can be kept in the URL by the page
// (see useTableState), so it survives going into a record and coming back.
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ListToolbar, MonthPicker, SortIcon, fmtMonth, fmtNum, matchesSearch, useListScroll } from './ui.tsx'
export { matchesSearch }

export interface DColumn<T> {
  key: string
  label: string
  render: (row: T) => ReactNode
  num?: boolean
  /** footer cell; a function receives the rows left after filtering */
  footer?: ReactNode | ((rows: T[]) => ReactNode)
  /** value to sort by (enables sorting) */
  sort?: (row: T) => string | number | null | undefined
  /** filter kind and the value(s) it looks at */
  filter?: 'values' | 'range' | 'month'
  value?: (row: T) => string | number | string[] | null | undefined
  /** extra text the search box looks at for this column (when value/sort aren't the shown text) */
  searchText?: (row: T) => string | null | undefined
}

type RangeFilter = { from?: string; to?: string }
export interface TableState { sort?: string; dir?: 'asc' | 'desc'; f?: Record<string, string[] | RangeFilter>; q?: string }


const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null || v === '' ? [''] : [String(v)])
const BLANK = '(blank)'

function passes<T>(c: DColumn<T>, row: T, f: string[] | RangeFilter) {
  const v = c.value ? c.value(row) : c.sort?.(row)
  if (Array.isArray(f)) return asList(v).some((x) => f.includes(x === '' ? BLANK : x))
  if (c.filter === 'range') {
    const n = Number(v)
    if (f.from !== undefined && f.from !== '' && !(n >= Number(f.from))) return false
    if (f.to !== undefined && f.to !== '' && !(n <= Number(f.to))) return false
    return true
  }
  const s = String(v ?? '')
  if (f.from && !(s && s >= f.from)) return false
  if (f.to && !(s && s <= f.to)) return false
  return true
}

const isActive = (f: string[] | RangeFilter | undefined) => !!f && (Array.isArray(f) ? true : !!(f.from || f.to))

export function DataTable<T extends { id?: number | string }>({ columns, rows, onRow, empty = 'Nothing here yet.', state: outer, onState, footer = false, search, toolbar, panel, summary }: {
  columns: (DColumn<T> | null | false)[]; rows: T[]; onRow?: (row: T) => void; empty?: ReactNode
  state?: TableState; onState?: (s: TableState) => void; footer?: boolean
  /** shows a search box with this placeholder; it looks at every column */
  search?: string
  /** more buttons on the same toolbar row (Filters, actions), the filter panel under it, and a summary at the right */
  toolbar?: ReactNode; panel?: ReactNode; summary?: ReactNode
}) {
  const cols = columns.filter(Boolean) as DColumn<T>[]
  const wrap = useListScroll()
  // Phones: the column headers aren't shown, so sorting and filtering go through one "Sort & filter" button
  const tools = cols.filter((c) => c.sort || c.filter)
  const [picker, setPicker] = useState<HTMLElement | null>(null)
  const ownToolbar = !!(search || toolbar || summary)
  const [pageToolbar, setPageToolbar] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (ownToolbar) return
    const el = wrap.current?.parentElement?.querySelector<HTMLElement>(':scope > .list-toolbar, :scope > * > .list-toolbar')
    setPageToolbar(el ?? null)
  }, [ownToolbar])
  const [inner, setInner] = useState<TableState>({})
  const state = outer ?? inner
  const setState = (s: TableState) => (onState ? onState(s) : setInner(s))
  const [menu, setMenu] = useState<{ key: string; anchor: HTMLElement } | null>(null)

  const shown = useMemo(() => {
    let list = rows
    if (search && state.q) {
      const text = (r: T) => cols.map((c) => [c.searchText?.(r), ...asList(c.value ? c.value(r) : c.sort?.(r))].join(' ')).join(' ')
      list = list.filter((r) => matchesSearch(text(r), state.q))
    }
    for (const [key, f] of Object.entries(state.f ?? {})) {
      const c = cols.find((x) => x.key === key)
      if (c && isActive(f)) list = list.filter((r) => passes(c, r, f))
    }
    const sc = cols.find((x) => x.key === state.sort)
    if (sc?.sort) {
      const dir = state.dir === 'desc' ? -1 : 1
      list = [...list].sort((a, b) => {
        const x = sc.sort!(a), y = sc.sort!(b)
        if (x == null || x === '') return y == null || y === '' ? 0 : 1 // blanks last
        if (y == null || y === '') return -1
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })) * dir
      })
    }
    return list
  }, [rows, state, cols])

  const activeCount = Object.values(state.f ?? {}).filter(isActive).length
  const setFilter = (key: string, f: string[] | RangeFilter | undefined) => {
    const next = { ...(state.f ?? {}) }
    if (f === undefined) delete next[key]; else next[key] = f
    setState({ ...state, f: next })
  }
  const toggleSort = (key: string) =>
    setState({ ...state, sort: key, dir: state.sort === key && state.dir !== 'desc' ? 'desc' : 'asc' })

  const menuCol = menu ? cols.find((c) => c.key === menu.key) : undefined
  const sortButton = (
    <button type="button" className="phone-only tb-btn" aria-expanded={!!picker} aria-label="Sort and filter by column" title="Sort and filter by column"
      onClick={(e) => setPicker(picker ? null : e.currentTarget)}>
      <SortIcon />{activeCount || state.sort ? <span className="count">{activeCount || '•'}</span> : null}
    </button>
  )
  return (
    <>
      {search || toolbar || summary ? (
        <ListToolbar search={search ? { value: state.q ?? '', placeholder: search, onChange: (q) => setState({ ...state, q: q || undefined }) } : undefined}
          summary={state.q || activeCount ? `${shown.length} of ${rows.length}` : summary}>
          {toolbar}
          {tools.length ? sortButton : null}
        </ListToolbar>
      ) : tools.length ? (
        // the page draws its own toolbar (above): the Sort button goes into it, so search, filter and sort share one row
        pageToolbar ? createPortal(sortButton, pageToolbar) : <div className="phone-only phone-sort-row">{sortButton}</div>
      ) : null}
      {picker ? (
        <ColumnPicker anchor={picker} onClose={() => setPicker(null)} items={tools.map((c) => ({
          key: c.key, label: c.label,
          note: [state.sort === c.key ? (state.dir === 'desc' ? 'sorted ▼' : 'sorted ▲') : '', isActive(state.f?.[c.key]) ? 'filtered' : ''].filter(Boolean).join(', '),
        }))} onPick={(key) => { setMenu({ key, anchor: picker }); setPicker(null) }} />
      ) : null}
      {panel}
      {activeCount ? (
        <div className="col-filters-bar">
          <span className="muted">Column filters: {cols.filter((c) => isActive(state.f?.[c.key])).map((c) => c.label).join(', ')} · showing {shown.length} of {rows.length}</span>
          <button type="button" className="link" onClick={() => setState({ ...state, f: {} })}>Clear column filters</button>
        </div>
      ) : null}
      <div className="table-wrap list" ref={wrap}>
        <table>
          <thead>
            <tr>
              {cols.map((c) => {
                const sorted = state.sort === c.key
                const filtered = isActive(state.f?.[c.key])
                return (
                  <th key={c.key} className={`${c.num ? 'num' : ''} ${c.sort || c.filter ? 'th-tools' : ''}`}
                    aria-sort={sorted ? (state.dir === 'desc' ? 'descending' : 'ascending') : undefined}>
                    <span className="th-inner">
                      {c.sort ? (
                        <button type="button" className="th-sort" onClick={() => toggleSort(c.key)} title="Sort">
                          {c.label}<span className="th-arrow" aria-hidden>{sorted ? (state.dir === 'desc' ? '▼' : '▲') : '↕'}</span>
                        </button>
                      ) : c.label}
                      {c.filter ? (
                        <button type="button" className={`th-filter ${filtered ? 'on' : ''}`} aria-label={`Filter ${c.label}`} title="Filter"
                          onClick={(e) => setMenu(menu?.key === c.key ? null : { key: c.key, anchor: e.currentTarget })}>▾</button>
                      ) : null}
                    </span>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {shown.length ? shown.map((r, ri) => (
              <tr key={r.id ?? ri} className={onRow ? 'clickable' : ''} tabIndex={onRow ? 0 : undefined}
                onClick={onRow ? () => onRow(r) : undefined}
                onKeyDown={onRow ? (e) => { if (e.key === 'Enter') onRow(r) } : undefined}>
                {cols.map((c) => <td key={c.key} className={c.num ? 'num' : ''} data-label={c.label}>{c.render(r)}</td>)}
              </tr>
            )) : (
              <tr><td colSpan={cols.length}><div className="empty">{rows.length ? (state.q ? 'Nothing matches the search.' : 'No rows match the column filters.') : empty}</div></td></tr>
            )}
          </tbody>
          {footer && shown.length ? (
            <tfoot><tr>{cols.map((c) => <td key={c.key} className={c.num ? 'num' : ''} data-label={c.footer ? c.label : ''}>{typeof c.footer === 'function' ? c.footer(shown) : c.footer ?? ''}</td>)}</tr></tfoot>
          ) : null}
        </table>
      </div>
      {menu && menuCol ? (
        <FilterMenu column={menuCol} rows={rows} anchor={menu.anchor} filter={state.f?.[menuCol.key]}
          sortDir={state.sort === menuCol.key ? state.dir ?? 'asc' : undefined}
          onSort={menuCol.sort ? (dir) => setState({ ...state, sort: menuCol.key, dir }) : undefined}
          onChange={(f) => setFilter(menuCol.key, f)} onClose={() => setMenu(null)} />
      ) : null}
    </>
  )
}

function FilterMenu<T>({ column: c, rows, anchor, filter, sortDir, onSort, onChange, onClose }: {
  column: DColumn<T>; rows: T[]; anchor: HTMLElement; filter?: string[] | RangeFilter; sortDir?: 'asc' | 'desc'
  onSort?: (dir: 'asc' | 'desc') => void; onChange: (f: string[] | RangeFilter | undefined) => void; onClose: () => void
}) {
  const pop = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const [q, setQ] = useState('')
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect()
      setPos({ left: Math.max(8, Math.min(r.right - 260, window.innerWidth - 268)), top: r.bottom + 4 })
    }
    place()
    const onDown = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !anchor.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.select-pop')) onClose() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.month-pop')) onClose() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor, onClose])

  // Distinct values with how many rows have each.
  const values = useMemo(() => {
    if (c.filter !== 'values') return []
    const counts = new Map<string, number>()
    for (const r of rows) for (const v of asList(c.value ? c.value(r) : c.sort?.(r))) counts.set(v === '' ? BLANK : v, (counts.get(v === '' ? BLANK : v) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => (a[0] === BLANK ? 1 : b[0] === BLANK ? -1 : a[0].localeCompare(b[0], 'en', { numeric: true })))
  }, [rows, c])
  const picked = Array.isArray(filter) ? new Set(filter) : null // null = everything
  const needle = q.trim().toLowerCase()
  const visible = values.filter(([v]) => !needle || v.toLowerCase().includes(needle))
  const toggle = (v: string) => {
    const set = new Set(picked ?? values.map(([x]) => x))
    if (set.has(v)) set.delete(v); else set.add(v)
    onChange(set.size === values.length ? undefined : [...set])
  }
  const range = !Array.isArray(filter) ? filter ?? {} : {}

  if (typeof document === 'undefined') return null
  return createPortal(
    <div ref={pop} className="select-pop filter-pop" role="dialog" aria-label={`Filter ${c.label}`} style={{ left: pos.left, top: pos.top }}>
      {onSort ? (
        <div className="filter-sort">
          <button type="button" className={sortDir === 'asc' ? 'on' : ''} onClick={() => onSort('asc')}>{c.num || c.filter === 'range' ? 'Smallest first' : c.filter === 'month' ? 'Oldest first' : 'A → Z'}</button>
          <button type="button" className={sortDir === 'desc' ? 'on' : ''} onClick={() => onSort('desc')}>{c.num || c.filter === 'range' ? 'Largest first' : c.filter === 'month' ? 'Newest first' : 'Z → A'}</button>
        </div>
      ) : null}
      {c.filter === 'values' ? (
        <>
          <input className="select-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search values…" aria-label="Search values" autoFocus />
          <div className="filter-actions">
            <button type="button" className="link" onClick={() => onChange(undefined)}>Select all</button>
            <button type="button" className="link" onClick={() => onChange([])}>Clear all</button>
          </div>
          <ul className="filter-values">
            {visible.map(([v, n]) => (
              <li key={v}>
                <label><input type="checkbox" checked={!picked || picked.has(v)} onChange={() => toggle(v)} /> <span>{c.filter === 'values' && /^\d{4}-\d{2}$/.test(v) ? fmtMonth(v) : v}</span> <span className="muted">{n}</span></label>
              </li>
            ))}
            {!visible.length ? <li className="muted">No values</li> : null}
          </ul>
        </>
      ) : c.filter === 'range' ? (
        <div className="filter-range">
          <label>From<input type="number" inputMode="decimal" step="any" value={range.from ?? ''} onChange={(e) => onChange({ ...range, from: e.target.value })} /></label>
          <label>To<input type="number" inputMode="decimal" step="any" value={range.to ?? ''} onChange={(e) => onChange({ ...range, to: e.target.value })} /></label>
          <div className="hint">Values in the column’s unit{c.num ? ` (e.g. ${fmtNum(10)})` : ''}.</div>
        </div>
      ) : (
        <div className="filter-range">
          <label>From<MonthPicker value={range.from ?? ''} onChange={(v) => onChange({ ...range, from: v })} ariaLabel="From month" /></label>
          <label>To<MonthPicker value={range.to ?? ''} onChange={(v) => onChange({ ...range, to: v })} ariaLabel="To month" /></label>
        </div>
      )}
      <div className="filter-foot">
        <button type="button" className="link" onClick={() => { onChange(undefined); onClose() }}>Clear this filter</button>
        <button type="button" onClick={onClose}>Done</button>
      </div>
    </div>,
    document.body,
  )
}

/** Keeps a table's sort and column filters in a URL search parameter (`t`), as JSON. */
export function parseTableState(raw: string | undefined): TableState {
  if (!raw) return {}
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : {} } catch { return {} }
}
export const stringifyTableState = (s: TableState) => {
  const clean: TableState = { ...s, f: Object.fromEntries(Object.entries(s.f ?? {}).filter(([, f]) => isActive(f))) }
  if (!clean.sort) { delete clean.sort; delete clean.dir }
  if (!Object.keys(clean.f ?? {}).length) delete clean.f
  return Object.keys(clean).length ? JSON.stringify(clean) : undefined
}


/** Phones: the list of columns that can be sorted / filtered; picking one opens its usual sort & filter menu. */
function ColumnPicker({ anchor, items, onPick, onClose }: {
  anchor: HTMLElement; items: { key: string; label: string; note: string }[]; onPick: (key: string) => void; onClose: () => void
}) {
  const pop = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 8, top: 0 })
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 268)), top: r.bottom + 4 })
    const onDown = (e: MouseEvent | TouchEvent) => { if (!pop.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('touchstart', onDown) }
  }, [anchor, onClose])
  if (typeof document === 'undefined') return null
  return createPortal(
    <div ref={pop} className="select-pop filter-pop column-picker" style={{ left: pos.left, top: pos.top }} role="menu">
      <div className="muted" style={{ fontSize: 12, margin: '0 0 6px' }}>Sort or filter by</div>
      {items.map((it) => (
        <button key={it.key} type="button" role="menuitem" onClick={() => onPick(it.key)}>
          <span>{it.label}</span>{it.note ? <span className="muted">{it.note}</span> : null}
        </button>
      ))}
    </div>,
    document.body,
  )
}
