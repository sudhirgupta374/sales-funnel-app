// Deleting a project or an opportunity. Allowed while no sales status has changed. After that only an admin can,
// in steps: read what goes with it, type the name, then confirm.
import { useState } from 'react'
import { ErrorBox, Modal } from './ui.tsx'

export function DeleteDialog({ what, name, gone, locked, onDelete, onClose }: {
  what: 'project' | 'opportunity'; name: string
  /** what goes with it, e.g. ['2 opportunities', 'their application areas', 'activity'] */
  gone: string[]
  /** a status has changed: only an admin gets here, and must type the name */
  locked: boolean
  onDelete: (confirmName?: string) => Promise<void>; onClose: () => void
}) {
  const [step, setStep] = useState<1 | 2>(1)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const matches = typed.trim().toLowerCase() === name.trim().toLowerCase()
  const go = async () => {
    setBusy(true); setError(null)
    try { await onDelete(locked ? typed : undefined) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Modal title={`Delete ${what} · ${name}`} onClose={onClose} small>
      {step === 1 ? <>
        {locked ? <p className="danger-text" style={{ marginTop: 0 }}><strong>A sales status has changed on this {what}.</strong> Normally it can only be dropped.
          As an admin you can still delete it.</p> : null}
        <p style={{ marginTop: locked ? undefined : 0 }}>This permanently deletes:</p>
        <ul>{gone.map((g) => <li key={g}>{g}</li>)}</ul>
        <p className="muted">It can’t be undone.</p>
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          {locked
            ? <button type="button" className="danger" onClick={() => setStep(2)}>Continue…</button>
            : <button type="button" className="danger" onClick={go} disabled={busy}>Delete</button>}
        </div>
      </> : (
        <form onSubmit={(e) => { e.preventDefault(); if (matches) go() }}>
          <div className="field wide">
            <label htmlFor="confirm-name">Type the {what} name to confirm: <strong>{name}</strong></label>
            <input id="confirm-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off" />
          </div>
          <ErrorBox error={error} />
          <div className="form-actions">
            <button type="button" onClick={() => setStep(1)} disabled={busy}>Back</button>
            <button type="submit" className="danger" disabled={!matches || busy}>Delete permanently</button>
          </div>
        </form>
      )}
      {step === 1 ? <ErrorBox error={error} /> : null}
    </Modal>
  )
}
