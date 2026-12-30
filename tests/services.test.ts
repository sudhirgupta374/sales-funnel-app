import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { testDb } from './testdb.ts'
import type { DB } from '../src/server/db.ts'
import * as schema from '../src/server/schema.ts'
import type { PublicUser } from '../src/server/schema.ts'
import * as svc from '../src/server/services.ts'
import { categoryFor, linePacks, lineQty, lineValueL } from '../src/lib/masters.ts'
import { normalizeName, similarity } from '../src/lib/similar.ts'

let db: DB
let admin: PublicUser
let manager: PublicUser
let sales: PublicUser
let sales2: PublicUser
let m: Awaited<ReturnType<typeof svc.listMasters>>
const id = (kind: string, name: string) => {
  const row = m.find((x) => x.kind === kind && x.name.toLowerCase() === name.toLowerCase())
  if (!row) throw new Error(`no ${kind} ${name}`)
  return row.id
}
let accountId: number
let projectId: number
let oppId: number
/** MYK position / won-lost against / competitor position, required when winning or losing */
const VS = { ourPosition: 'L1', against: 'unknown', competitorPosition: 'Not known', quotationValueL: 25 }

beforeAll(async () => { db = await testDb() })

describe('reference data and users', () => {
  test('first-run setup creates the admin once; masters and the 690 SKUs are seeded', async () => {
    const r = await svc.setup(db, { name: 'Admin', email: 'Admin@Example.com', password: 'secret123', cluster: 'MUMBAI' })
    admin = r.user
    expect(admin.role).toBe('admin')
    await expect(svc.setup(db, { name: 'X', email: 'x@example.com', password: 'secret123' })).rejects.toThrow(/already done/)
    const meta = await svc.getMeta(db, admin)
    m = meta.masters
    expect(meta.products.length).toBe(690)
    expect(m.filter((x) => x.kind === 'projectCategory').map((x) => x.name)).toEqual(['Mid-size', 'Large', 'Mega', 'Ultra mega'])
    expect(m.filter((x) => x.kind === 'salesStatus' && x.locked).map((x) => x.name)).toEqual(['In-process', 'Won', 'Lost', 'Dropped'])
    // Product segment comes from the family (Category 1)
    const sealant = meta.products.find((p) => p.name === 'SealArm EMS:-5Kgs')!
    const family = m.find((x) => x.id === sealant.familyId)!
    expect(family.name).toBe('Building joints & sealants')
    expect(m.find((x) => x.id === family.parentId)!.name).toBe('Waterproofing')
    // Tidy names: masters in sentence case, short forms kept
    expect(m.filter((x) => x.kind === 'subSegment').map((x) => x.name)).toEqual(expect.arrayContaining(['IT park', 'F&B', 'Road & bridges']))
    expect(m.filter((x) => x.kind === 'lostReason').map((x) => x.name)).toEqual(expect.arrayContaining(['PA/PBA selection', 'Partial award']))
  })

  test('admin adds the team', async () => {
    manager = await svc.createUser(db, admin, { name: 'Priya', email: 'priya@example.com', password: 'password1', role: 'manager', cluster: 'MUMBAI' })
    sales = await svc.createUser(db, admin, { name: 'Satilal', email: 'sati@example.com', password: 'password1', cluster: 'MUMBAI' })
    sales2 = await svc.createUser(db, admin, { name: 'Vinayak', email: 'vin@example.com', password: 'password2', cluster: 'MUMBAI' })
    await expect(svc.createUser(db, sales, { name: 'X', email: 'y@example.com', password: 'password1' })).rejects.toThrow(/Not allowed/)
    expect((await svc.login(db, 'SATI@example.com', 'password1')).user.id).toBe(sales.id)
  })
})

describe('calculations', () => {
  test('project category from cost ranges (from inclusive, to exclusive)', () => {
    const r = m.filter((x) => x.kind === 'projectCategory')
    expect(categoryFor(19.99, r)).toBeNull()
    expect(categoryFor(20, r)!.name).toBe('Mid-size')
    expect(categoryFor(100, r)!.name).toBe('Large')
    expect(categoryFor(2000, r)!.name).toBe('Mega')
    expect(categoryFor(10000, r)!.name).toBe('Ultra mega')
  })

  test('line value = area qty × consumption × rate ÷ 1,00,000', () => {
    expect(lineValueL(10000, 2, 99)).toBeCloseTo(19.8)
    // Quantities round up to whole packs: 1,000 Kg in 4.5 Kg packs = 223 packs = 1,003.5 Kg
    expect([linePacks(1000, 1, 4.5), lineQty(1000, 1, 4.5), +lineValueL(1000, 1, 100, 4.5).toFixed(4)]).toEqual([223, 1003.5, 1.0035])
  })

  test('name similarity ignores case, punctuation and company suffixes', () => {
    expect(normalizeName('Lodha Developers Pvt. Ltd.')).toBe('lodha developers')
    expect(similarity('Lodha Developers Pvt Ltd', 'LODHA DEVELOPERS LIMITED')).toBe(1)
    expect(similarity('Shapoorji Pallonji', 'Shapoorji Palonji')).toBeGreaterThanOrEqual(0.9)
    expect(similarity('Godrej Properties', 'Oberoi Realty')).toBeLessThan(0.9)
  })
})

describe('masters', () => {
  test('salespeople add companies after a duplicate check; only admins edit them', async () => {
    // Accounts keep name, type, coverage, sector, SAP code and payment terms (no city); key contacts can come with them
    await expect(svc.createCompany(db, sales, 'account', { name: 'Kalpataru Ltd', contacts: [{ name: '', phone: '98200 22222' }] })).rejects.toThrow(/name of each key contact/)
    const acc = await svc.createCompany(db, sales, 'account', { name: 'Lodha Developers Pvt Ltd', city: 'Mumbai', paymentTermId: id('paymentTerm', '60 days'),
      contacts: [{ name: 'Anita Shah', phone: '98200 33333', email: 'anita@lodha.test' }, { name: '', phone: '', email: '' }] })
    accountId = acc.id
    expect(acc.city).toBe('')
    expect(acc.paymentTermId).toBe(id('paymentTerm', '60 days'))
    expect(acc.contacts.map((c) => [c.name, c.phone, c.email])).toEqual([['Anita Shah', '98200 33333', 'anita@lodha.test']])
    expect(m.filter((x) => x.kind === 'paymentTerm').map((x) => x.name)).toEqual(['Advance', '15 days', '30 days', '45 days', '60 days', '75 days', '90 days', '105 days', '120 days'])
    await expect(svc.createCompany(db, sales2, 'account', { name: 'LODHA DEVELOPERS LIMITED' })).rejects.toThrow(/Similar accounts already exist: Lodha Developers Pvt Ltd/)
    expect(await svc.similarCompanies(db, 'account', 'Lodha Developers')).toHaveLength(1)
    // Same name in another directory is fine, and "create anyway" is allowed
    await svc.createCompany(db, sales2, 'partner', { name: 'Lodha Developers', isApplicator: 'on' })
    await svc.createCompany(db, sales2, 'account', { name: 'Lodha Developers Ltd' }, true)
    await expect(svc.updateCompany(db, sales, accountId, { coverage: 'Regional' })).rejects.toThrow(/Not allowed/)
    const updated = await svc.updateCompany(db, admin, accountId, { coverage: 'Regional' })
    expect(updated.coverage).toBe('Regional')
    // Pick-lists come from masters; offices from the Cities master; turnover in ₹ Cr
    await expect(svc.updateCompany(db, admin, accountId, { coverage: 'Galactic' })).rejects.toThrow(/Coverage: “Galactic” is not in the list/)
    await expect(svc.updateCompany(db, admin, accountId, { headOffice: 'Atlantis' })).rejects.toThrow(/Head office: “Atlantis” is not in the list/)
    const offices = await svc.updateCompany(db, admin, accountId, { headOffice: 'mumbai', regionalOffice: 'Pune', turnoverCr: '1250.5' })
    expect([offices.headOffice, offices.regionalOffice, offices.turnoverCr]).toEqual(['Mumbai', 'Pune', 1250.5])
    // Renaming a master entry follows through to the accounts that use it
    const regional = id('coverage', 'Regional')
    await svc.saveMasterItem(db, admin, 'coverage', regional, { name: 'Regional (West)' })
    expect((await svc.getCompany(db, accountId)).coverage).toBe('Regional (West)')
    await svc.saveMasterItem(db, admin, 'coverage', regional, { name: 'Regional' })
  })

  test('anyone can add contacts; only admins delete them', async () => {
    const c = await svc.saveContact(db, sales, accountId, null, { name: 'Rahul Mehta', designation: 'Purchase manager', phone: '98200 00000' })
    await svc.saveContact(db, sales2, accountId, c.id, { phone: '98200 11111' })
    await expect(svc.deleteContact(db, sales, c.id)).rejects.toThrow(/Not allowed/)
    expect((await svc.getCompany(db, accountId)).contacts.find((x) => x.id === c.id)?.phone).toBe('98200 11111')
  })

  test('admin-only masters; locked sales statuses can’t change; new statuses are always Open', async () => {
    await expect(svc.saveMasterItem(db, sales, 'competitor', null, { name: 'Fosroc' })).rejects.toThrow(/Not allowed/)
    await svc.saveMasterItem(db, admin, 'competitor', null, { name: 'Fosroc' })
    await svc.saveMasterItem(db, admin, 'competitor', null, { name: 'Sika' })
    await expect(svc.saveMasterItem(db, admin, 'competitor', null, { name: 'fosroc' })).rejects.toThrow(/already exists/)
    await expect(svc.saveMasterItem(db, admin, 'salesStatus', id('salesStatus', 'WON'), { name: 'CONVERTED' })).rejects.toThrow(/fixed entry/)
    await expect(svc.setMasterActive(db, admin, id('salesStatus', 'LOST'), false)).rejects.toThrow(/fixed entry/)
    const s = await svc.saveMasterItem(db, admin, 'salesStatus', null, { name: 'TECHNICAL APPROVAL', tag: 'won' })
    expect(s.tag).toBe('open')
    await expect(svc.saveMasterItem(db, admin, 'subSegment', null, { name: 'MALLS' })).rejects.toThrow(/Choose the business segment/)
    await svc.saveMasterItem(db, admin, 'subSegment', null, { name: 'MALLS', parentId: id('businessSegment', 'BUILDINGS') })
    const history = await svc.listAudit(db, admin)
    expect(history.some((h) => h.label === 'competitor: Fosroc' && h.action === 'created')).toBe(true)
    expect(history.some((h) => h.entity === 'company' && h.action === 'updated')).toBe(true)
    m = await svc.listMasters(db)
  })

  test('products: admin edits; area units are not product units', async () => {
    await expect(svc.saveProduct(db, admin, null, { name: 'Test', packSize: 1, unitId: id('unit', 'rmt'), rate: 10, familyId: id('productFamily', 'Industrial Flooring') }))
      .rejects.toThrow(/area unit/)
    const p = await svc.saveProduct(db, admin, null, { name: 'Test Coat', packSize: 4, unitId: id('unit', 'Kg'), rate: 100, familyId: id('productFamily', 'Industrial Flooring') })
    await expect(svc.saveProduct(db, sales, p.id, { rate: 1 })).rejects.toThrow(/Not allowed/)
    expect((await svc.saveProduct(db, admin, p.id, { rate: 120 })).rate).toBe(120)
  })
})

describe('projects', () => {
  const base = () => ({ name: 'Lodha World Towers', location: 'Worli', accountId, costCr: 1500, businessSegmentId: id('businessSegment', 'BUILDINGS'), subSegmentId: id('subSegment', 'RESIDENTIAL'), projectTypeId: id('projectType', 'PRIVATE') })

  test('create: required fields, minimum cost ₹20 Cr, sub-segment must match the segment', async () => {
    await expect(svc.createProject(db, sales, { ...base(), costCr: 12 })).rejects.toThrow(/at least ₹20 Cr/)
    await expect(svc.createProject(db, sales, { ...base(), accountId: '' })).rejects.toThrow(/Account is required/)
    await expect(svc.createProject(db, sales, { ...base(), projectTypeId: '' })).rejects.toThrow(/Project type is required/)
    await expect(svc.createProject(db, sales, { ...base(), subSegmentId: undefined })).rejects.toThrow(/Business sub-segment is required/)
    await expect(svc.createProject(db, sales, { ...base(), subSegmentId: id('subSegment', 'METRO') })).rejects.toThrow(/does not belong/)
    projectId = (await svc.createProject(db, sales, base())).id
    const p = await svc.getProject(db, sales, projectId)
    expect(p.categoryName).toBe('Large')
    expect(p.ownerId).toBe(sales.id)
  })

  test('duplicate project names are checked across all owners, showing only name and owner', async () => {
    await expect(svc.createProject(db, sales2, { ...base(), name: 'LODHA WORLD TOWERS' })).rejects.toThrow(/Lodha World Towers \(Satilal\)/)
    expect(await svc.similarProjects(db, 'Lodha World Tower')).toEqual([{ name: 'Lodha World Towers', ownerName: 'Satilal' }])
    const other = await svc.createProject(db, sales2, { ...base(), name: 'Lodha World Towers B', allowDuplicate: true })
    await expect(svc.getProject(db, sales, other.id)).rejects.toThrow(/not found/)
  })

  test('category follows the cost ranges when an admin changes them', async () => {
    const large = id('projectCategory', 'Large')
    await svc.saveMasterItem(db, admin, 'projectCategory', large, { minValue: 100, maxValue: 1000 })
    await svc.saveMasterItem(db, admin, 'projectCategory', id('projectCategory', 'Mega'), { minValue: 1000, maxValue: 10000 })
    expect((await svc.getProject(db, sales, projectId)).categoryName).toBe('Mega')
    await svc.saveMasterItem(db, admin, 'projectCategory', large, { minValue: 100, maxValue: 2000 })
    await svc.saveMasterItem(db, admin, 'projectCategory', id('projectCategory', 'Mega'), { minValue: 2000, maxValue: 10000 })
    expect((await svc.getProject(db, sales, projectId)).categoryName).toBe('Large')
  })

  test('salespeople see their own projects; managers see all and can reassign', async () => {
    expect((await svc.listProjects(db, sales)).map((p) => p.name)).toEqual(['Lodha World Towers'])
    expect((await svc.listProjects(db, manager)).length).toBe(2)
    await svc.updateProject(db, sales, projectId, { ownerId: sales2.id }) // ignored for salespeople
    expect((await svc.getProject(db, sales, projectId)).ownerId).toBe(sales.id)
    await expect(svc.deleteProject(db, sales2, projectId)).rejects.toThrow(/not found/i) // not theirs
  })

  test('delete until a status changes; then drop (all lost / dropped) and restore; admins can still delete by typing the name', async () => {
    const { id: pid } = await svc.createProject(db, sales, { ...base(), name: 'Delete Rules Tower' })
    const { id: a } = await svc.createOpportunity(db, sales, pid, { noCompetitor: 'yes', name: 'Untouched', expectedConv: '2027-05' })
    expect((await svc.getProject(db, sales, pid)).canDelete).toBe(true)
    // a status change locks the opportunity and the project, even when it is changed back
    await svc.updateOpportunity(db, sales, a, { salesStatusId: id('salesStatus', 'QUOTED') })
    await svc.updateOpportunity(db, sales, a, { salesStatusId: id('salesStatus', 'IN-PROCESS') })
    const o = await svc.getOpportunity(db, sales, a)
    expect([o.statusChanged, o.canDelete]).toEqual([true, false])
    await expect(svc.deleteOpportunity(db, sales, a)).rejects.toThrow(/status has changed/)
    await expect(svc.deleteOpportunity(db, manager, a)).rejects.toThrow(/status has changed/)
    await expect(svc.deleteProject(db, sales, pid)).rejects.toThrow(/can’t be deleted/)
    // a fresh opportunity alongside it can still be deleted
    const { id: b } = await svc.createOpportunity(db, sales, pid, { noCompetitor: 'yes', name: 'Fresh', expectedConv: '2027-05' })
    await svc.deleteOpportunity(db, sales, b)
    // drop: only when every opportunity is lost or dropped
    await expect(svc.dropProject(db, sales, pid, 'Shelved')).rejects.toThrow(/all its opportunities are lost or dropped/)
    await svc.updateOpportunity(db, sales, a, { salesStatusId: id('salesStatus', 'DROPPED'), closeRemarks: 'Client went with the EPC’s vendor' })
    await expect(svc.dropProject(db, sales, pid, ' ')).rejects.toThrow(/reason/)
    await svc.dropProject(db, sales, pid, 'Shelved by the client')
    expect((await svc.listProjects(db, sales)).some((p) => p.id === pid)).toBe(false)
    expect((await svc.listProjects(db, sales, { dropped: true })).map((p) => p.id)).toEqual([pid])
    await expect(svc.createOpportunity(db, sales, pid, { noCompetitor: 'yes', name: 'New', expectedConv: '2027-05' })).rejects.toThrow(/Restore it first/)
    await svc.restoreProject(db, sales, pid)
    expect((await svc.listProjects(db, sales)).some((p) => p.id === pid)).toBe(true)
    // admin: steps — the name must be typed
    await expect(svc.deleteProject(db, admin, pid)).rejects.toThrow(/Type the name/)
    await expect(svc.deleteProject(db, admin, pid, 'Delete Rules')).rejects.toThrow(/Type the name/)
    await svc.deleteProject(db, admin, pid, 'delete rules tower')
    await expect(svc.getProject(db, admin, pid)).rejects.toThrow(/not found/i)
  })
})

describe('opportunities, areas and product lines', () => {
  test('a new opportunity starts open and needs a conversion month', async () => {
    await expect(svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'Basement waterproofing' })).rejects.toThrow(/conversion month/)
    await expect(svc.createOpportunity(db, sales, projectId, { name: 'X', salesStatusId: id('salesStatus', 'WON'), ...VS, expectedConv: '2027-01' })).rejects.toThrow(/open status/)
    oppId = (await svc.createOpportunity(db, sales, projectId, {
      name: 'Basement waterproofing', expectedConv: '2027-02', competitorIds: `${id('competitor', 'Fosroc')},${id('competitor', 'Sika')}`,
    })).id
    const o = await svc.getOpportunity(db, sales, oppId)
    expect(m.find((x) => x.id === o.salesStatusId)!.name).toBe('In-process')
    expect(o.specHandled).toBe(false)
    expect(o.competitorIds).toHaveLength(2)
  })

  test('areas and product lines: qty = area × consumption, value in lakhs, rate defaults to the master', async () => {
    const meta = await svc.getMeta(db, sales)
    const twoCP = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!
    const primer = meta.products.find((p) => p.name === 'AquaArm 1K:-25Kgs')!
    const area = { areaId: id('applicationArea', 'WET AREAS'), qty: 10000, unitId: id('unit', 'm²') }
    await expect(svc.saveAreas(db, sales, oppId, [{ ...area, unitId: id('unit', 'Kg'), lines: [] }])).rejects.toThrow(/area unit/)
    await expect(svc.saveAreas(db, sales, oppId, [{ ...area, lines: [{ productId: twoCP.id, consumption: 0, rate: null }] }])).rejects.toThrow(/consumption/)
    const o = await svc.saveAreas(db, sales, oppId, [{ ...area, lines: [
      { productId: twoCP.id, consumption: 2, rate: null },
      { productId: primer.id, consumption: 0.2, rate: 250 },
    ] }])
    expect([o.areas[0].lines[0].rate, o.areas[0].lines[0].packSize]).toEqual([99, 25])
    expect(o.valueL).toBeCloseTo(19.8 + 5)
    const list = await svc.listProjects(db, sales)
    expect(list[0].openValueL).toBeCloseTo(24.8)
    expect(list[0].productSegmentIds).toEqual([id('productSegment', 'WATERPROOFING')])
    expect((await svc.listProjects(db, sales, { productSegment: id('productSegment', 'FLOORING') })).length).toBe(0)
    const p = await svc.getProject(db, sales, projectId)
    expect(p.activity.some((a) => /Material value ₹0.00 L → ₹24.80 L/.test(a.note))).toBe(true)
  })

  test('must-win: needs an open opportunity, max 10 per cluster, drops off when nothing is open', async () => {
    const empty = await svc.createProject(db, sales, { location: 'Worli', name: 'Oberoi Sky City', accountId, costCr: 400, businessSegmentId: id('businessSegment', 'BUILDINGS'), subSegmentId: id('subSegment', 'COMMERCIAL'), projectTypeId: id('projectType', 'PRIVATE') })
    await expect(svc.updateProject(db, sales, empty.id, { mustWin: true })).rejects.toThrow(/open opportunity/)
    await svc.updateProject(db, sales, projectId, { mustWin: true })
    expect((await svc.getProject(db, sales, projectId)).mustWin).toBe(true)
  })

  test('closing: LOST needs a reason, DROPPED a remark; closed status changes need a why; details are manager-only', async () => {
    const lost = id('salesStatus', 'LOST')
    await expect(svc.updateOpportunity(db, sales, oppId, { salesStatusId: lost, ...VS })).rejects.toThrow(/reason/)
    // MYK position, won / lost against and the competitor's position are required (Not known allowed)
    // The quotation value is required when it is won or lost
    await expect(svc.updateOpportunity(db, sales, oppId, { salesStatusId: lost, lostReasonId: id('lostReason', 'PRICE FACTOR') })).rejects.toThrow(/quotation value/)
    const lostBase = { salesStatusId: lost, lostReasonId: id('lostReason', 'PRICE FACTOR'), quotationValueL: 40 }
    await expect(svc.updateOpportunity(db, sales, oppId, lostBase)).rejects.toThrow(/MYK position/)
    await expect(svc.updateOpportunity(db, sales, oppId, { ...lostBase, ourPosition: 'L1' })).rejects.toThrow(/lost against/)
    await expect(svc.updateOpportunity(db, sales, oppId, { ...lostBase, ourPosition: 'L1', against: 'unknown' })).rejects.toThrow(/competitor’s position/)
    await expect(svc.updateOpportunity(db, sales, oppId, { salesStatusId: id('salesStatus', 'DROPPED') })).rejects.toThrow(/remark/)
    const won = { salesStatusId: id('salesStatus', 'WON'), ...VS }
    await expect(svc.updateOpportunity(db, sales, oppId, won)).rejects.toThrow(/main reason for the win/)
    // "Partial award" is a loss-only reason
    await expect(svc.updateOpportunity(db, sales, oppId, { ...won, winReasonId: id('lostReason', 'Partial award') })).rejects.toThrow(/loss reason, not a win reason/)
    Object.assign(won, { winReasonId: id('lostReason', 'Specification') })
    await expect(svc.updateOpportunity(db, sales, oppId, won)).rejects.toThrow(/duration/)
    await expect(svc.updateOpportunity(db, sales, oppId, { ...won, durationMonths: 6, execStart: '2027-01' })).rejects.toThrow(/tripartite/)
    await svc.updateOpportunity(db, sales, oppId, { ...won, durationMonths: 6, execStart: '2027-01', tripartite: 'yes', techService: 'no' }, new Date(2026, 11, 19))
    const wonO = await svc.getOpportunity(db, sales, oppId)
    expect([wonO.durationMonths, wonO.execStart, wonO.tripartite, wonO.techService]).toEqual([6, '2027-01', true, true]) // tripartite forces tech service
    const o = await svc.getOpportunity(db, sales, oppId)
    expect(o.stage).toBe('won')
    expect(o.outcomeMonth).toBe('2026-12')
    // Must-win switched off: no open opportunity left
    const p = await svc.getProject(db, sales, projectId)
    expect(p.mustWin).toBe(false)
    expect(p.activity.some((a) => /no open opportunity left/.test(a.note))).toBe(true)
    // Closed: areas locked; details only for managers
    await expect(svc.updateOpportunity(db, sales, oppId, { remarks: 'x' })).rejects.toThrow(/only a manager/)
    expect(wonO.wonValueL).toBeCloseTo(24.8) // value at award, fixed
    // A won opportunity's scope can still change (needs a reason); the value at award stays as it was
    const wonAreas = wonO.areas.map((a) => ({ areaId: a.areaId, qty: a.qty, unitId: a.unitId,
      lines: a.lines.map((l) => ({ productId: l.productId, consumption: l.consumption, rate: l.rate })) }))
    await expect(svc.saveAreas(db, sales, oppId, wonAreas)).rejects.toThrow(/reason for changing the scope/)
    const bigger = await svc.saveAreas(db, sales, oppId, [{ ...wonAreas[0], qty: wonAreas[0].qty * 2 }], 'Client added the podium')
    expect([bigger.valueL.toFixed(3), bigger.wonValueL?.toFixed(3)]).toEqual(['49.600', '24.800'])
    expect(bigger.activity[0].note).toMatch(/Won scope changed ₹24.80 L → ₹49.60 L. Why: Client added the podium/)
    await svc.saveAreas(db, sales, oppId, wonAreas, 'Back to the original scope')
    await svc.updateOpportunity(db, manager, oppId, { remarks: 'Fixed by manager' })
    // WON → LOST directly by the salesperson, with a reason for the change
    expect(wonO.winReasonId).toBe(id('lostReason', 'Specification'))
    const winOnly = await svc.saveMasterItem(db, admin, 'lostReason', null, { name: 'Technical demo', tag: 'win' })
    await expect(svc.updateOpportunity(db, sales, oppId, { salesStatusId: lost, ...VS, lostReasonId: winOnly.id, changeReason: 'x' })).rejects.toThrow(/win reason, not a loss reason/)
    const toLost = { salesStatusId: lost, ...VS, lostReasonId: id('lostReason', 'PRICE FACTOR'), outcomeMonth: '2026-11' }
    await expect(svc.updateOpportunity(db, sales, oppId, toLost)).rejects.toThrow(/reason for changing/)
    await expect(svc.updateOpportunity(db, sales, oppId, { ...toLost, outcomeMonth: '2099-01', changeReason: 'x' })).rejects.toThrow(/lost month can’t be later than this month/)
    await svc.updateOpportunity(db, sales, oppId, { ...toLost, changeReason: 'Client cancelled the order' })
    const lostO = await svc.getOpportunity(db, sales, oppId)
    expect([lostO.stage, lostO.outcomeMonth, lostO.tripartite, lostO.durationMonths, lostO.wonValueL, lostO.winReasonId]).toEqual(['lost', '2026-11', null, null, null, null])
    await expect(svc.saveAreas(db, sales, oppId, [], 'x')).rejects.toThrow(/lost; its application areas/)
    expect(lostO.activity[0].note).toMatch(/Won → Lost.*Price factor.*Why: Client cancelled the order/)
    expect(await svc.listClosedOpportunities(db, sales, 'won')).toEqual([])
    const lostList = await svc.listClosedOpportunities(db, manager, 'lost')
    expect(lostList.map((x) => x.name)).toEqual(['Basement waterproofing'])
    expect(lostList[0].valueL).toBeCloseTo(24.8)
    // Reopened by the salesperson (needs a month and a why); closing fields are cleared
    await svc.updateOpportunity(db, sales, oppId, { salesStatusId: id('salesStatus', 'QUOTED'), expectedConv: '2027-03', changeReason: 'Client re-tendered' })
    const re = await svc.getOpportunity(db, sales, oppId)
    expect([re.stage, re.lostReasonId, re.outcomeMonth]).toEqual(['open', null, ''])
    // Then won
    await svc.updateOpportunity(db, sales, oppId, { salesStatusId: id('salesStatus', 'WON'), ...VS, winReasonId: id('lostReason', 'Brand pull'), durationMonths: 4, execStart: '2027-04', tripartite: 'no', techService: 'yes' }, new Date(2027, 2, 5))
    expect((await svc.listClosedOpportunities(db, sales, 'won'))[0].outcomeMonth).toBe('2027-03')
    // Opportunity notes appear on the opportunity and on the project
    await svc.addNote(db, sales, projectId, 'Met the PMC', oppId)
    expect((await svc.getOpportunity(db, sales, oppId)).activity[0].note).toBe('Met the PMC')
    expect((await svc.getProject(db, sales, projectId)).activity[0]).toMatchObject({ note: 'Met the PMC', opportunityName: 'Basement waterproofing' })
  })

  test('application areas carry an admin-editable default unit', async () => {
    const raft = id('applicationArea', 'RAFT')
    const meta = await svc.getMeta(db, sales)
    expect(meta.masters.find((m) => m.id === raft)?.unitId).toBe(id('unit', 'm²'))
    const joint = await svc.saveMasterItem(db, admin, 'applicationArea', null, { name: 'EXPANSION JOINT', unitId: id('unit', 'rmt') })
    expect(joint.unitId).toBe(id('unit', 'rmt'))
    await expect(svc.saveMasterItem(db, admin, 'applicationArea', joint.id, { unitId: id('unit', 'Kg') })).rejects.toThrow(/area unit/)
    await expect(svc.saveMasterItem(db, sales, 'applicationArea', null, { name: 'PLINTH' })).rejects.toThrow()
  })

  test('partial award: the rest stays open, is lost, or is discarded; a lower rate alone leaves no balance', async () => {
    const meta = await svc.getMeta(db, sales)
    const A = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!.id
    const B = meta.products.find((p) => p.name === 'AquaArm 1K:-25Kgs')!.id
    const sqm = id('unit', 'm²'), raft = id('applicationArea', 'RAFT'), terrace = id('applicationArea', 'TERRACE')
    const mk = async (name: string) => {
      const { id: oid } = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name, expectedConv: '2027-05', specHandled: 'yes' })
      await svc.saveAreas(db, sales, oid, [
        { areaId: raft, qty: 1000, unitId: sqm, lines: [{ productId: A, consumption: 2, rate: 100 }, { productId: B, consumption: 1, rate: 50 }] },
        { areaId: terrace, qty: 500, unitId: sqm, lines: [{ productId: A, consumption: 1, rate: 100 }] },
      ])
      return svc.getOpportunity(db, sales, oid) // 2.5 L + 0.5 L = 3.0 L
    }
    const input = { salesStatusId: id('salesStatus', 'WON'), ...VS, winReasonId: id('lostReason', 'Price factor'), durationMonths: 3, execStart: '2027-06', tripartite: 'no', techService: 'no' }
    // Awarded: raft 600 m² with product A only (at a lower rate); terrace not awarded.
    const award = (o: Awaited<ReturnType<typeof mk>>) => [{ srcAreaId: o.areas[0].id, areaId: raft, qty: 600, unitId: sqm,
      lines: [{ srcLineId: o.areas[0].lines[0].id, productId: A, consumption: 2, rate: 90 }] }]

    // 1. Rest kept open as a new opportunity
    const o1 = await mk('Partial A')
    expect(o1.specHandled).toBe(true)
    await expect(svc.winOpportunity(db, sales, o1.id, { input, areas: award(o1) })).rejects.toThrow(/choose what happens/)
    await expect(svc.winOpportunity(db, sales, o1.id, { input, areas: award(o1), balance: 'open' })).rejects.toThrow(/conversion month/)
    const r1 = await svc.winOpportunity(db, sales, o1.id, { input, areas: award(o1), balance: 'open', balanceConv: '2027-08' })
    expect(r1.wonValue).toBeCloseTo(1.08)
    expect(r1.balanceValue).toBeCloseTo(1.8) // raft 400 m² (A+B) 1.0 L + primer B over the awarded 600 m² 0.3 L + terrace 0.5 L
    const won1 = await svc.getOpportunity(db, sales, o1.id)
    expect([won1.stage, won1.valueL.toFixed(2), won1.wonValueL?.toFixed(2)]).toEqual(['won', '1.08', '1.08'])
    const bal1 = await svc.getOpportunity(db, sales, r1.balanceId!)
    expect([bal1.name, bal1.stage, bal1.expectedConv, bal1.valueL.toFixed(2), bal1.specHandled, bal1.balanceOfId])
      .toEqual(['Partial A – balance', 'open', '2027-08', '1.80', true, o1.id])
    expect(bal1.areas.map((a) => [a.qty, a.lines.length])).toEqual([[400, 2], [600, 1], [500, 1]])

    // 2. Rest lost (Partial award)
    const o2 = await mk('Partial B')
    const r2 = await svc.winOpportunity(db, sales, o2.id, { input, areas: award(o2), balance: 'lost' })
    const bal2 = await svc.getOpportunity(db, sales, r2.balanceId!)
    expect([bal2.stage, m.find((x) => x.id === bal2.lostReasonId)?.name]).toEqual(['lost', 'Partial award'])
    expect((await svc.listClosedOpportunities(db, sales, 'lost')).some((x) => x.name === 'Partial B – balance')).toBe(true)

    // 3. Rest discarded: only noted in the activity log
    const o3 = await mk('Partial C')
    const r3 = await svc.winOpportunity(db, sales, o3.id, { input, areas: award(o3), balance: 'discard' })
    expect(r3.balanceId).toBeNull()
    expect((await svc.getOpportunity(db, sales, o3.id)).activity.some((a) => /Awarded ₹1.08 L of ₹3.00 L quoted.*discarded/.test(a.note))).toBe(true)

    // 4. Same quantities at a lower rate: no balance, no question
    const o4 = await mk('Partial D')
    const same = o4.areas.map((a) => ({ srcAreaId: a.id, areaId: a.areaId, qty: a.qty, unitId: a.unitId,
      lines: a.lines.map((l) => ({ srcLineId: l.id, productId: l.productId, consumption: l.consumption, rate: l.rate * 0.9 })) }))
    const r4 = await svc.winOpportunity(db, sales, o4.id, { input, areas: same })
    expect([r4.balanceId, r4.balanceValue]).toEqual([null, 0])
    await expect(svc.winOpportunity(db, sales, o4.id, { input, areas: same })).rejects.toThrow(/already won/)
  })

  test('directories: EPC, Architect and PMC from accounts by type, channel partners by type; products need approval; anyone adds competitors', async () => {
    // Channel partner: PA, PBA or both
    await expect(svc.createCompany(db, sales, 'partner', { name: 'Nobody Partners' })).rejects.toThrow(/applicator \(PA\), a distributor \(PBA\), or both/)
    const both = await svc.createCompany(db, sales, 'partner', { name: 'Aqua Floor Solutions', isApplicator: 'on', isDistributor: 'on' }, true)
    expect([both.isApplicator, both.isDistributor]).toEqual([true, true])
    // Architects and PMCs are accounts whose type feeds that project field
    const archFirm = await svc.createCompany(db, sales, 'account', { name: 'Talati & Partners', accountType: 'Architect' }, true)
    const firm = await svc.createCompany(db, sales, 'account', { name: 'Sterling Engineering', accountType: 'Consultant' }, true)
    const pmcFirm = await svc.createCompany(db, sales, 'account', { name: 'Turner Project Management', accountType: 'PMC' }, true)
    // EPC must be an account of type EPC or Contractor
    const dev = await svc.createCompany(db, sales, 'account', { name: 'Godrej Properties', accountType: 'Developer' }, true)
    const epc = await svc.createCompany(db, sales, 'account', { name: 'Capacite Infraprojects', accountType: 'Contractor' }, true)
    const base = { name: 'Godrej Reserve', location: 'Vikhroli', accountId: dev.id, costCr: 300, businessSegmentId: id('businessSegment', 'BUILDINGS'), subSegmentId: id('subSegment', 'RESIDENTIAL'), projectTypeId: id('projectType', 'PRIVATE'), allowDuplicate: true }
    await expect(svc.createProject(db, sales, { ...base, epcId: dev.id })).rejects.toThrow(/EPC \/ civil contractor/)
    await expect(svc.createProject(db, sales, { ...base, epcId: epc.id, pmcId: firm.id })).rejects.toThrow(/PMC \(an account/)
    await expect(svc.createProject(db, sales, { ...base, epcId: epc.id, architectId: firm.id })).rejects.toThrow(/Architect \(an account/)
    const p = await svc.createProject(db, sales, { ...base, epcId: epc.id, architectId: archFirm.id, pmcId: pmcFirm.id })
    let d = await svc.getProject(db, sales, p.id)
    expect([d.epcName, d.architectName, d.pmcName]).toEqual(['Capacite Infraprojects', 'Talati & Partners', 'Turner Project Management'])
    await svc.updateProject(db, sales, p.id, { pmcId: '' })
    d = await svc.getProject(db, sales, p.id)
    expect([d.architectName, d.pmcName]).toEqual(['Talati & Partners', ''])
    // An admin can point another type at a field (e.g. Consultant → Architect)
    await svc.saveMasterItem(db, admin, 'accountType', id('accountType', 'Consultant'), { tag: 'architect' })
    await svc.updateProject(db, sales, p.id, { architectId: firm.id })
    await svc.saveMasterItem(db, admin, 'accountType', id('accountType', 'Consultant'), { tag: 'none' })
    // Opportunity: PA must be an applicator, PBA a distributor
    await expect(svc.createOpportunity(db, sales, p.id, { noCompetitor: 'yes', name: 'X', expectedConv: '2027-01', distributorId: firm.id })).rejects.toThrow(/Distributor \(PBA\) is not valid/)
    await svc.createOpportunity(db, sales, p.id, { noCompetitor: 'yes', name: 'Y', expectedConv: '2027-01', applicatorId: both.id, distributorId: both.id })

    // Products: a salesperson's product waits for approval
    const unit = id('unit', 'Kg'), family = id('productFamily', 'Waterproofing System')
    await expect(svc.addProduct(db, sales, { name: 'AquaArm 2C-P:-25Kg', packSize: 25, unitId: unit, rate: 100, familyId: family })).rejects.toThrow(/Similar products already exist/)
    const np = await svc.addProduct(db, sales, { name: 'AquaArm Crystal Seal:-20Kgs', packSize: 20, unitId: unit, rate: 300, familyId: family })
    expect(np.approved).toBe(false)
    const { id: oid } = await svc.createOpportunity(db, sales, p.id, { noCompetitor: 'yes', name: 'Z', expectedConv: '2027-01' })
    const area = { areaId: id('applicationArea', 'RAFT'), qty: 100, unitId: id('unit', 'm²'), lines: [{ productId: np.id, consumption: 1, rate: null }] }
    await expect(svc.saveAreas(db, sales, oid, [area])).rejects.toThrow(/waiting for an admin's approval/)
    await expect(svc.reviewProduct(db, sales, np.id, true)).rejects.toThrow(/Not allowed/)
    await svc.reviewProduct(db, admin, np.id, true)
    await svc.saveAreas(db, sales, oid, [area])
    const rejectMe = await svc.addProduct(db, sales, { name: 'Totally New Grout', packSize: 25, unitId: unit, rate: 50, familyId: family })
    await svc.reviewProduct(db, admin, rejectMe.id, false)
    expect((await svc.listProducts(db)).some((x) => x.name === 'Totally New Grout')).toBe(false)

    // Competitors: anyone adds, with the duplicate check
    await expect(svc.addCompetitor(db, sales, 'fosroc')).rejects.toThrow(/Similar competitors already exist: Fosroc/)
    const comp = await svc.addCompetitor(db, sales, 'Pidilite  Industries ')
    expect(comp.name).toBe('Pidilite Industries')
    await expect(svc.saveMasterItem(db, sales, 'competitor', comp.id, { name: 'X' })).rejects.toThrow(/Not allowed/)
    m = await svc.listMasters(db)
  })

  test('same-name companies in a directory are merged (links and contacts move to the oldest)', async () => {
    const a = await svc.createCompany(db, sales, 'partner', { name: 'Merge Me', isApplicator: 'on' }, true)
    const b = await svc.createCompany(db, sales, 'partner', { name: 'MERGE ME', isDistributor: 'on' }, true)
    await svc.saveContact(db, sales, b.id, null, { name: 'Ravi' })
    await svc.mergeDuplicateCompanies(db)
    const merged = await svc.getCompany(db, a.id)
    expect([merged.isApplicator, merged.isDistributor, merged.contacts.map((c) => c.name)]).toEqual([true, true, ['Ravi']])
    await expect(svc.getCompany(db, b.id)).rejects.toThrow(/not found/)
  })

  test('names are kept exactly as typed (only stray spaces go); codes are set by the database', async () => {
    const st = await svc.saveMasterItem(db, admin, 'projectStatus', null, { name: '  PRE TENDER   STAGE ' })
    expect(st.name).toBe('PRE TENDER STAGE')
    const c = await svc.createCompany(db, sales, 'account', { name: 'Delhi Metro Rail Corporation (DMRC)', accountType: 'CONSULTANT' }, true)
    expect([c.name, c.accountType]).toEqual(['Delhi Metro Rail Corporation (DMRC)', 'Consultant'])
    const caps = await svc.createCompany(db, sales, 'partner', { name: 'SAFE ENTERPRISES', isApplicator: 'on' }, true)
    expect(caps.name).toBe('SAFE ENTERPRISES')
    const comp = await svc.saveMasterItem(db, admin, 'competitor', null, { name: 'DR. FIXIT' })
    expect(comp.name).toBe('DR. FIXIT')
    // Readable codes: AC- / CP- per directory, PR- per project, project code + /nn per opportunity (copies get the next number)
    expect(c.code).toMatch(/^AC-\d{5}$/)
    expect(caps.code).toMatch(/^CP-\d{5}$/)
    const acc = await svc.createCompany(db, sales, 'account', { name: 'Codes Test Developers' }, true)
    expect(Number(acc.code!.slice(3))).toBe(Number(c.code!.slice(3)) + 1)
    const p = await svc.createProject(db, sales, { name: 'Codes Test Tower', location: 'Thane', accountId: acc.id, costCr: 300, businessSegmentId: id('businessSegment', 'BUILDINGS'),
      subSegmentId: id('subSegment', 'RESIDENTIAL'), projectTypeId: id('projectType', 'PRIVATE'), allowDuplicate: true })
    const d = await svc.getProject(db, sales, p.id)
    expect(d.code).toMatch(/^PR-\d{5}$/)
    const o1 = await svc.createOpportunity(db, sales, p.id, { noCompetitor: 'yes', name: 'Basement', expectedConv: '2027-03' })
    const o2 = await svc.createOpportunity(db, sales, p.id, { noCompetitor: 'yes', name: 'Terrace', expectedConv: '2027-03' })
    const [a, b] = await Promise.all([svc.getOpportunity(db, sales, o1.id), svc.getOpportunity(db, sales, o2.id)])
    expect([a.code, b.code]).toEqual([`${d.code}/01`, `${d.code}/02`])
  })

  test('project contacts gather every linked company', async () => {
    const pa = await svc.createCompany(db, sales, 'partner', { name: 'Waterproof Solutions', isApplicator: 'on' })
    await svc.saveContact(db, sales, pa.id, null, { name: 'Anil', designation: 'Owner' })
    const opp2 = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'Podium', expectedConv: '2027-04', applicatorId: pa.id })
    expect(opp2.id).toBeGreaterThan(0)
    const c = await svc.getProjectContacts(db, sales, projectId)
    expect(c.companies.map((x) => [x.role, x.name, x.contacts.length])).toEqual([['account', 'Lodha Developers Pvt Ltd', 2], ['channel partner', 'Waterproof Solutions', 1]])
  })

  test('split: part of the scope goes to another applicator as its own opportunity (open, then won), and old per-area applicators are converted', async () => {
    const meta = await svc.getMeta(db, sales)
    const A = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!.id
    const sqm = id('unit', 'm²'), raft = id('applicationArea', 'RAFT'), terrace = id('applicationArea', 'TERRACE')
    const pa1 = await svc.createCompany(db, sales, 'partner', { name: 'Headway Waterproofing', isApplicator: 'on' }, true)
    const pa2 = await svc.createCompany(db, sales, 'partner', { name: 'Badri Coatings', isApplicator: 'on' }, true)
    const pa3 = await svc.createCompany(db, sales, 'partner', { name: 'Erocare Engineers', isApplicator: 'on' }, true)
    const dist = await svc.createCompany(db, sales, 'partner', { name: 'Safe Enterprises', isDistributor: 'on' }, true)
    const sika = id('competitor', 'Sika')
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, { competitorIds: [sika], name: 'Split PA', expectedConv: '2027-05', applicatorId: pa1.id, distributorId: dist.id })
    const line = [{ productId: A, consumption: 1, rate: 100 }]
    await svc.saveAreas(db, sales, oid, [{ areaId: raft, qty: 10000, unitId: sqm, lines: line }, { areaId: terrace, qty: 2000, unitId: sqm, lines: line }]) // 10 + 2 L
    const o = await svc.getOpportunity(db, sales, oid)
    const [raftArea, terraceArea] = o.areas

    // checks
    await expect(svc.splitOpportunity(db, sales, oid, { applicatorId: dist.id, parts: [{ srcAreaId: raftArea.id, qty: 1 }] })).rejects.toThrow(/Applicator \(PA\) is not valid/)
    await expect(svc.splitOpportunity(db, sales, oid, { applicatorId: pa1.id, parts: [{ srcAreaId: raftArea.id, qty: 1 }] })).rejects.toThrow(/different applicator/)
    await expect(svc.splitOpportunity(db, sales, oid, { applicatorId: pa2.id, parts: [{ srcAreaId: raftArea.id, qty: 20000 }] })).rejects.toThrow(/at most/)
    await expect(svc.splitOpportunity(db, sales, oid, { applicatorId: pa2.id, parts: [] })).rejects.toThrow(/at least one/)
    await expect(svc.splitOpportunity(db, sales, oid, { applicatorId: pa2.id, parts: [{ srcAreaId: raftArea.id, qty: 10000 }, { srcAreaId: terraceArea.id, qty: 2000 }] })).rejects.toThrow(/Leave some scope/)

    // open: 4,000 m² of raft and the whole terrace go to Badri
    const r = await svc.splitOpportunity(db, sales, oid, { applicatorId: pa2.id, parts: [{ srcAreaId: raftArea.id, qty: 4000 }, { srcAreaId: terraceArea.id, qty: 2000 }] })
    const orig = await svc.getOpportunity(db, sales, oid)
    const part = await svc.getOpportunity(db, sales, r.newId)
    expect(orig.name).toBe('Split PA – Headway Waterproofing')
    expect(part.name).toBe('Split PA – Badri Coatings')
    expect(orig.areas.map((a) => a.qty)).toEqual([6000])
    expect(part.areas.map((a) => [a.areaId, a.qty, a.lines[0].productId, a.lines[0].rate])).toEqual([[raft, 4000, A, 100], [terrace, 2000, A, 100]])
    expect([orig.valueL, part.valueL]).toEqual([6, 6])
    expect(part.stage).toBe('open')
    expect(part.competitorIds).toEqual([sika])
    expect([part.applicatorId, part.distributorId, part.expectedConv, part.splitFromId, part.splitFromName]).toEqual([pa2.id, dist.id, '2027-05', oid, 'Split PA – Headway Waterproofing'])
    expect(orig.splitInto.map((x) => x.id)).toEqual([r.newId])

    // won: splitting needs a reason; won value and quotation value are divided in proportion
    await svc.updateOpportunity(db, sales, oid, { salesStatusId: id('salesStatus', 'WON'), ...VS, quotationValueL: 9, winReasonId: id('lostReason', 'Price factor'),
      durationMonths: 6, execStart: '2027-06', tripartite: 'no', techService: 'no' })
    const w = (await svc.getOpportunity(db, sales, oid)).areas[0]
    await expect(svc.splitOpportunity(db, sales, oid, { applicatorId: pa3.id, parts: [{ srcAreaId: w.id, qty: 1500 }] })).rejects.toThrow(/reason/)
    const r2 = await svc.splitOpportunity(db, sales, oid, { applicatorId: pa3.id, parts: [{ srcAreaId: w.id, qty: 1500 }], reason: 'Client gave part to Erocare' })
    const [a2, b2] = await Promise.all([svc.getOpportunity(db, sales, oid), svc.getOpportunity(db, sales, r2.newId)])
    expect(b2.name).toBe('Split PA – Erocare Engineers')
    expect([b2.stage, b2.execStart, b2.durationMonths, b2.winReasonId]).toEqual(['won', '2027-06', 6, id('lostReason', 'Price factor')])
    expect([a2.wonValueL, b2.wonValueL]).toEqual([4.5, 1.5])
    expect([a2.quotationValueL, b2.quotationValueL]).toEqual([6.75, 2.25])
    expect(b2.activity.some((x) => x.note.includes('Client gave part to Erocare'))).toBe(true)

    // one-time conversion: an area that named its own applicator becomes a separate opportunity
    const { id: old } = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'Old split', expectedConv: '2027-05', applicatorId: pa1.id })
    await svc.saveAreas(db, sales, old, [{ areaId: raft, qty: 1000, unitId: sqm, lines: line }, { areaId: terrace, qty: 500, unitId: sqm, lines: line }])
    const oldAreas = (await svc.getOpportunity(db, sales, old)).areas
    await db.update(schema.applicationAreas).set({ applicatorId: pa2.id }).where(eq(schema.applicationAreas.id, oldAreas[1].id))
    await svc.separateAreaApplicators(db)
    const kept = await svc.getOpportunity(db, sales, old)
    expect(kept.areas.map((a) => a.qty)).toEqual([1000])
    expect(kept.splitInto).toHaveLength(1)
    const moved = await svc.getOpportunity(db, sales, kept.splitInto[0].id)
    expect([moved.name, moved.applicatorId, moved.areas.map((a) => a.qty)]).toEqual(['Old split – Badri Coatings', pa2.id, [500]])
  })

  test('copy: a new open opportunity with the same scope for another PA / PBA; delete clears split links', async () => {
    const meta = await svc.getMeta(db, sales)
    const A = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!.id
    const pa = await svc.createCompany(db, sales, 'partner', { name: 'Copy Applicators', isApplicator: 'on' }, true)
    const pba = await svc.createCompany(db, sales, 'partner', { name: 'Copy Distributors', isDistributor: 'on' }, true)
    const sika = id('competitor', 'Sika')
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, { competitorIds: [sika], name: 'Copy me', expectedConv: '2027-05', specStatusId: id('specStatus', 'APPROVED'), remarks: 'Trial done' })
    await svc.saveAreas(db, sales, oid, [{ areaId: id('applicationArea', 'RAFT'), qty: 1000, unitId: id('unit', 'm²'), lines: [{ productId: A, consumption: 2, rate: 90 }] }])
    await expect(svc.copyOpportunity(db, sales, oid, { name: 'X', expectedConv: '2027-06' })).rejects.toThrow(/applicator \(PA\) or the distributor/)
    await expect(svc.copyOpportunity(db, sales, oid, { name: 'X', applicatorId: pba.id, expectedConv: '2027-06' })).rejects.toThrow(/Applicator \(PA\) is not valid/)
    const { id: cid } = await svc.copyOpportunity(db, sales, oid, { name: 'Copy me – Copy Applicators', applicatorId: pa.id, distributorId: pba.id, expectedConv: '2027-06' })
    const [a, b] = await Promise.all([svc.getOpportunity(db, sales, oid), svc.getOpportunity(db, sales, cid)])
    expect([b.name, b.stage, b.applicatorId, b.distributorId, b.expectedConv, b.specStatusId, b.remarks]).toEqual(['Copy me – Copy Applicators', 'open', pa.id, pba.id, '2027-06', a.specStatusId, 'Trial done'])
    expect(b.competitorIds).toEqual([sika])
    expect(b.areas.map((x) => [x.qty, x.lines[0].productId, x.lines[0].consumption, x.lines[0].rate])).toEqual([[1000, A, 2, 90]])
    expect(b.valueL).toBeCloseTo(a.valueL)
    expect(a.areas[0].id).not.toBe(b.areas[0].id) // its own rows: editing one doesn't change the other

    // deleting a split's original clears the "split from" link
    const pa2 = await svc.createCompany(db, sales, 'partner', { name: 'Copy Applicators Two', isApplicator: 'on' }, true)
    const r = await svc.splitOpportunity(db, sales, cid, { applicatorId: pa2.id, parts: [{ srcAreaId: b.areas[0].id, qty: 400 }] })
    await svc.deleteOpportunity(db, sales, cid)
    expect((await svc.getOpportunity(db, sales, r.newId)).splitFromId).toBeNull()
  })

  test('open-opportunity log: old layout, open only, one row per product line, last 3 notes, filters apply', async () => {
    await svc.updateProject(db, sales, projectId, { location: 'Worli', city: 'Mumbai', state: 'Maharashtra' })
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'Log test', expectedConv: '2027-04', remarks: 'Sampling done' })
    const meta = await svc.getMeta(db, sales)
    const A = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!.id
    const B = meta.products.find((p) => p.name === 'AquaArm 1K:-25Kgs')!.id
    await svc.saveAreas(db, sales, oid, [{ areaId: id('applicationArea', 'RAFT'), qty: 1000, unitId: id('unit', 'm²'),
      lines: [{ productId: A, consumption: 2, rate: 100 }, { productId: B, consumption: 1, rate: 50 }] }])
    for (const n of ['Note 1', 'Note 2', 'Note 3', 'Note 4']) await svc.addNote(db, sales, projectId, n, oid)
    const { header, rows } = await svc.exportOpenLog(db, sales)
    expect(header).toHaveLength(37) // the agreed layout, plus the opportunity code as the last column
    expect(header.at(-1)).toBe('OPPORTUNITY CODE')
    const col = (h: string) => header.indexOf(h as never)
    const mine = rows.filter((r) => r[col('PROJECT NAME')] === 'Lodha World Towers' && String(r[col('REMARKS / ACTIVITY SO FAR')]).startsWith('Sampling done'))
    expect(mine.map((r) => [r[col('PRODUCT NAME')], r[col('TOTAL MATERIAL VAL (LACS)')]])).toEqual([['AquaArm 2C-P:-25Kgs', 2], ['AquaArm 1K:-25Kgs', 0.5]])
    const r0 = mine[0]
    expect([r0[col('CITY')], r0[col('STATE')], r0[col('EXPECTED CONV MONTH')], r0[col('CONV YEAR')], r0[col('SALES STATUS')], r0[col('WINNING PROBABLITY')]])
      .toEqual(['Mumbai', 'Maharashtra', 'Apr', 2027, 'In-process', '10%']) // In-process 10 + 0–1 competitors 5 = 15 → Low
    const remarks = String(r0[col('REMARKS / ACTIVITY SO FAR')])
    expect(remarks).toMatch(/Note 4[\s\S]*Note 3[\s\S]*Note 2/)
    expect(remarks).not.toMatch(/Note 1|Material value/) // last 3 notes only, no automatic log lines
    expect(rows.every((r) => !['Won', 'Lost', 'Dropped'].includes(String(r[col('SALES STATUS')])))).toBe(true)
    expect(rows.map((r) => r[0])).toEqual(rows.map((_, i) => i + 1))
    // Sheet 2: won & lost, quotation value on the first row of each opportunity only
    const { id: wid } = await svc.createOpportunity(db, sales, projectId, { competitorIds: String(id('competitor', 'Sika')), name: 'Won log test', expectedConv: '2027-04' })
    await svc.saveAreas(db, sales, wid, [{ areaId: id('applicationArea', 'RAFT'), qty: 1000, unitId: id('unit', 'm²'),
      lines: [{ productId: A, consumption: 2, rate: 100 }, { productId: B, consumption: 1, rate: 50 }] }])
    const sika = m.find((x) => x.kind === 'competitor' && x.name === 'Sika')!.id
    await expect(svc.updateOpportunity(db, sales, wid, { salesStatusId: id('salesStatus', 'WON'), winReasonId: id('lostReason', 'Price factor'),
      reason2Id: id('lostReason', 'Price factor'), ourPosition: 'L1', against: String(sika), competitorPosition: 'L2',
      durationMonths: 2, execStart: '2027-05', tripartite: 'no', techService: 'no', quotationValueL: 120 })).rejects.toThrow(/same as the main reason/)
    await svc.updateOpportunity(db, sales, wid, { salesStatusId: id('salesStatus', 'WON'), winReasonId: id('lostReason', 'Price factor'),
      reason2Id: id('lostReason', 'Specification'), ourPosition: 'L1', against: String(sika), competitorPosition: 'L2',
      durationMonths: 2, execStart: '2027-05', tripartite: 'no', techService: 'no', closeRemarks: 'Good win', quotationValueL: 120 }, new Date(2026, 3, 10))
    const logs = await svc.exportLogs(db, sales)
    expect(logs.wonLost.header).toHaveLength(40) // 39 agreed columns + OPPORTUNITY CODE
    const wcol = (h: string) => logs.wonLost.header.indexOf(h)
    const wl = logs.wonLost.rows.filter((r) => r[wcol('REMARKS')] === 'Good win')
    expect(wl.map((r) => [r[wcol('WIN/LOSS MONTH')], r[wcol('WIN/LOSS YEAR')], r[wcol('TOTAL MATERIAL VALUE (LACS)')], r[wcol('QUOTATION VAL (LACS)')],
      r[wcol('WON / LOST')], r[wcol('MYK POSITION')], r[wcol('WON / LOST AGAINST')], r[wcol('COMPETITOR POSITION')],
      r[wcol('MAIN REASON FOR WIN / LOSS')], r[wcol('SECOND REASON FOR WIN / LOSS')], r[wcol('THIRD REASON FOR WIN / LOSS')]]))
      .toEqual([['Apr', 2026, 2, 120, 'WON', 'L1', 'Sika', 'L2', 'Price factor', 'Specification', 'NA'],
        ['Apr', 2026, 0.5, '', 'WON', 'L1', 'Sika', 'L2', 'Price factor', 'Specification', 'NA']])
    expect(logs.open.rows.some((r) => r[col('PROJECT NAME')] === 'Won log test')).toBe(false)
    // Filters apply (a segment with no projects → nothing)
    expect((await svc.exportOpenLog(db, sales, { segment: id('businessSegment', 'INFRA') })).rows).toEqual([])
    // Excel file builds
    const { openLogXlsx } = await import('../src/server/xlsx.ts')
    const file = await openLogXlsx(header, rows)
    expect(file.subarray(0, 2).toString()).toBe('PK')
    // Only the heading cells are coloured, not the rest of the row
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(file as never)
    const head = wb.worksheets[0].getRow(1)
    expect((head.getCell(37).fill as { fgColor?: { argb?: string } }).fgColor?.argb).toBe('FF1F5FBF')
    expect(head.getCell(38).fill).toBeUndefined()
  })

  test('win probability: status base % + weightage points, shown as 10 / 30 / 70', async () => {
    const meta = await svc.getMeta(db, admin)
    const w = meta.weights
    expect([w[`status:${id('salesStatus', 'IN-PROCESS')}`], w[`status:${id('salesStatus', 'NEGOTIATION')}`], w[`spec:${id('specStatus', 'CLASS1')}`], w['competitors:3+']])
      .toEqual([10, 60, 15, -10])
    const pa = await svc.createCompany(db, sales, 'partner', { name: 'Prob Applicators', isApplicator: 'on' }, true)
    const extra = await Promise.all(['Alpha Prob', 'Beta Prob', 'Gamma Prob'].map((n) => svc.addCompetitor(db, sales, n, true)))
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, {
      name: 'Prob test', expectedConv: '2099-01', salesStatusId: id('salesStatus', 'NEGOTIATION'), specStatusId: id('specStatus', 'CLASS1'),
      specHandled: 'yes', applicatorId: pa.id, competitorIds: extra.map((c) => c.id).join(','),
    })
    let o = await svc.getOpportunity(db, sales, oid)
    // 60 + 15 (CLASS1) + 10 (handled by specs) − 10 (3 competitors) + 5 (applicator) = 80 → High
    expect([o.probability?.score, o.probability?.level.pct]).toEqual([80, 70])
    // Admin lowers Negotiation to 20 → 40 → Medium; the change is in the history
    await expect(svc.saveWeights(db, sales, {})).rejects.toThrow(/Not allowed/)
    await expect(svc.saveWeights(db, admin, { 'bogus:1': 5 })).rejects.toThrow(/Unknown weight/)
    await svc.saveWeights(db, admin, { [`status:${id('salesStatus', 'NEGOTIATION')}`]: 20 })
    o = await svc.getOpportunity(db, sales, oid)
    expect([o.probability?.score, o.probability?.level.pct]).toEqual([40, 30])
    expect((await svc.listAudit(db, admin)).some((a) => a.label === 'Win probability weightage')).toBe(true)
    const proj = (await svc.listProjects(db, sales)).find((p) => p.id === projectId)!
    expect([10, 30, 70]).toContain(proj.winProbability)
    // Closed opportunities have no probability
    expect((await svc.getProject(db, sales, projectId)).opportunities.filter((x) => x.stage !== 'open').every((x) => x.probability === null)).toBe(true)
    await svc.saveWeights(db, admin, { [`status:${id('salesStatus', 'NEGOTIATION')}`]: 60 })
  })

  test('CSV export has one row per product line', async () => {
    const csv = await svc.exportProjectsCsv(db, sales)
    const lines = csv.split('\r\n')
    expect(lines[0]).toContain('Project ID,Project,Owner')
    expect(lines.filter((l) => l.includes('Basement waterproofing,') && l.includes('AquaArm'))).toHaveLength(2)
    expect(lines[0]).toContain('Handled by specifications')
    expect(lines.some((l) => l.includes('Oberoi Sky City'))).toBe(true)
  })
})

describe('SKUs and SPA', () => {
  test('competitors: at least one or “No competitor”; won against one of the marked ones; won month not in the future', async () => {
    const fosroc = id('competitor', 'Fosroc'); const sika = id('competitor', 'Sika')
    await expect(svc.createOpportunity(db, sales, projectId, { name: 'Comp test', expectedConv: '2027-06' })).rejects.toThrow(/at least one competitor/)
    await expect(svc.createOpportunity(db, sales, projectId, { name: 'Comp test', expectedConv: '2027-06', competitorIds: String(fosroc), noCompetitor: 'yes' })).rejects.toThrow(/not both/)
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, { name: 'Comp test', expectedConv: '2027-06', competitorIds: String(fosroc) })
    await expect(svc.updateOpportunity(db, sales, oid, { name: 'Comp test', competitorIds: '', noCompetitor: '' })).rejects.toThrow(/at least one competitor/)
    const win = { salesStatusId: id('salesStatus', 'WON'), ...VS, winReasonId: id('lostReason', 'Specification'), durationMonths: 3, execStart: '2027-01', tripartite: 'no', techService: 'no' }
    await expect(svc.updateOpportunity(db, sales, oid, { ...win, against: String(sika) })).rejects.toThrow(/competitors marked on this opportunity/)
    await expect(svc.updateOpportunity(db, sales, oid, { ...win, against: String(fosroc), outcomeMonth: '2099-01' })).rejects.toThrow(/won month can’t be later than this month/)
    await svc.updateOpportunity(db, sales, oid, { ...win, against: String(fosroc), ourPosition: 'L2', competitorPosition: 'L1' })
    const o = await svc.getOpportunity(db, sales, oid)
    expect([o.againstCompetitorId, o.ourPosition, o.competitorPosition]).toEqual([fosroc, 'L2', 'L1'])
    // "No competitor": nothing to be won against
    const { id: nid } = await svc.createOpportunity(db, sales, projectId, { name: 'Comp test 2', expectedConv: '2027-06', noCompetitor: 'yes' })
    await svc.updateOpportunity(db, sales, nid, { ...win, against: String(sika), competitorPosition: 'L2' })
    const n = await svc.getOpportunity(db, sales, nid)
    expect([n.noCompetitor, n.againstCompetitorId, n.againstUnknown, n.competitorPosition]).toEqual([true, null, false, ''])
  })

  test('SPA: lines per SKU and price (packs added up across areas), numbered revisions, Excel sheet', async () => {
    const meta = await svc.getMeta(db, sales)
    const A = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!
    const sqm = id('unit', 'm²')
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'SPA test', expectedConv: '2027-06' })
    await svc.saveAreas(db, sales, oid, [
      { areaId: id('applicationArea', 'RAFT'), qty: 1000, unitId: sqm, lines: [{ productId: A.id, consumption: 2, rate: 104 }] }, // 80 packs
      { areaId: id('applicationArea', 'TERRACE'), qty: 510, unitId: sqm, lines: [{ productId: A.id, consumption: 1, rate: 104 }] }, // 510 Kg → 21 packs
    ])
    const draft = await svc.spaDraft(db, sales, oid)
    // Payment terms from the customer (the account, 60 days); valid for 3 months from today
    expect(draft.input.paymentTermId).toBe(id('paymentTerm', '60 days'))
    expect(draft.input.validTill).toBe(svc.plusMonths(draft.input.validFrom, 3))
    expect([svc.plusMonths('2027-01-31', 1), svc.plusMonths('2026-12-29', 3)]).toEqual(['2027-02-28', '2027-03-29'])
    expect(draft.lines).toEqual([{ product: 'AquaArm 2C-P:-25Kgs', sapCode: '1P1480-25K', packSize: 25, packUnit: 'Kg', pricePerPack: 2600, packs: 101, billing: 262600, ratePerUnit: 104 }])
    const input = { ...draft.input, paymentTermId: id('paymentTerm', '60 days'), customerId: accountId, validTill: '2027-12-31',
      competitors: [{ competitorId: m.find((x) => x.kind === 'competitor')!.id, product: 'Rival coat', packSize: 25, price: 2400, qty: 100 }] }
    expect(m.find((x) => x.id === draft.input.taxTermId)?.name).toBe('Freight included, taxes extra') // the default
    await expect(svc.createSpa(db, sales, oid, { ...input, paymentTermId: null })).rejects.toThrow(/payment terms/)
    const r1 = await svc.createSpa(db, sales, oid, input)
    const r2 = await svc.createSpa(db, sales, oid, { ...input, remarks: 'Revised' })
    expect([r1.revision, r2.revision]).toEqual([1, 2])
    expect((await svc.listSpas(db, sales, oid)).map((x) => x.revision)).toEqual([2, 1])
    expect((await svc.spaDraft(db, sales, oid)).input.remarks).toBe('Revised') // the next form starts from the last revision
    await expect(svc.listSpas(db, sales2, oid)).rejects.toThrow(/not found/) // only the owner (or a manager)
    const data = (await svc.getSpa(db, manager, r1.id))!
    expect([data.total, data.header.paymentTerms, data.header.customer, data.competitors[0].billing]).toEqual([262600, '60 days', 'Lodha Developers Pvt Ltd', 240000])
    // Region and MYKA state: of whoever made it (Satilal: West1, Maharashtra, Mumbai cluster)
    expect([data.header.region, data.header.state]).toEqual([sales.region, `${sales.state} (${sales.cluster})`.trim()])
    const project = await svc.getProject(db, sales, projectId)
    expect(svc.spaFileName(data)).toMatch(new RegExp(`^SPA-1 - ${project.name} - SPA test - Lodha Developers Pvt Ltd - \\d{6}\\.xlsx$`))
    const file = await svc.spaXlsx(data)
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(file as never)
    const ws = wb.worksheets[0]
    const texts: string[] = []
    ws.eachRow((row) => row.eachCell((c) => texts.push(String(c.value ?? ''))))
    expect(texts).toEqual(expect.arrayContaining(['MYK Arment Pvt Ltd - Special Price Approval', 'AquaArm 2C-P:-25Kgs', '1P1480-25K', '60 days', '₹ 2.63']))
  })

  test('old products without a SAP code move to the matching SKU (most common pack; several matches → “check SKU”)', async () => {
    const { syncCatalogue } = await import('../src/server/seed.ts')
    const kg = id('unit', 'Kg'), family = id('productFamily', 'Waterproofing System')
    const one = await svc.saveProduct(db, admin, null, { name: 'AquaArm 2C-P', packSize: 1, unitId: kg, rate: 90, familyId: family })
    const many = await svc.saveProduct(db, admin, null, { name: 'AquaArm Saniflex', packSize: 1, unitId: kg, rate: 150, familyId: family })
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'Old products', expectedConv: '2027-06' })
    await svc.saveAreas(db, sales, oid, [{ areaId: id('applicationArea', 'RAFT'), qty: 100, unitId: id('unit', 'm²'),
      lines: [{ productId: one.id, consumption: 1, rate: null }, { productId: many.id, consumption: 1, rate: null }] }])
    await syncCatalogue(db)
    const o = await svc.getOpportunity(db, sales, oid)
    const meta = await svc.getMeta(db, admin)
    const byId = (pid: number) => meta.products.find((p) => p.id === pid)!
    expect(o.areas[0].lines.map((l) => [byId(l.productId).name, l.packSize, l.rate, l.skuCheck]))
      .toEqual([['AquaArm 2C-P:-25Kgs', 25, 99, false], ['AquaArm Saniflex:-25Kgs', 25, 170, true]])
    expect([byId(one.id).active, byId(many.id).active]).toEqual([false, false])
  })
})

describe('states, cities and the closed lists', () => {
  test('states and cities masters; adding a city with the duplicate check; user defaults; typed names matched', async () => {
    const m = await svc.listMasters(db)
    const mh = m.find((x) => x.kind === 'state' && x.name === 'Maharashtra')!
    expect(m.filter((x) => x.kind === 'state').length).toBe(36)
    expect(m.some((x) => x.kind === 'city' && x.name === 'Navi Mumbai' && x.parentId === mh.id)).toBe(true)
    await expect(svc.addCity(db, sales, mh.id, 'navi mumbaii')).rejects.toThrow(/Similar cities/)
    const c = await svc.addCity(db, sales, mh.id, 'Kharghar')
    expect([c.name, c.parentId]).toEqual(['Kharghar', mh.id])
    // A user's default state and city
    const u = await svc.updateUser(db, admin, sales.id, { state: 'Maharashtra', city: 'Navi Mumbai' })
    expect([u.state, u.city]).toEqual(['Maharashtra', 'Navi Mumbai'])
    // Typed names from before the lists are matched to them
    const { matchLocations } = await import('../src/server/seed.ts')
    const p = await svc.createProject(db, sales, { location: 'Worli', name: 'Location test', ownerId: sales.id, accountId: (await svc.listCompanyOptions(db)).find((x) => x.kind === 'account')!.id,
      costCr: 50, businessSegmentId: id('businessSegment', 'BUILDINGS'), subSegmentId: id('subSegment', 'RESIDENTIAL'), projectTypeId: id('projectType', 'PRIVATE'),
      state: 'MAHARASHTRA', city: 'navi mumbai' })
    await matchLocations(db)
    const got = await svc.getProject(db, sales, p.id)
    expect([got.state, got.city]).toEqual(['Maharashtra', 'Navi Mumbai'])
  })
  test('won list: the last edited first', async () => {
    const won = await svc.listClosedOpportunities(db, manager, "won")
    const times = won.map((r: { updatedAt: Date }) => new Date(r.updatedAt).getTime())
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })
})

describe('order in hand', () => {
  // A fixed day inside the projection window: 23 Dec 2026 (IST) → the January 2027 cycle is open
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-23T06:00:00Z')) })
  afterAll(() => { vi.useRealTimers() })

  test('projection from one number: ₹20 L over 20 months from Jan 2027; a typed next month moves the rest', async () => {
    const { projectFrom } = await import('../src/lib/oih.ts')
    // 2,000 packs at ₹1,000 = ₹20 L
    expect(projectFrom(2000, '2027-01', 20, '2027-01')).toEqual({ nextMonthPacks: 100, next3Packs: 300, cyPacks: 1200 })
    const feb = projectFrom(2000, '2027-01', 20, '2027-02')! // nothing billed: 19 months left
    expect(feb).toEqual({ nextMonthPacks: 106, next3Packs: 318, cyPacks: 1160 }) // whole packs: the spare ones go to the earliest months
    const mar = projectFrom(1700, '2027-01', 20, '2027-03')! // ₹3 L billed: 18 months left
    expect(mar).toEqual({ nextMonthPacks: 95, next3Packs: 285, cyPacks: 948 })
    // typed: 300 packs next month, the other 1,400 spread over Apr 2027–Aug 2028 (17 months)
    const typed = projectFrom(1700, '2027-01', 20, '2027-03', 300)!
    expect(typed).toEqual({ nextMonthPacks: 300, next3Packs: 466, cyPacks: 1044 }) // 1,400 / 17 = 82–83 a month
    // no execution: no auto; a typed next month counts for all three
    expect(projectFrom(100, null, null, '2027-01')).toBeNull()
    expect(projectFrom(100, null, null, '2027-01', 20)).toEqual({ nextMonthPacks: 20, next3Packs: 20, cyPacks: 20 })
    // execution over: everything in next month
    expect(projectFrom(50, '2026-01', 6, '2027-01')).toEqual({ nextMonthPacks: 50, next3Packs: 50, cyPacks: 50 })
  })

  test('billing (any number, from award / this year), balance, projections, auto-complete, status, OIH sheet', async () => {
    const meta = await svc.getMeta(db, sales)
    const A = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'OIH test', expectedConv: '2027-06' })
    await svc.saveAreas(db, sales, oid, [{ areaId: id('applicationArea', 'RAFT'), qty: 1000, unitId: id('unit', 'm²'), lines: [{ productId: A.id, consumption: 2, rate: 100 }] }]) // 80 packs, ₹2,500 per pack
    await svc.updateOpportunity(db, sales, oid, { salesStatusId: id('salesStatus', 'WON'), ...VS, winReasonId: id('lostReason', 'Specification'),
      durationMonths: 4, execStart: '2027-01', tripartite: 'no', techService: 'no' })
    const open = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'Open one', expectedConv: '2027-06' })
    await expect(svc.getOrder(db, sales, open.id)).rejects.toThrow(/not won/)
    let o = await svc.getOrder(db, sales, oid)
    expect([o.lines[0].packs, o.lines[0].pricePerPack, o.due]).toEqual([80, 2500, true])
    // Automatic: 80 packs over Jan–Apr 2027 = 20 a month → this year 80, next 3 months (Jan–Mar) 60
    expect([o.lines[0].projection, o.lines[0].auto, o.lines[0].cyPacks, o.lines[0].spillPacks]).toEqual(['auto', { nextMonthPacks: 20, cyPacks: 80, next3Packs: 60 }, 80, 0])
    expect((await svc.listOrders(db, sales)).find((x) => x.id === oid)).toMatchObject({ due: true, oihStatus: 'active', valueL: 2 })
    // Two POs: one this year, one last year
    await expect(svc.addBilling(db, sales, oid, { billedOn: '2999-01-01', reference: '', remarks: '', lines: [{ productId: A.id, packs: 5 }] })).rejects.toThrow(/future/)
    await svc.addBilling(db, sales, oid, { billedOn: '2026-12-23', reference: 'PO-1', remarks: '', lines: [{ productId: A.id, packs: 30 }] })
    await svc.addBilling(db, sales, oid, { billedOn: '2025-11-05', reference: 'PO-0', remarks: '', lines: [{ productId: A.id, packs: 10 }] })
    o = await svc.getOrder(db, sales, oid)
    expect([o.lines[0].billedPacks, o.lines[0].ytdPacks, o.lines[0].balancePacks, +o.totals.billedL.toFixed(2), +o.totals.ytdL.toFixed(2)]).toEqual([40, 30, 40, 1, 0.75])
    expect(o.billingByMonth.map((b) => b.month)).toEqual(['2026-12', '2025-11'])
    expect(o.lines[0].auto).toEqual({ nextMonthPacks: 10, cyPacks: 40, next3Packs: 30 }) // the auto value follows the balance
    // Projections menu: checks, manual entry, reset to auto, confirm
    // Only next month is typed; the rest of the balance is spread over the execution months after it
    const P = (action: 'save' | 'confirm' | 'reset', nm?: number) => [{ opportunityId: oid, productId: A.id, action, nextMonthPacks: nm }]
    await expect(svc.saveProjections(db, sales, P('save', 50))).rejects.toThrow(/more than the balance/)
    await expect(svc.saveProjections(db, sales2, P('save', 10))).rejects.toThrow(/not found/)
    await svc.saveProjections(db, sales, P('save', 25)) // 40 packs: 25 in Jan, 15 over Feb–Apr = 5 a month
    o = await svc.getOrder(db, sales, oid)
    expect([o.lines[0].projection, o.lines[0].nextMonthPacks, o.lines[0].next3Packs, o.lines[0].cyPacks, o.lines[0].spillPacks, o.due]).toEqual(['manual', 25, 35, 40, 0, false])
    await svc.saveProjections(db, sales, P('reset'))
    expect([(await svc.getOrder(db, sales, oid)).lines[0].projection, (await svc.getOrder(db, sales, oid)).due]).toEqual(['auto', true])
    await svc.saveProjections(db, sales, P('confirm'))
    const list = await svc.listProjections(db, sales)
    expect(list).toMatchObject({ cycle: '2027-01', state: 'open' })
    expect(list).toMatchObject({ mode: 'auto', canEdit: true })
    expect(list.orders.find((x) => x.id === oid)).toMatchObject({ due: false, lines: [{ projection: 'confirmed', nextMonthPacks: 10, cyPacks: 40, next3Packs: 30 }] })
    // Billing above the order completes it (and takes it off the projections); removing it makes it active again
    const big = await svc.addBilling(db, sales, oid, { billedOn: '2026-12-23', reference: 'PO-2', remarks: '', lines: [{ productId: A.id, packs: 50 }] })
    expect([big.status, big.lines[0].billedPacks, big.lines[0].balancePacks, big.lines[0].projection]).toEqual(['completed', 90, 0, 'closed'])
    expect((await svc.listProjections(db, sales)).orders.some((x) => x.id === oid)).toBe(false)
    await expect(svc.saveProjections(db, sales, P('confirm'))).rejects.toThrow(/only active or on-hold/)
    const entry = big.billing.find((b) => b.reference === 'PO-2')!
    await expect(svc.deleteBilling(db, sales2, entry.id)).rejects.toThrow(/not found/)
    await svc.deleteBilling(db, sales, entry.id)
    expect((await svc.getOrder(db, sales, oid)).status).toBe('active')
    // Status
    await expect(svc.setOrderStatus(db, sales, oid, 'short_closed', '')).rejects.toThrow(/reason/)
    expect((await svc.setOrderStatus(db, sales, oid, 'on_hold', 'Site stopped')).status).toBe('on_hold')
    // OIH sheet: the reporting columns only; the confirmed projection
    let logs = await svc.exportLogs(db, sales)
    const h = logs.oih.header
    expect(h.includes('ORDER STATUS') || h.includes('BILLED FROM AWARD QTY')).toBe(false)
    const find = () => logs.oih.rows.find((r) => r[h.indexOf('PRODUCT NAME')] === 'AquaArm 2C-P:-25Kgs' && String(r[h.indexOf('REMARKS (IF ANY)')]).includes('On hold'))!
    const c = (k: string) => find()[h.indexOf(k)]
    expect([c('MATERIAL QTY'), c('MAT UNIT'), c('MAT PRICE PER UNIT (INR)'), c('YTD MAT BILLED QTY'), c('BAL MAT QTY'),
      c('CURRENT YEAR PROJ MAT QTY'), c('NEXT 3 MONTHS PROJ QTY'), c('SPILL OVER MAT QTY'), c('SPILL OVER MAT VAL (LACS)'), c('REMARKS (IF ANY)')])
      .toEqual([2000, 'Kg', 100, 750, 1000, 1000, 750, 0, 0, 'On hold: Site stopped'])
    // Not confirmed: the live automatic values, marked in the remarks
    await svc.saveProjections(db, sales, P('reset'))
    logs = await svc.exportLogs(db, sales)
    expect([c('CURRENT YEAR PROJ MAT QTY'), c('REMARKS (IF ANY)')]).toEqual([1000, 'On hold: Site stopped\nNot confirmed'])
  })

  test('execution change (with a reason), window close, freezing of the auto values, admin override', async () => {
    const meta = await svc.getMeta(db, sales)
    const A = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!
    const { id: oid } = await svc.createOpportunity(db, sales, projectId, { noCompetitor: 'yes', name: 'Freeze test', expectedConv: '2027-06' })
    await svc.saveAreas(db, sales, oid, [{ areaId: id('applicationArea', 'RAFT'), qty: 1000, unitId: id('unit', 'm²'), lines: [{ productId: A.id, consumption: 2, rate: 100 }] }]) // 80 packs
    await svc.updateOpportunity(db, sales, oid, { salesStatusId: id('salesStatus', 'WON'), ...VS, winReasonId: id('lostReason', 'Specification'),
      durationMonths: 4, execStart: '2027-01', tripartite: 'no', techService: 'no' })
    // Execution: owner or manager, with a reason; the live auto value follows
    await expect(svc.updateExecution(db, sales, oid, { execStart: '2027-01', durationMonths: 8, reason: '' })).rejects.toThrow(/reason/)
    await expect(svc.updateExecution(db, sales2, oid, { execStart: '2027-01', durationMonths: 8, reason: 'x' })).rejects.toThrow(/not found/)
    await svc.updateExecution(db, sales, oid, { execStart: '2027-01', durationMonths: 8, reason: 'Client re-phased the work' })
    expect((await svc.getOrder(db, sales, oid)).lines[0].auto).toEqual({ nextMonthPacks: 10, cyPacks: 80, next3Packs: 30 })
    // 26 Dec: closed for salespeople, open for managers; nobody's numbers are frozen as on the 25th.
    // (Earlier tests run on the real date and may already have claimed this cycle's freeze: start afresh.)
    await db.execute(sql`delete from settings where key = 'projection_frozen'`)
    vi.setSystemTime(new Date('2026-12-26T06:00:00Z'))
    await expect(svc.saveProjections(db, sales, [{ opportunityId: oid, productId: A.id, action: 'confirm' }])).rejects.toThrow(/only a manager/)
    let o = await svc.getOrder(db, sales, oid)
    expect([o.lines[0].projection, o.lines[0].cyPacks, o.due]).toEqual(['frozen', 80, true])
    // A later execution change doesn't move the frozen numbers
    await svc.updateExecution(db, manager, oid, { execStart: '2027-01', durationMonths: 2, reason: 'Faster' })
    o = await svc.getOrder(db, sales, oid)
    expect([o.lines[0].projection, o.lines[0].nextMonthPacks, o.lines[0].auto?.nextMonthPacks]).toEqual(['frozen', 10, 40])
    await svc.saveProjections(db, manager, [{ opportunityId: oid, productId: A.id, action: 'save', nextMonthPacks: 20 }])
    o = await svc.getOrder(db, sales, oid)
    expect([o.lines[0].projection, o.lines[0].nextMonthPacks, o.due]).toEqual(['manual', 20, false])
    // 27 Dec: frozen for everyone, unless the admin opens it
    vi.setSystemTime(new Date('2026-12-27T06:00:00Z'))
    await expect(svc.saveProjections(db, manager, [{ opportunityId: oid, productId: A.id, action: 'reset' }])).rejects.toThrow(/window is closed/)
    await expect(svc.setProjectionWindow(db, manager, 'open')).rejects.toThrow(/Only an admin/)
    await svc.setProjectionWindow(db, admin, 'open')
    expect((await svc.listProjections(db, sales)).canEdit).toBe(true)
    await svc.saveProjections(db, sales, [{ opportunityId: oid, productId: A.id, action: 'reset' }]) // back to the frozen auto values
    expect((await svc.getOrder(db, sales, oid)).lines[0].projection).toBe('frozen')
    await svc.setProjectionWindow(db, admin, 'closed')
    vi.setSystemTime(new Date('2026-12-23T06:00:00Z'))
    await expect(svc.saveProjections(db, sales, [{ opportunityId: oid, productId: A.id, action: 'confirm' }])).rejects.toThrow(/window is closed/)
    await svc.setProjectionWindow(db, admin, 'auto')
  })
})

describe('dashboard', () => {
  test('one row per territory (Vacant when nobody has it); funnel, order book and loss analysis add up; a salesperson sees only their row', async () => {
    const { buildDashboard } = await import('../src/server/dashboard.ts')
    // the sales structure: seven levels and the starting tree; placing a person sets their territory, cluster and region
    const org = await svc.listOrg(db)
    expect(org.levels.map((l) => l.name)).toEqual(['Country', 'Zone', 'Region', 'Sub-region', 'Cluster', 'Sub-cluster', 'Territory'])
    const unit = (n: string) => org.units.find((u) => u.name === n)!
    expect(unit('West 1').parentId).toBe(unit('West').id)
    expect(unit('Mumbai 2').parentId).toBe(unit('Mumbai').id)
    expect(unit('CS_Navi Mumbai').parentId).toBe(unit('Mumbai 1').id)
    await expect(svc.updateUser(db, admin, sales.id, { unitId: 999999 })).rejects.toThrow(/Sales structure/)
    const u = await svc.updateUser(db, admin, sales.id, { unitId: unit('CS_Navi Mumbai').id })
    expect([u.territory, u.cluster, u.region]).toEqual(['CS_Navi Mumbai', 'Mumbai', 'West 1'])
    // admins shape it: move a territory to Mumbai 2, rename the cluster — people follow
    await expect(svc.saveOrgUnit(db, sales, null, { name: 'X', levelId: org.levels[6].id, parentId: unit('Mumbai 1').id })).rejects.toThrow(/Not allowed/)
    await expect(svc.saveOrgUnit(db, admin, unit('Mumbai').id, { name: 'Mumbai', levelId: unit('Mumbai').levelId, parentId: unit('CS_Navi Mumbai').id })).rejects.toThrow(/higher level|under itself/)
    await svc.saveOrgUnit(db, admin, unit('CS_Navi Mumbai').id, { name: 'CS_Navi Mumbai', levelId: unit('CS_Navi Mumbai').levelId, parentId: unit('Mumbai 2').id })
    await svc.saveOrgUnit(db, admin, unit('Mumbai').id, { name: 'Greater Mumbai', levelId: unit('Mumbai').levelId, parentId: unit('West 1').id })
    expect((await svc.listUsers(db, admin)).find((x) => x.id === sales.id)?.cluster).toBe('Greater Mumbai')
    await svc.saveOrgUnit(db, admin, unit('Mumbai').id, { name: 'Mumbai', levelId: unit('Mumbai').levelId, parentId: unit('West 1').id })
    // a level can't move past one its entries sit under; an empty new level can be added and removed
    await expect(svc.moveOrgLevel(db, admin, org.levels[6].id, -1)).rejects.toThrow(/can’t move past/)
    await svc.saveOrgLevel(db, admin, null, { name: 'Area', position: 6 })
    const withArea = await svc.listOrg(db)
    expect(withArea.levels.map((l) => l.name)).toEqual(['Country', 'Zone', 'Region', 'Sub-region', 'Cluster', 'Sub-cluster', 'Area', 'Territory'])
    await svc.deleteOrgLevel(db, admin, withArea.levels[6].id)
    await expect(svc.setOrgUnitActive(db, admin, unit('CS_Navi Mumbai').id, false)).rejects.toThrow(/placed/)
    const meta = await svc.getMeta(db, sales)
    const A = meta.products.find((p) => p.name === 'AquaArm 2C-P:-25Kgs')!.id
    const lossGroups = meta.masters.filter((x) => x.kind === 'lossGroup').map((x) => x.name)
    expect(lossGroups).toEqual(['On price', 'On specs', 'Others'])
    const price = meta.masters.find((x) => x.kind === 'lostReason' && x.name === 'Price factor')!
    expect(meta.masters.find((x) => x.id === price.parentId)?.name).toBe('On price')
    // a lost opportunity on price, this year
    const { id: pid } = await svc.createProject(db, sales, { name: 'Dashboard Tower', location: 'Vashi', accountId: (await svc.listProjects(db, sales))[0].accountId,
      costCr: 500, businessSegmentId: id('businessSegment', 'BUILDINGS'), subSegmentId: id('subSegment', 'RESIDENTIAL'), projectTypeId: id('projectType', 'PRIVATE') })
    const { id: lost } = await svc.createOpportunity(db, sales, pid, { noCompetitor: 'yes', name: 'Lost one', expectedConv: '2027-05' })
    await svc.saveAreas(db, sales, lost, [{ areaId: id('applicationArea', 'RAFT'), qty: 1000, unitId: id('unit', 'm²'), lines: [{ productId: A, consumption: 2, rate: 100 }] }]) // ₹2 L
    const month = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7)
    await svc.updateOpportunity(db, sales, lost, { salesStatusId: id('salesStatus', 'LOST'), outcomeMonth: month, lostReasonId: price.id, ...VS })

    // an opportunity without products is left out of every export
    await svc.createOpportunity(db, sales, pid, { noCompetitor: 'yes', name: 'No products yet', expectedConv: '2027-05' })
    const logs = await svc.exportLogs(db, manager)
    expect(logs.open.rows.filter((r) => r.includes('Dashboard Tower'))).toHaveLength(0) // its only open opportunity has no products
    expect(logs.wonLost.rows.filter((r) => r.includes('Dashboard Tower'))).toHaveLength(1) // the lost one, one product line
    expect((await svc.exportProjectsCsv(db, manager)).includes('No products yet')).toBe(false)
    const [funnel, book, loss] = await buildDashboard(db, manager)
    expect(funnel.groups.slice(0, 1).concat(funnel.groups.slice(-3))).toEqual(['TOTAL FUNNEL', '3 MTHS CONV', 'THIS MTH CONV', 'SPECIFIED FUNNEL'])
    expect(book.groups.slice(-3)).toEqual(['CY PROJ', '3 MTH PROJ', 'SPILL OVER'])
    expect(loss.groups.slice(-3)).toEqual(['ON PRICE', 'ON SPECS', 'OTHERS'])
    const navi = (t: typeof funnel) => t.rows.find((r) => r.territory === 'CS_Navi Mumbai')!
    expect(navi(funnel).people).toBe('Satilal')
    expect(funnel.rows.find((r) => r.territory === 'CS_West Mumbai')?.people).toBe('Vacant')
    // subtotals at the chosen levels (Cluster and Region by default); the grand total counts territory rows once
    expect(funnel.rows.filter((r) => r.subtotal).map((r) => r.people)).toEqual(['Mumbai total', 'West total'])
    expect(funnel.rows.find((r) => r.people === 'Mumbai total')!.cells[0].n).toBe(funnel.rows.filter((r) => r.cluster === 'Mumbai' && !r.subtotal).reduce((s, r) => s + r.cells[0].n, 0))
    // the lost one counts under YTD loss, Buildings and On price
    const col = (t: typeof funnel, g: string) => t.groups.indexOf(g)
    expect(navi(loss).cells[col(loss, 'YTD LOSS')].n).toBeGreaterThanOrEqual(1)
    expect(navi(loss).cells[col(loss, 'ON PRICE')].v).toBeGreaterThanOrEqual(2)
    expect(navi(loss).cells[col(loss, 'BUILDINGS')].v).toBeGreaterThanOrEqual(2)
    // totals are the sum of the rows
    for (const t of [funnel, book, loss]) t.groups.forEach((_, c) => expect(t.total[c].v).toBeCloseTo(t.rows.filter((r) => !r.subtotal).reduce((s, r) => s + r.cells[c].v, 0)))
    // an opportunity counts once per product segment, so product segments, business segments and the total all add up
    const sumOf = (t: typeof funnel, gs: string[], k: 'n' | 'v') => gs.map((g) => col(t, g)).filter((c) => c >= 0).reduce((s, c) => s + t.total[c][k], 0)
    for (const t of [funnel, book, loss]) {
      expect(sumOf(t, ['WATERPROOFING', 'FLOORING', 'REPAIRS'], 'n')).toBe(t.total[0].n) // opportunities without products aren't counted
      expect(sumOf(t, ['BUILDINGS', 'INDUSTRY', 'INFRA'], 'n')).toBeLessThanOrEqual(t.total[0].n) // projects with another segment
      expect(sumOf(t, ['WATERPROOFING', 'FLOORING', 'REPAIRS'], 'v')).toBeCloseTo(t.total[0].v)
    }
    // a salesperson sees only their own row
    const [own] = await buildDashboard(db, sales)
    expect(own.rows.map((r) => r.territory)).toEqual(['CS_Navi Mumbai'])
  })
})
