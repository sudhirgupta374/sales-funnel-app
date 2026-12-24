// Activity log (shown in a side panel) and the floating quick-note button on project and opportunity pages.
import { useEffect, useRef, useState } from 'react'
import { ErrorBox, fmtDate, useFeedback, useSubmit } from './ui.tsx'
import { addNoteFn } from '../lib/api.ts'

export type ActivityItem = { id: number; at: Date | string; note: string; userName: string | null; opportunityName?: string | null }

export function ActivityList({ items, empty = 'No activity yet.' }: { items: ActivityItem[]; empty?: string }) {
  if (!items.length) return <p className="muted">{empty}</p>
  return (
    <ul className="activity">
      {items.map((a) => (
        <li key={a.id}>
          <div className="note">{a.opportunityName ? <span className="tag">{a.opportunityName}</span> : null}{a.note}</div>
          <div className="meta">{a.userName ?? 'Someone'} · {fmtDate(a.at)}</div>
        </li>
      ))}
    </ul>
  )
}

/** A floating "Note" button. The note is saved on the project, tagged with the opportunity when one is given. */
export function NoteButton({ projectId, opportunityId, about, onAdded }: {
  projectId: number; opportunityId?: number; about: string; onAdded: () => void
}) {
  const { toast } = useFeedback()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!open) return
    box.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal-back, .drawer-back')) setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  const { busy, error, onSubmit } = useSubmit(async (data, form) => {
    await addNoteFn({ data: { id: projectId, note: String(data.note ?? ''), opportunityId: opportunityId ?? null } })
    form.reset()
    setOpen(false)
    toast('Note saved')
    onAdded()
  })
  return (
    <>
      {open ? (
        <div className="card note-pop" role="dialog" aria-label="Add a note">
          <h2>Note</h2>
          <p className="muted" style={{ margin: '0 0 8px', fontSize: 12 }}>About {about}</p>
          <form onSubmit={onSubmit}>
            <textarea ref={box} name="note" rows={4} placeholder="Log a call, visit, sample, quotation…" aria-label="Note"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit() }} />
            <ErrorBox error={error} />
            <div className="form-actions">
              <button type="button" onClick={() => setOpen(false)}>Cancel</button>
              <button className="primary" type="submit" disabled={busy}>Save note</button>
            </div>
          </form>
        </div>
      ) : null}
      <button type="button" className="primary note-fab" onClick={() => setOpen((v) => !v)} aria-expanded={open}>📝 Note</button>
    </>
  )
}
