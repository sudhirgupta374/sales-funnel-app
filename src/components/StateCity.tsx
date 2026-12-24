// State and city dropdowns (from the States / Cities masters), posted as the text fields `state` and `city`.
// New entries start with the user's own state and city; a missing city can be added on the spot.
import { useId, useState } from 'react'
import { ErrorBox, Field, Modal, SearchSelect, useFeedback, useSubmit } from './ui.tsx'
import { SimilarWarning, useSimilar } from './Companies.tsx'
import { addCityFn, similarCitiesFn } from '../lib/api.ts'
import { mastersOf, useMeta } from '../lib/session.ts'

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function StateCityFields({ state: s0, city: c0, isNew, disabled }: { state?: string | null; city?: string | null; isNew?: boolean; disabled?: boolean }) {
  const meta = useMeta()
  const id = useId()
  // A new entry starts with the user's state and city
  const [state, setState] = useState((isNew && !s0 ? meta.user.state : s0) ?? '')
  const [city, setCity] = useState((isNew && !c0 && !s0 ? meta.user.city : c0) ?? '')
  const [added, setAdded] = useState<{ name: string; stateId: number }[]>([])
  const [adding, setAdding] = useState(false)
  const states = mastersOf(meta, 'state')
  const st = states.find((x) => same(x.name, state))
  const cityNames = st
    ? [...new Set([...mastersOf(meta, 'city').filter((c) => c.parentId === st.id && c.active).map((c) => c.name),
      ...added.filter((a) => a.stateId === st.id).map((a) => a.name)])].sort((a, b) => a.localeCompare(b))
    : []
  const stateOpts: [string, string][] = states.filter((x) => x.active || same(x.name, state)).map((x) => [x.name, x.name])
  if (state && !st) stateOpts.unshift([state, `${state} (not in the list)`])
  const cityOpts = cityNames.map((c) => ({ value: c, label: c }))
  if (city && !cityNames.some((c) => same(c, city))) cityOpts.unshift({ value: city, label: `${city} (not in the list)` })
  return (
    <>
      <Field name="state" label="State" type="select" placeholder="— choose —" value={st?.name ?? state} disabled={disabled}
        onChange={(v) => { if (!same(v, state)) setCity(''); setState(v) }} options={stateOpts} />
      <div className="field">
        <label htmlFor={id}>City</label>
        <div className="with-button">
          <SearchSelect id={id} name="city" value={cityNames.find((c) => same(c, city)) ?? city} disabled={disabled || !state} options={cityOpts}
            placeholder={state ? '— choose —' : 'Choose the state first'} onChange={setCity} />
          {disabled || !st ? null : <button type="button" onClick={() => setAdding(true)} title="Add a city that is not in the list">+ New</button>}
        </div>
      </div>
      {adding && st ? <CityDialog stateId={st.id} stateName={st.name} onClose={() => setAdding(false)}
        onCreated={(name) => { setAdded((a) => [...a, { name, stateId: st.id }]); setCity(name) }} /> : null}
    </>
  )
}

function CityDialog({ stateId, stateName, onClose, onCreated }: { stateId: number; stateName: string; onClose: () => void; onCreated: (name: string) => void }) {
  const { toast } = useFeedback()
  const [name, setName] = useState('')
  const matches = useSimilar((n) => similarCitiesFn({ data: { stateId, name: n } }), name)
  const { busy, error, onSubmit } = useSubmit(async () => {
    const c = await addCityFn({ data: { stateId, name, allowDuplicate: matches.length > 0 } })
    toast(`${c.name} added to ${stateName}`)
    onCreated(c.name)
    onClose()
  })
  return (
    <Modal title={`New city in ${stateName}`} onClose={onClose} small>
      <form onSubmit={onSubmit}>
        <div className="form-grid"><Field name="cityName" label="City" required wide value={name} onChange={setName} /></div>
        <SimilarWarning matches={matches} what="cities" />
        <ErrorBox error={error} />
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{matches.length ? 'Add anyway' : 'Add'}</button>
        </div>
      </form>
    </Modal>
  )
}
