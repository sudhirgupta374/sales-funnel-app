import '@tanstack/react-start/server-only'
// SPA (Special Price Approval): an Excel sheet for rate approval, made from an opportunity. The app only produces the
// sheet; every "Generate SPA" saves a numbered revision (SPA-1, SPA-2…) with a full copy of what was printed, so any
// revision can be downloaded again. Made by the opportunity's owner or a manager.
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import ExcelJS from 'exceljs'
import type { DB } from './db.ts'
import { applicationAreas, companies, masterItems, productLines, products, projects, spas, users, type PublicUser } from './schema.ts'
import { ValidationError } from './errors.ts'
import { loadOpportunity } from './projects.ts'
import { linePacks } from '../lib/masters.ts'

export interface SpaCompetitorLine { competitorId: number | null; product: string; packSize: number | null; price: number | null; qty: number | null }
export interface SpaInput {
  customerSegmentId: number | null
  customerId: number | null
  customerCode: string
  orc: string
  paymentTermId: number | null
  validFrom: string
  validTill: string
  otherProducts: string
  taxTermId: number | null
  remarks: string
  competitors: SpaCompetitorLine[]
}

/** What one revision holds (stored as JSON; the Excel is built from it). */
export interface SpaData {
  revision: number
  createdAt: string
  createdBy: string
  opportunity: string
  code?: string // the opportunity's code, e.g. PR-00001/02 (older revisions have none)
  projectName?: string // for the file name (older revisions: taken from header.project)
  header: {
    customerSegment: string; region: string; state: string; project: string; contractor: string; orc: string
    otherProducts: string; validFrom: string; validTill: string; customer: string; customerCode: string; paymentTerms: string
    taxTerm: string; remarks: string
  }
  lines: { product: string; sapCode: string; packSize: number; packUnit: string; pricePerPack: number; packs: number; billing: number; ratePerUnit: number }[]
  competitors: { competitor: string; product: string; packSize: number | null; price: number | null; qty: number | null; billing: number | null }[]
  total: number
  input: SpaInput
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const fmtDay = (iso: string) => (DATE.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : '')

async function masterName(db: DB, kind: string, id: number | null | undefined, label: string, required = false) {
  if (id == null) {
    if (required) throw new ValidationError(`Choose the ${label.toLowerCase()}`)
    return ''
  }
  const [m] = await db.select().from(masterItems).where(and(eq(masterItems.id, id), eq(masterItems.kind, kind)))
  if (!m) throw new ValidationError(`${label} is not valid`)
  return m.name
}

/** The SPA lines from the opportunity's product lines: one line per SKU and price, packs added up across areas. */
async function spaLines(db: DB, opportunityId: number) {
  const rows = await db.select({
    qty: applicationAreas.qty, consumption: productLines.consumption, rate: productLines.rate, packSize: productLines.packSize,
    productId: products.id, name: products.name, sapCode: products.sapCode, unitId: products.unitId,
  }).from(productLines).innerJoin(applicationAreas, eq(applicationAreas.id, productLines.applicationAreaId))
    .innerJoin(products, eq(products.id, productLines.productId))
    .where(eq(applicationAreas.opportunityId, opportunityId)).orderBy(asc(applicationAreas.sortOrder), asc(productLines.sortOrder))
  const unitIds = [...new Set(rows.map((r) => r.unitId))]
  const units = unitIds.length ? await db.select({ id: masterItems.id, name: masterItems.name }).from(masterItems).where(inArray(masterItems.id, unitIds)) : []
  const out: SpaData['lines'] = []
  for (const r of rows) {
    const pricePerPack = +(r.rate * r.packSize).toFixed(2)
    const packs = linePacks(r.qty, r.consumption, r.packSize)
    const same = out.find((l) => l.sapCode === (r.sapCode ?? '') && l.product === r.name && l.pricePerPack === pricePerPack)
    if (same) { same.packs += packs; same.billing = +(same.packs * same.pricePerPack).toFixed(2); continue }
    out.push({
      product: r.name, sapCode: r.sapCode ?? '', packSize: r.packSize, packUnit: units.find((u) => u.id === r.unitId)?.name ?? '',
      pricePerPack, packs, billing: +(packs * pricePerPack).toFixed(2), ratePerUnit: r.rate,
    })
  }
  return out
}

/** Starting values for the SPA form: the last revision's answers, or sensible defaults. */
/** YYYY-MM-DD plus n months (the 31st becomes the month's last day). */
export function plusMonths(day: string, n: number) {
  const [y, mo, d] = day.split('-').map(Number)
  const last = new Date(Date.UTC(y, mo - 1 + n + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, mo - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}

/** "SPA-2 - Project - Opportunity - Bill-to party - DDMMYY.xlsx" */
export function spaFileName(d: SpaData) {
  const clean = (v: string) => v.replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  const day = new Date(d.createdAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: '2-digit' }).replace(/\//g, '')
  const project = d.projectName ?? d.header.project.split(',')[0]
  return `${[`SPA-${d.revision}`, project, d.opportunity, d.header.customer, day].map(clean).filter(Boolean).join(' - ')}.xlsx`
}

export async function spaDraft(db: DB, user: PublicUser, opportunityId: number) {
  const o = await loadOpportunity(db, user, opportunityId)
  const [last] = await db.select().from(spas).where(eq(spas.opportunityId, o.id)).orderBy(desc(spas.revision)).limit(1)
  const lines = await spaLines(db, o.id)
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  // A new revision starts from the last one's answers, valid from today for 3 months
  if (last) return { input: { ...(last.data as SpaData).input, validFrom: today, validTill: plusMonths(today, 3) }, lines }
  const defaults = await db.select().from(masterItems).where(inArray(masterItems.kind, ['customerSegment', 'taxTerm']))
    .orderBy(asc(masterItems.sortOrder))
  const customerId = o.applicatorId ?? (await db.select({ id: projects.accountId }).from(projects).where(eq(projects.id, o.projectId)))[0]?.id ?? null
  const customer = customerId ? (await db.select().from(companies).where(eq(companies.id, customerId)))[0] : undefined
  const input: SpaInput = {
    customerSegmentId: defaults.find((d) => d.kind === 'customerSegment' && d.active)?.id ?? null,
    customerId: customer?.id ?? null, customerCode: customer?.sapCustomerCode ?? '', orc: 'NA', paymentTermId: customer?.paymentTermId ?? null,
    validFrom: today, validTill: plusMonths(today, 3), otherProducts: '', remarks: '',
    taxTermId: (defaults.find((d) => d.kind === 'taxTerm' && d.flag && d.active) ?? defaults.find((d) => d.kind === 'taxTerm' && d.active))?.id ?? null,
    competitors: [],
  }
  return { input, lines }
}

export async function listSpas(db: DB, user: PublicUser, opportunityId: number) {
  const o = await loadOpportunity(db, user, opportunityId)
  return db.select({ id: spas.id, revision: spas.revision, totalL: spas.totalL, createdAt: spas.createdAt, createdByName: users.name })
    .from(spas).leftJoin(users, eq(users.id, spas.createdBy)).where(eq(spas.opportunityId, o.id)).orderBy(desc(spas.revision))
}

/** Saves a new SPA revision from the opportunity's current lines and the form's answers. */
export async function createSpa(db: DB, user: PublicUser, opportunityId: number, input: SpaInput) {
  const o = await loadOpportunity(db, user, opportunityId) // the owner (salespeople see only their own) or a manager
  const lines = await spaLines(db, o.id)
  if (!lines.length) throw new ValidationError('Add products to the application areas before making an SPA')
  for (const k of ['validFrom', 'validTill'] as const) if (input[k] && !DATE.test(input[k])) throw new ValidationError('Dates must be valid')
  if (!input.validFrom) throw new ValidationError('Give the “valid from” date')
  if (input.validTill && input.validTill < input.validFrom) throw new ValidationError('“Valid till” is before “valid from”')
  const [project] = await db.select().from(projects).where(eq(projects.id, o.projectId))
  const [owner] = await db.select().from(users).where(eq(users.id, project.ownerId))
  const companyName = async (id: number | null) => (id ? (await db.select({ name: companies.name, kind: companies.kind }).from(companies).where(eq(companies.id, id)))[0] : undefined)
  const customer = await companyName(input.customerId)
  if (input.customerId && (!customer || !['account', 'partner'].includes(customer.kind))) throw new ValidationError('The customer must be an account or a channel partner')
  if (!customer) throw new ValidationError('Choose the customer the SPA is for')
  const contractor = (await companyName(project.epcId))?.name ?? ''
  const competitorNames = await db.select({ id: masterItems.id, name: masterItems.name }).from(masterItems).where(eq(masterItems.kind, 'competitor'))
  const competitors = (input.competitors ?? []).filter((c) => c.competitorId || c.product).slice(0, 20).map((c) => ({
    competitor: competitorNames.find((x) => x.id === c.competitorId)?.name ?? '', product: String(c.product ?? '').slice(0, 200),
    packSize: c.packSize ?? null, price: c.price ?? null, qty: c.qty ?? null,
    billing: c.price != null && c.qty != null ? +(c.price * c.qty).toFixed(2) : null,
  }))
  const total = +lines.reduce((s, l) => s + l.billing, 0).toFixed(2)
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${spas.revision}), 0)::int` }).from(spas).where(eq(spas.opportunityId, o.id))
  const data: SpaData = {
    revision: max + 1, createdAt: new Date().toISOString(), createdBy: user.name, opportunity: o.name, code: o.code ?? undefined, projectName: project.name,
    header: {
      customerSegment: await masterName(db, 'customerSegment', input.customerSegmentId, 'Customer segment', true),
      // Region and MYKA state: of whoever makes the SPA (Team & settings)
      region: user.region ?? '', state: [user.state, user.cluster ? `(${user.cluster})` : ''].filter(Boolean).join(' '),
      project: [project.name, project.location, project.city].filter(Boolean).join(', '), contractor: contractor || 'NA',
      orc: input.orc || 'NA', otherProducts: input.otherProducts || 'NA', validFrom: input.validFrom, validTill: input.validTill,
      customer: customer.name, customerCode: input.customerCode, paymentTerms: await masterName(db, 'paymentTerm', input.paymentTermId, 'Payment terms', true),
      taxTerm: await masterName(db, 'taxTerm', input.taxTermId, 'Tax / freight term', true), remarks: input.remarks,
    },
    lines, competitors, total, input,
  }
  const [row] = await db.insert(spas).values({ opportunityId: o.id, revision: data.revision, data, totalL: total / 1e5, createdBy: user.id })
    .returning({ id: spas.id, revision: spas.revision })
  return row
}

/** One revision's data, if the user may see the opportunity. */
export async function getSpa(db: DB, user: PublicUser, spaId: number) {
  const [row] = await db.select().from(spas).where(eq(spas.id, spaId))
  if (!row) return null
  await loadOpportunity(db, user, row.opportunityId)
  return row.data as SpaData
}

// ---------- the Excel sheet (layout of the MYK Arment SPA form) ----------
const thin = { style: 'thin' as const, color: { argb: 'FF000000' } }
const box = { top: thin, left: thin, bottom: thin, right: thin }
const yellow = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFFF00' } }

export async function spaXlsx(d: SpaData) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Sales Funnel'
  const ws = wb.addWorksheet(`SPA-${d.revision}`, { pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1 } })
  ws.columns = [{ width: 34 }, { width: 20 }, { width: 10 }, { width: 11 }, { width: 10 }, { width: 14 }, { width: 22 }, { width: 12 }, { width: 18 }, { width: 13 }]
  const cell = (ref: string, value: ExcelJS.CellValue, opts: { bold?: boolean; fill?: boolean; center?: boolean; num?: string } = {}) => {
    const c = ws.getCell(ref)
    c.value = value
    c.border = box
    c.alignment = { vertical: 'middle', horizontal: opts.center ? 'center' : undefined, wrapText: true }
    if (opts.bold) c.font = { bold: true }
    if (opts.fill) c.fill = yellow
    if (opts.num) c.numFmt = opts.num
    return c
  }
  const merge = (range: string, value: ExcelJS.CellValue, opts: Parameters<typeof cell>[2] = {}) => {
    ws.mergeCells(range)
    return cell(range.split(':')[0], value, opts)
  }
  const h = d.header
  merge('A1:H1', 'MYK Arment Pvt Ltd - Special Price Approval', { bold: true })
  merge('I1:J1', [`SPA-${d.revision}`, d.code, fmtDay(d.createdAt.slice(0, 10))].filter(Boolean).join(' · '), { bold: true, center: true })
  ws.getRow(1).height = 30
  const pairs: [string, string, string, string][] = [
    ['Customer Segment', '( Please mention the appropriate segment in the adjacent box like Contractor/Builder/Direct )', '', h.customerSegment],
    ['Region', h.region, 'Valid from date', fmtDay(h.validFrom)],
    ['MYKA State', h.state, 'Valid Till date', fmtDay(h.validTill) || 'NA'],
    ['Name and address of the Project', h.project, 'Customer Name', h.customer],
    ['Contractor Details', h.contractor, 'Customer Code', h.customerCode || ''],
    ['ORC (if any ) % with details', h.orc, 'Payment Terms', h.paymentTerms],
    ['Other Products Expected', h.otherProducts, 'Total Business Scope in lakh', `₹ ${(d.total / 1e5).toFixed(2)}`],
  ]
  pairs.forEach(([a, b, c, e], i) => {
    const r = 2 + i
    cell(`A${r}`, a, { bold: true })
    if (i === 0) { merge(`B${r}:H${r}`, b); merge(`I${r}:J${r}`, e, { fill: true, center: true }) }
    else { merge(`B${r}:F${r}`, b, { center: true, fill: i === 3 }); merge(`G${r}:H${r}`, c, { bold: true }); merge(`I${r}:J${r}`, e, { center: true, fill: i <= 2 || i === 4 }) }
  })
  let r = 2 + pairs.length
  merge(`A${r}:J${r}`, 'MYKA PRODUCTS PRICE CALCULATION SHEET', { bold: true })
  r++
  const head = ['Product Name', 'SAP CODE', 'Pack Size', 'Ex-Factory', 'Discount %', 'Price per Pack', 'Tax/Freight /other cost', 'Quantity', 'Billing value in lacs', 'Rate per unit']
  head.forEach((t, i) => cell(`${String.fromCharCode(65 + i)}${r}`, t, { bold: true, center: true }))
  for (const l of d.lines) {
    r++
    const vals: ExcelJS.CellValue[] = [l.product, l.sapCode, l.packSize, '', '', l.pricePerPack, h.taxTerm, l.packs, l.billing, l.ratePerUnit]
    vals.forEach((v, i) => cell(`${String.fromCharCode(65 + i)}${r}`, v, { num: i === 5 || i === 8 ? '#,##,##0.00' : i === 7 ? '#,##0.00' : i === 9 ? '0.00' : undefined }))
  }
  r++
  merge(`A${r}:G${r}`, '')
  cell(`H${r}`, 'Total', { bold: true })
  cell(`I${r}`, d.total, { bold: true, num: '#,##,##0.00' })
  cell(`J${r}`, '')
  r += 1
  merge(`A${r}:J${r}`, 'COMPETETION PRODUCTS PRICE CALCULATION SHEET', { bold: true })
  r++
  const ch = ['Competitor - Company and Product', 'SAP CODE', 'Pack Size', 'Ex-Factory', 'Discount %', 'Discounted Price', 'Tax/Freight /other cost', 'Quantity', 'Billing Value', '']
  ch.forEach((t, i) => cell(`${String.fromCharCode(65 + i)}${r}`, t, { bold: true, center: true }))
  const comps = d.competitors.length ? d.competitors : Array.from({ length: 3 }, () => null)
  for (const c of comps) {
    r++
    const vals: ExcelJS.CellValue[] = c ? [[c.competitor, c.product].filter(Boolean).join(' - '), '', c.packSize ?? '', '', '', c.price ?? '', '', c.qty ?? '', c.billing ?? '', ''] : Array(10).fill('')
    vals.forEach((v, i) => cell(`${String.fromCharCode(65 + i)}${r}`, v, { num: i === 5 || i === 8 ? '#,##,##0.00' : undefined }))
  }
  r++
  merge(`A${r}:G${r}`, '')
  cell(`H${r}`, 'Total', { bold: true })
  cell(`I${r}`, d.competitors.reduce((s, c) => s + (c.billing ?? 0), 0) || '', { bold: true, num: '#,##,##0.00' })
  cell(`J${r}`, '')
  r++
  cell(`A${r}`, 'Any other Conditions / Remarks', { bold: true })
  merge(`B${r}:J${r}`, [h.taxTerm, h.remarks].filter(Boolean).join('. '))
  r++
  merge(`A${r}:J${r}`, 'To be filled by Branch Accounts /Sales Accounts', { bold: true, fill: true, center: true })
  for (const t of ['1. Average days in which payment days', '2. Credit Limit (Value):', '3. Credit Period (Days):']) { r++; cell(`A${r}`, t); merge(`B${r}:J${r}`, '') }
  r++
  cell(`A${r}`, '4. Present O/s Age wise:', { bold: true })
  merge(`B${r}:C${r}`, 'Total Outstanding', { center: true }); merge(`D${r}:E${r}`, '0 - 30 Days', { center: true })
  merge(`F${r}:H${r}`, '30 - 60 Days', { center: true }); merge(`I${r}:J${r}`, '60 - 90 Days', { center: true })
  r++
  cell(`A${r}`, ''); merge(`B${r}:C${r}`, ''); merge(`D${r}:E${r}`, ''); merge(`F${r}:H${r}`, ''); merge(`I${r}:J${r}`, '')
  ws.getRow(r).height = 36
  r++
  cell(`A${r}`, 'Approvals Matrix', { bold: true })
  merge(`B${r}:C${r}`, 'Sales Manager', { center: true }); merge(`D${r}:E${r}`, 'NSM-CSD', { center: true })
  merge(`F${r}:H${r}`, 'GM-Sales & Specification', { center: true }); merge(`I${r}:J${r}`, 'MD', { center: true })
  ws.getRow(r).height = 48
  r++
  merge(`A${r}:J${r}`, 'Note: No Column must be left blank, column not applicable must be filled as NA.')
  r++
  merge(`A${r}:J${r}`, 'Addressed to: Concerned at HO - Sales Accounts')
  return Buffer.from(await wb.xlsx.writeBuffer())
}
