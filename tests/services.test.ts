import { beforeAll, describe, expect, test } from 'vitest'
import { testDb } from './testdb.ts'
import type { DB } from '../src/server/db.ts'
import type { PublicUser } from '../src/server/schema.ts'
import * as svc from '../src/server/services.ts'

const today = new Date(2026, 11, 13) // Dec 2026; FY (April start) begins 2026-04

let db: DB
let admin: PublicUser
let sales: PublicUser
let sales2: PublicUser
let dealId: number

beforeAll(async () => { db = await testDb() })

describe('sales funnel services', () => {
  test('first-run setup creates the admin once and seeds the catalogue', async () => {
    const r = await svc.setup(db, { name: 'Admin', email: 'Admin@Example.com', password: 'secret123', cluster: 'MUMBAI' })
    admin = r.user
    expect(admin.role).toBe('admin')
    expect(admin.email).toBe('admin@example.com')
    await expect(svc.setup(db, { name: 'X', email: 'x@example.com', password: 'secret123' })).rejects.toThrow(/already done/)
    const meta = await svc.getMeta(db, admin)
    expect(meta.products.length).toBe(288)
    expect(await svc.userForToken(db, r.token)).toMatchObject({ id: admin.id })
  })

  test('admin adds salespeople who can sign in; others cannot add users', async () => {
    sales = await svc.createUser(db, admin, { name: 'Satilal', email: 'sati@example.com', password: 'password1', cluster: 'MUMBAI', territory: 'CS_Navi Mumbai' })
    sales2 = await svc.createUser(db, admin, { name: 'Vinayak', email: 'vin@example.com', password: 'password2', cluster: 'MUMBAI', territory: 'CS_Central Mumbai' })
    await expect(svc.login(db, 'sati@example.com', 'wrong')).rejects.toThrow(/Wrong email/)
    const ok = await svc.login(db, 'SATI@example.com', 'password1')
    expect(ok.user.id).toBe(sales.id)
    await expect(svc.createUser(db, sales, { name: 'X', email: 'y@example.com', password: 'password1' })).rejects.toThrow(/Not allowed/)
    await expect(svc.createUser(db, admin, { name: 'Dup', email: 'VIN@example.com', password: 'password1' })).rejects.toThrow(/already in use/)
  })

  test('deal validation and creation', async () => {
    await expect(svc.createDeal(db, sales, { clientName: 'STT' })).rejects.toThrow(/required/)
    await expect(svc.createDeal(db, sales, { projectName: 'X', businessSegment: 'BUILDINGS', subSegment: 'METRO' })).rejects.toThrow(/Sub-segment/)
    await expect(svc.createDeal(db, sales, { projectName: 'X', probability: 3 })).rejects.toThrow(/probability/)
    const d = await svc.createDeal(db, sales, {
      projectName: 'STT DC 2', clientName: 'STT', businessSegment: 'BUILDINGS', subSegment: 'DATA CENTRE',
      productSegment: 'FLOORING', materialValueL: 150, expectedConv: '2026-12', probability: 0.7,
      specStatus: 'CLASS1', projectCategory: 'MEGA', projectCostCr: 650, ownerId: sales2.id,
    }, today)
    expect(d.ownerId).toBe(sales.id) // salespeople cannot assign deals to someone else
    expect(d.salesStatus).toBe('IN-PROCESS')
    dealId = d.id
    await svc.createDeal(db, sales, { projectName: 'Sify ESR', businessSegment: 'BUILDINGS', productSegment: 'WATERPROOFING', materialValueL: 22.5, expectedConv: '2027-02' }, today)
    await svc.createDeal(db, sales2, { projectName: 'Lodha Worli', businessSegment: 'BUILDINGS', productSegment: 'WATERPROOFING', materialValueL: 40, expectedConv: '2026-10' }, today)
  })

  test('salespeople only see their own deals; managers see all', async () => {
    expect(await svc.listDeals(db, sales)).toHaveLength(2)
    expect(await svc.listDeals(db, sales2)).toHaveLength(1)
    await expect(svc.getDeal(db, sales2, dealId)).rejects.toThrow(/not found/)
    await expect(svc.updateDeal(db, sales2, dealId, { materialValueL: 1 })).rejects.toThrow(/not found/)
    expect(await svc.listDeals(db, admin)).toHaveLength(3)
    expect(await svc.listDeals(db, admin, { q: 'sify' })).toHaveLength(1)
    expect(await svc.listDeals(db, admin, { q: '100%' })).toHaveLength(0)
    expect(await svc.listDeals(db, admin, { owner: sales2.id })).toHaveLength(1)
  })

  test('dashboard funnel numbers', async () => {
    const d = await svc.getDashboard(db, admin, {}, today)
    const row = d.funnel.rows.find((r) => r.person.id === sales.id)!
    expect(row.cells.TOTAL).toEqual({ nos: 2, value: 172.5 })
    expect(row.cells.FLOORING).toEqual({ nos: 1, value: 150 })
    expect(row.cells['THIS MTH CONV']).toEqual({ nos: 1, value: 150 })
    expect(row.cells['3 MTHS CONV']).toEqual({ nos: 2, value: 172.5 })
    expect(row.cells.SPECIFIED).toEqual({ nos: 1, value: 150 })
    expect(d.funnel.total.TOTAL).toEqual({ nos: 3, value: 212.5 })
    expect(d.overdue).toEqual({ nos: 1, value: 40 })
    expect(d.topProjects[0].projectName).toBe('STT DC 2')
    const own = await svc.getDashboard(db, sales, {}, today)
    expect(own.funnel.rows).toHaveLength(1)
    expect(own.funnel.total.TOTAL.nos).toBe(2)
  })

  test('must-win list is capped per cluster and only for open deals', async () => {
    for (let i = 0; i < 10; i++) await svc.createDeal(db, sales2, { projectName: `MW ${i}`, mustWin: true }, today)
    await expect(svc.updateDeal(db, sales, dealId, { mustWin: true })).rejects.toThrow(/must-win list already has 10/)
    const [first] = await svc.listDeals(db, sales2, { q: 'MW 0' })
    const lost = await svc.updateDeal(db, sales2, first.id, { salesStatus: 'LOST', reason1: 'PRICE FACTOR' }, today)
    expect(lost.mustWin).toBe(false)
    expect((await svc.updateDeal(db, sales, dealId, { mustWin: true, supportRequired: 'Pricing' })).mustWin).toBe(true)
  })

  test('losing a deal needs a reason and feeds loss analysis', async () => {
    const [sify] = await svc.listDeals(db, sales, { q: 'Sify' })
    await expect(svc.updateDeal(db, sales, sify.id, { salesStatus: 'LOST' })).rejects.toThrow(/main reason/)
    const r = await svc.updateDeal(db, sales, sify.id, { salesStatus: 'LOST', reason1: 'SPECIFICATION', wonLostAgainst: 'Sika' }, today)
    expect(r.outcomeMonth).toBe('2026-12')
    const d = await svc.getDashboard(db, admin, {}, today)
    const row = d.loss.rows.find((x) => x.person.id === sales.id)!
    expect(row.cells['YTD LOSS']).toEqual({ nos: 1, value: 22.5 })
    expect(row.cells['ON SPECS']).toEqual({ nos: 1, value: 22.5 })
    const wl = await svc.getWinLoss(db, admin, {}, today)
    expect(wl.lost.nos).toBe(2)
    expect(wl.lostAgainst[0].name).toBe('Sika')
    const detail = await svc.getDeal(db, sales, sify.id)
    expect(detail.activity.some((a) => a.note.includes('IN-PROCESS → LOST'))).toBe(true)
  })

  test('orders in hand: only on won deals, values computed', async () => {
    await expect(svc.createOrder(db, sales, { dealId, materialQty: 10 })).rejects.toThrow(/won deals/)
    const won = await svc.updateDeal(db, sales, dealId, { salesStatus: 'WON', reason1: 'SUPERIOR PRODUCT' }, today)
    expect(won.mustWin).toBe(false)
    await expect(svc.createOrder(db, sales, { dealId, materialQty: 10, billedQty: 20 })).rejects.toThrow(/Billed quantity/)
    const o = await svc.createOrder(db, sales, {
      dealId, materialQty: 6500, materialUnit: 'KGS', pricePerUnit: 2380, billedQty: 1800, cyProjQty: 4000, next3ProjQty: 2500,
    })
    expect(o).toMatchObject({ totalValueL: 154.7, billedValueL: 42.84, balValueL: 111.86, cyProjValueL: 95.2, spillQty: 700, spillValueL: 16.66 })
    const d = await svc.getDashboard(db, admin, {}, today)
    const row = d.oih.rows.find((x) => x.person.id === sales.id)!
    expect(row.cells['BAL ORDER BOOK']).toEqual({ nos: 1, value: 111.86 })
    expect(await svc.listOrders(db, sales2)).toHaveLength(0)
  })

  test('accounts and channel partners are shared but only owners or managers edit', async () => {
    const a = await svc.saveDirectory(db, sales, 'accounts', null, { name: 'Arwade Infra', accountType: 'EPC', coverage: 'NATIONAL' })
    expect(await svc.listDirectory(db, 'accounts')).toHaveLength(1)
    await expect(svc.saveDirectory(db, sales2, 'accounts', a.id, { remarks: 'x' })).rejects.toThrow(/owner or a manager/)
    expect((await svc.saveDirectory(db, admin, 'accounts', a.id, { remarks: 'ok' })).remarks).toBe('ok')
    await svc.updateDeal(db, sales, dealId, { accountId: a.id })
    expect(await svc.listAccountDeals(db, sales, a.id)).toHaveLength(1)
    expect(await svc.listAccountDeals(db, sales2, a.id)).toHaveLength(0)
    const c = await svc.saveDirectory(db, sales, 'channelPartners', null, { name: 'Aqua Floor Solutions', partnerType: 'PBA', cyPlanL: 40, ytdSalesL: 23.87 })
    expect(c.cyPlanL).toBe(40)
    await expect(svc.saveDirectory(db, sales, 'accounts', null, { name: 'Bad', accountType: 'NOPE' })).rejects.toThrow(/invalid value/)
  })

  test('CSV export escapes formulas and respects visibility', async () => {
    await svc.createDeal(db, sales2, { projectName: '=HYPERLINK("x")' })
    const csv = await svc.exportCsv(db, sales2, 'deals')
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
    expect(csv).not.toContain('STT DC 2')
    expect(csv.split('\r\n')[0]).toContain('project_name')
    expect(await svc.exportCsv(db, admin, 'orders')).toContain('154.7')
  })

  test('admin cannot lock themselves out; deactivated users lose access', async () => {
    await expect(svc.updateUser(db, admin, admin.id, { role: 'sales' })).rejects.toThrow(/own admin/)
    const { token } = await svc.login(db, 'vin@example.com', 'password2')
    await svc.updateUser(db, admin, sales2.id, { active: false })
    expect(await svc.userForToken(db, token)).toBeNull()
    await expect(svc.login(db, 'vin@example.com', 'password2')).rejects.toThrow()
  })

  test('changing password signs out other sessions', async () => {
    const a = await svc.login(db, 'sati@example.com', 'password1')
    const b = await svc.login(db, 'sati@example.com', 'password1')
    await expect(svc.changePassword(db, sales, 'nope', 'newpassword')).rejects.toThrow(/Current password/)
    await svc.changePassword(db, sales, 'password1', 'newpassword', a.token)
    expect(await svc.userForToken(db, a.token)).not.toBeNull()
    expect(await svc.userForToken(db, b.token)).toBeNull()
  })
})
