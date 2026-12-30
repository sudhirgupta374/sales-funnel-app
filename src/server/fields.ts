import '@tanstack/react-start/server-only'
// Editable fields per entity, with light validation and type coercion.

type FieldDef =
  | { type: 'text'; max: number; required?: boolean; label?: string }
  | { type: 'number'; required?: boolean; label?: string }
  | { type: 'month'; label?: string }
  | { type: 'bool' }
  | { type: 'yesno'; label?: string } // '' → null, yes/no → true/false
  | { type: 'ref'; required?: boolean; label?: string }

const t = (max = 200, label?: string): FieldDef => ({ type: 'text', max, label })
const req = (max = 200, label?: string): FieldDef => ({ type: 'text', max, required: true, label })
const n = (label?: string, required = false): FieldDef => ({ type: 'number', label, required })
const ref = (label?: string, required = false): FieldDef => ({ type: 'ref', label, required })
const month = (label?: string): FieldDef => ({ type: 'month', label })
const bool = (): FieldDef => ({ type: 'bool' })
const yesNo = (label?: string): FieldDef => ({ type: 'yesno', label })

export const ENTITIES = {
  project: {
    name: req(200, 'Project name'), accountId: ref('Account', true), projectTypeId: ref('Project type', true), costCr: n('Project cost (₹ Cr)', true),
    businessSegmentId: ref('Business segment', true), subSegmentId: ref('Business sub-segment', true), epcId: ref(), architectId: ref(), pmcId: ref(),
    projectStatusId: ref(), location: req(200, 'Location'), city: t(80), state: t(80), contactName: t(), contactPhone: t(40, 'Contact number'), remarks: t(4000),
  },
  opportunity: {
    name: req(120, 'Opportunity name'), salesStatusId: ref('Sales status', true), expectedConv: month('Expected conversion month'),
    specStatusId: ref(), applicatorId: ref(), distributorId: ref(), remarks: t(4000),
    outcomeMonth: month('Won / lost month'), lostReasonId: ref('Lost reason'), winReasonId: ref('Win reason'), closeRemarks: t(2000, 'Remark'),
    specHandled: yesNo('Handled by specifications'), durationMonths: n('Duration (months)'), execStart: month('Execution start month'),
    tripartite: yesNo('Tripartite warranty'), techService: yesNo('Technical service'),
    reason2Id: ref('Second reason'), reason3Id: ref('Third reason'), ourPosition: t(20, 'MYK position'),
    competitorPosition: t(20, 'Competitor position'), quotationValueL: n('Quotation value (₹ L)'),
  },
  company: {
    name: req(200, 'Name'), city: t(80), state: t(80), remarks: t(4000), accountType: t(40), coverage: t(40),
    focusedSector: t(40), sapCustomerCode: t(40, 'SAP customer code'), paymentTermId: ref('Payment terms'),
    headOffice: t(80, 'Head office'), regionalOffice: t(80, 'Regional office'), turnoverCr: n('Annual turnover (₹ Cr)'),
  },
  contact: { name: req(120, 'Contact name'), designation: t(120), phone: t(40), email: t(200) },
  product: {
    name: req(200, 'Product name'), sapCode: t(40, 'SAP code'), packType: t(20, 'Pack type'), packSize: n('Pack size', true),
    unitId: ref('Unit', true), rate: n('Price per unit', true), familyId: ref('Product family', true),
    category2: t(120), vap: bool(), focus: t(40),
  },
  masterItem: { name: req(120, 'Name'), parentId: ref(), unitId: ref('Default unit'), tag: t(20), flag: bool(), minValue: n('From'), maxValue: n('To') },
} satisfies Record<string, Record<string, FieldDef>>

export type Entity = keyof typeof ENTITIES

export class ValidationError extends Error {
  status = 400
}

const label = (key: string, def: FieldDef) =>
  ('label' in def && def.label) || key.replace(/Id$/, '').replace(/([A-Z0-9])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase())

// Returns only known fields from `body`, coerced. With `partial`, missing fields are left out.
export function clean(entity: Entity, body: unknown, { partial = false } = {}): Record<string, any> {
  const defs = ENTITIES[entity] as Record<string, FieldDef>
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, def] of Object.entries(defs)) {
    const required = 'required' in def && def.required
    if (!(key in src) || src[key] === undefined) {
      if (!partial && required) throw new ValidationError(`${label(key, def)} is required`)
      continue
    }
    let v: unknown = src[key]
    switch (def.type) {
      case 'text':
        v = v == null ? '' : String(v).trim()
        if ((v as string).length > def.max) throw new ValidationError(`${label(key, def)} is too long`)
        break
      case 'number':
        if (v === '' || v == null) { v = null; break }
        v = Number(v)
        if (!Number.isFinite(v)) throw new ValidationError(`${label(key, def)} must be a number`)
        if ((v as number) < 0) throw new ValidationError(`${label(key, def)} cannot be negative`)
        break
      case 'month':
        v = v == null ? '' : String(v).trim()
        if (v && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v as string)) throw new ValidationError(`${label(key, def)} must be a month`)
        break
      case 'bool':
        v = v === true || v === 1 || v === '1' || v === 'true' || v === 'on'
        break
      case 'yesno': {
        const x = typeof v === 'string' ? v.trim().toLowerCase() : v
        if (x === '' || x == null) v = null
        else if (x === true || x === 'yes' || x === 'true' || x === '1') v = true
        else if (x === false || x === 'no' || x === 'false' || x === '0') v = false
        else throw new ValidationError(`${label(key, def)} must be Yes or No`)
        break
      }
      case 'ref':
        v = v === '' || v == null ? null : Number(v)
        if (v !== null && !(Number.isInteger(v) && (v as number) > 0)) throw new ValidationError(`${label(key, def)} is invalid`)
        break
    }
    if (required && (v === null || v === '')) throw new ValidationError(`${label(key, def)} is required`)
    out[key] = v
  }
  return out
}
