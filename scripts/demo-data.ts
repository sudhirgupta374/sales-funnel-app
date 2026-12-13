// Loads (or removes) sample data for trying the app out.
//   npm run demo:load     add demo team, accounts, partners, deals, orders
//   npm run demo:remove   delete everything owned by the demo team
// Demo users all have emails ending in @demo.test and the password "demo1234".
// Your own accounts and records are never touched.
import { Pool } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-serverless'
import { inArray, like } from 'drizzle-orm'
import * as schema from '../src/server/schema.ts'
import { accounts as accountsT, channelPartners, dealActivity, deals as dealsT, orders, sessions, users } from '../src/server/schema.ts'
import { hashPassword } from '../src/server/auth.ts'
import { clean } from '../src/server/fields.ts'
import { addMonths, monthKey } from '../src/lib/metrics.ts'
import type { DB } from '../src/server/db.ts'

const DOMAIN = '@demo.test'
const PASSWORD = 'demo1234'
const url = process.env.DATABASE_URL
if (!url) { console.error('DATABASE_URL is not set (.env.local).'); process.exit(1) }
const pool = new Pool({ connectionString: url })
const db = drizzle({ client: pool, schema }) as unknown as DB

const demoIds = async () => (await db.select({ id: users.id }).from(users).where(like(users.email, `%${DOMAIN}`))).map((u) => u.id)

async function remove() {
  const ids = await demoIds()
  if (!ids.length) return console.log('No demo data found.')
  await db.transaction(async (tx) => {
    await tx.delete(dealsT).where(inArray(dealsT.ownerId, ids)) // orders + activity cascade
    await tx.update(dealActivity).set({ userId: null }).where(inArray(dealActivity.userId, ids))
    await tx.delete(accountsT).where(inArray(accountsT.ownerId, ids))
    await tx.delete(channelPartners).where(inArray(channelPartners.ownerId, ids))
    await tx.delete(sessions).where(inArray(sessions.userId, ids))
    await tx.delete(users).where(inArray(users.id, ids))
  })
  console.log(`Removed the demo team (${ids.length} users) and all their records.`)
}

async function load() {
  if ((await demoIds()).length) return console.log('Demo data is already loaded. Run "npm run demo:remove" first to reload it.')
  const now = monthKey(new Date())
  const m = (n: number) => addMonths(now, n)
  const hash = await hashPassword(PASSWORD)

  await db.transaction(async (t) => {
    const tx = t as unknown as DB
    // ---------- team ----------
    const team: Record<string, number> = {}
    const addUser = async (key: string, name: string, role: 'sales' | 'manager', territory: string) => {
      const [u] = await tx.insert(users).values({ name, email: `${key}${DOMAIN}`, passwordHash: hash, role, region: 'WEST1', cluster: 'MUMBAI', territory }).returning({ id: users.id })
      team[key] = u.id
    }
    await addUser('manager', 'Priya Nair (demo)', 'manager', '')
    await addUser('satilal', 'Satilal Chavan (demo)', 'sales', 'CS_Navi Mumbai')
    await addUser('vinayak', 'Vinayak Patil (demo)', 'sales', 'CS_Central Mumbai')
    await addUser('aman', 'Aman Patel (demo)', 'sales', 'CS_North Mumbai')
    await addUser('akshay', 'Akshay Chandorkar (demo)', 'sales', 'CS_Repair Mumbai')

    const insert = async (kind: 'accounts' | 'channelPartners' | 'deals', owner: string, data: Record<string, unknown>) => {
      const table = kind === 'accounts' ? accountsT : kind === 'channelPartners' ? channelPartners : dealsT
      const [r] = await tx.insert(table).values({ ...clean(kind, data), ownerId: team[owner] } as any).returning({ id: table.id })
      return r.id
    }

    // ---------- accounts ----------
    const acc: Record<string, number> = {}
    const accounts: [string, Record<string, unknown>][] = [
      ['vinayak', { name: 'Lodha Group (Macrotech Developers)', accountType: 'DEVELOPER', coverage: 'NATIONAL', focusedSector: 'BUILDINGS', city: 'Mumbai', state: 'Maharashtra', hoLocation: 'Mumbai', annualTurnoverCr: 13000, purchaseName: 'Rahul Mehta', purchasePhone: '9800000001', purchaseEmail: 'rahul.mehta@example.com', designName: 'Neha Shah', designPhone: '9800000002' }],
      ['aman', { name: 'Kalpataru Limited', accountType: 'DEVELOPER', coverage: 'REGIONAL', focusedSector: 'BUILDINGS', city: 'Mumbai', state: 'Maharashtra', hoLocation: 'Mumbai', annualTurnoverCr: 4000, contractsName: 'Sanjay Kulkarni', contractsPhone: '9800000003' }],
      ['satilal', { name: 'L&T Constructions', accountType: 'EPC', coverage: 'NATIONAL', focusedSector: 'MIXED', city: 'Mumbai', state: 'Maharashtra', hoLocation: 'Chennai', roLocation: 'Mumbai', annualTurnoverCr: 100000, purchaseName: 'K. Raman', purchasePhone: '9800000004' }],
      ['satilal', { name: 'Arwade Infra', accountType: 'EPC', coverage: 'NATIONAL', focusedSector: 'MIXED', city: 'Pune', state: 'Maharashtra', hoLocation: 'Pune', annualTurnoverCr: 1000, purchaseName: 'Amit Khot', purchasePhone: '9800000005' }],
      ['vinayak', { name: 'K Raheja Corp', accountType: 'DEVELOPER', coverage: 'NATIONAL', focusedSector: 'BUILDINGS', city: 'Mumbai', state: 'Maharashtra', annualTurnoverCr: 3500 }],
      ['akshay', { name: 'MCGM', accountType: 'GOVT BODY', coverage: 'LOCAL', focusedSector: 'MIXED', city: 'Mumbai', state: 'Maharashtra', contractsName: 'Executive Engineer (Bldg)', contractsPhone: '9800000006', remarks: 'Tenders published on the MCGM e-tender portal.' }],
    ];
    for (const [owner, a] of accounts) acc[String(a.name).split(' ')[0]] = await insert('accounts', owner, a)

    // ---------- channel partners ----------
    const partners: [string, Record<string, unknown>][] = [
      ['satilal', { name: 'Aqua Floor Solutions', partnerType: 'PBA', majorSegment: 'FLOORING', city: 'Mumbai', hoLocation: 'Mumbai', annualTurnoverL: 600, annualPotentialL: 120, lySalesL: 31, cyPlanL: 40, ytdSalesL: 23.9, contact1_name: 'Yogesh', contact1_phone: '9800000011' }],
      ['satilal', { name: 'Badri Coatings', partnerType: 'PA', majorSegment: 'WATERPROOFING', city: 'Pune', hoLocation: 'Pune', annualPotentialL: 60, lySalesL: 14, cyPlanL: 20, ytdSalesL: 6, contact1_name: 'Madhusudan', contact1_phone: '9800000012' }],
      ['aman', { name: 'Headway Waterproofing', partnerType: 'PA', majorSegment: 'WATERPROOFING', city: 'Thane', annualPotentialL: 80, lySalesL: 22, cyPlanL: 30, ytdSalesL: 27.5, contact1_name: 'Harish', contact1_phone: '9800000013' }],
      ['vinayak', { name: 'Safe Enterprises', partnerType: 'PBA', majorSegment: 'WATERPROOFING', city: 'Mumbai', annualPotentialL: 150, lySalesL: 48, cyPlanL: 60, ytdSalesL: 41, contact1_name: 'Imran', contact1_phone: '9800000014' }],
      ['akshay', { name: 'Erocare Engineers', partnerType: 'PA', majorSegment: 'REPAIRS', city: 'Navi Mumbai', annualPotentialL: 50, lySalesL: 9, cyPlanL: 15, ytdSalesL: 4.2, contact1_name: 'Prakash', contact1_phone: '9800000015' }],
    ];
    for (const [owner, p] of partners) await insert('channelPartners', owner, p)

    // ---------- deals ----------
    const B = 'BUILDINGS', I = 'INDUSTRY', N = 'INFRA', WP = 'WATERPROOFING', FL = 'FLOORING', RP = 'REPAIRS';
    const deals: [string, Record<string, unknown>][] = [
      // Open funnel — Satilal (Navi Mumbai: data centres & industry)
      ['satilal', { projectName: 'STT DC 2, Navi Mumbai', clientName: 'STT', city: 'Navi Mumbai', businessSegment: B, subSegment: 'DATA CENTRE', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 650, projectStatus: 'CONSTRUCTION', specStatus: 'GENERIC', competitors: 'Cipy, Sika', consultant: 'Jacobs', pmc: 'JLL', epcContractor: 'Bluestar', productSegment: FL, productName: 'FLOARM TOP SL1-ST-1610 WHITE:-32KGS', areaOfApplication: 'IND FLOORING', qty: 15000, unit: 'SQM', materialValueL: 154.7, expectedConv: m(0), probability: 0.7, salesStatus: 'NEGOTIATION', applicator: 'Aqua Floor Solutions', contactPerson: 'Site PM', contactNumber: '9800000101', mustWin: true, supportRequired: 'Pricing approval for 8% discount', remarks: 'Final negotiation with PMC; sample panel approved.' }],
      ['satilal', { projectName: 'Sify ESR DC', clientName: 'Sify', city: 'Navi Mumbai', businessSegment: B, subSegment: 'DATA CENTRE', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 550, projectStatus: 'CONSTRUCTION', specStatus: 'GENERIC', competitors: 'Sika', consultant: 'P G Patki', productSegment: WP, productName: 'AQUAARM SPU SPL:-25KGS', areaOfApplication: 'TERRACE', qty: 3500, unit: 'SQM', materialValueL: 22.5, expectedConv: m(1), probability: 0.5, salesStatus: 'QUOTED', account: 'Arwade', applicator: 'Badri Coatings' }],
      ['satilal', { projectName: 'Airport Operations Building', clientName: 'NMIAL', city: 'Navi Mumbai', businessSegment: N, subSegment: 'AIRPORTS', projectType: 'PRIVATE', projectCategory: 'ULTRA MEGA', projectCostCr: 16000, projectStatus: 'CONSTRUCTION', specStatus: 'CLASS2', competitors: 'Fosroc, Sika', productSegment: RP, productName: 'ARMGROUT M-65(E):-30KGS', areaOfApplication: 'OTHERS', materialValueL: 45, expectedConv: m(-1), probability: 0.4, salesStatus: 'QUOTED', account: 'L&T', remarks: 'Was expected last month — follow up with L&T purchase.' }],
      ['satilal', { projectName: 'Veritas DC 2', clientName: 'Veritas', city: 'Navi Mumbai', businessSegment: B, subSegment: 'DATA CENTRE', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 400, projectStatus: 'TENDERING', specStatus: 'NOT APPROVED', productSegment: WP, productName: 'AQUAARM SUPERFLEX:-35KGS', areaOfApplication: 'RAFT', qty: 8000, unit: 'SQM', materialValueL: 40, expectedConv: m(3), probability: 0.3, salesStatus: 'IN-PROCESS', mustWin: true, supportRequired: 'Technical presentation to consultant' }],
      // Vinayak (Central Mumbai: residential towers)
      ['vinayak', { projectName: 'Lodha Worli Tower C', clientName: 'Lodha Group', city: 'Mumbai', businessSegment: B, subSegment: 'RESIDENTIAL', projectType: 'PRIVATE', projectCategory: 'MEGA', projectCostCr: 3200, projectStatus: 'CONSTRUCTION', specStatus: 'CLASS1', competitors: 'Fosroc, Krishna Conchem, Sika', consultant: 'Vilas Desai & Associates', epcContractor: 'L&T Constructions', productSegment: WP, productName: 'AQUAARM TOP GUARD:-40KGS', areaOfApplication: 'PODIUM', qty: 22000, unit: 'SQM', materialValueL: 80, expectedConv: m(2), probability: 0.6, salesStatus: 'NEGOTIATION', account: 'Lodha', distributor: 'Safe Enterprises', mustWin: true, supportRequired: 'Tri-party warranty' }],
      ['vinayak', { projectName: 'Raheja Commercial, Worli', clientName: 'K Raheja Corp', city: 'Mumbai', businessSegment: B, subSegment: 'COMMERCIAL', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 900, projectStatus: 'DESIGN', specStatus: 'NOT APPROVED', productSegment: WP, productName: 'AQUAARM LATEX 45:-20LTR', areaOfApplication: 'WET AREAS', qty: 6000, unit: 'SQM', materialValueL: 18, expectedConv: m(6), probability: 0.3, salesStatus: 'IN-PROCESS', account: 'K' }],
      ['vinayak', { projectName: 'Lodha Palava Phase 4', clientName: 'Lodha Group', city: 'Palava', businessSegment: B, subSegment: 'RESIDENTIAL', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 750, projectStatus: 'TENDERING', specStatus: 'GENERIC', productSegment: FL, productName: 'FLOARM COAT EFG:-4KGS', areaOfApplication: 'COMM FLOORING', qty: 9000, unit: 'SQM', materialValueL: 27, expectedConv: m(1), probability: 0.4, salesStatus: 'QUOTED', account: 'Lodha' }],
      // Aman (North Mumbai)
      ['aman', { projectName: 'Kalpataru Parkcity, Thane', clientName: 'Kalpataru Limited', city: 'Thane', businessSegment: B, subSegment: 'RESIDENTIAL', projectType: 'PRIVATE', projectCategory: 'MEGA', projectCostCr: 2400, projectStatus: 'CONSTRUCTION', specStatus: 'CLASS2', productSegment: WP, productName: 'AQUAARM SPU SPL:-25KGS', areaOfApplication: 'TERRACE', qty: 30000, unit: 'SQM', materialValueL: 95, expectedConv: m(0), probability: 0.8, salesStatus: 'NEGOTIATION', account: 'Kalpataru', applicator: 'Headway Waterproofing' }],
      ['aman', { projectName: 'Hotel Sahar Extension', clientName: 'Private hotel group', city: 'Mumbai', businessSegment: B, subSegment: 'HOTEL', projectType: 'PRIVATE', projectCategory: 'MEDIUM', projectCostCr: 120, projectStatus: 'DESIGN', specStatus: 'NOT APPROVED', productSegment: WP, productName: 'AQUAARM PROOF IWP-10:-20LTR', areaOfApplication: 'BASEMENT', materialValueL: 8.5, expectedConv: m(4), probability: 0.2, salesStatus: 'IN-PROCESS' }],
      ['aman', { projectName: 'Mira Road Residential', clientName: 'Local developer', city: 'Mira-Bhayandar', businessSegment: B, subSegment: 'RESIDENTIAL', projectType: 'PRIVATE', projectCategory: 'MEDIUM', projectCostCr: 150, projectStatus: 'CONSTRUCTION', specStatus: 'GENERIC', productSegment: WP, productName: 'AQUAARM SUPERFLEX:-35KGS', areaOfApplication: 'WET AREAS', materialValueL: 6, expectedConv: m(-2), probability: 0.3, salesStatus: 'IN-PROCESS', remarks: 'Client not responding — check if still live.' }],
      // Akshay (Repairs & govt)
      ['akshay', { projectName: 'MCGM Hospital Repairs, Sion', clientName: 'MCGM', city: 'Mumbai', businessSegment: B, subSegment: 'HOSPITAL', projectType: 'GOVT', projectCategory: 'LARGE', projectCostCr: 300, projectStatus: 'TENDERING', specStatus: 'APPROVED', productSegment: RP, productName: 'REARM REPAIR MORTAR PB:-25KGS', areaOfApplication: 'REPAIRS', materialValueL: 60, expectedConv: m(2), probability: 0.5, salesStatus: 'QUOTED', account: 'MCGM', applicator: 'Erocare Engineers', mustWin: true, supportRequired: 'Approved-vendor letter' }],
      ['akshay', { projectName: 'Coastal Road Bridge Repairs', clientName: 'MCGM', city: 'Mumbai', businessSegment: N, subSegment: 'ROAD & BRIDGES', projectType: 'GOVT', projectCategory: 'MEGA', projectCostCr: 1500, projectStatus: 'CONSTRUCTION', specStatus: 'CLASS1', productSegment: RP, productName: 'ARMGROUT INJECT EP-LV:-4.5KGS', areaOfApplication: 'REPAIRS', materialValueL: 35, expectedConv: m(1), probability: 0.6, salesStatus: 'NEGOTIATION', account: 'MCGM' }],
      ['akshay', { projectName: 'Refinery Tank Pad Repairs', clientName: 'Refinery (Chembur)', city: 'Mumbai', businessSegment: I, subSegment: 'REFINERY', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 200, projectStatus: 'CONSTRUCTION', specStatus: 'NOT APPROVED', productSegment: RP, productName: 'REARM COAT CT:-6.9KGS', areaOfApplication: 'OTHERS', materialValueL: 14, expectedConv: m(3), probability: 0.3, salesStatus: 'IN-PROCESS' }],

      // Won deals (feed the order book)
      ['satilal', { projectName: 'CTRLS DC 6&7', clientName: 'CTRLS', city: 'Navi Mumbai', businessSegment: B, subSegment: 'DATA CENTRE', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 550, specStatus: 'CLASS1', productSegment: WP, productName: 'AQUAARM SPU SPL:-25KGS', areaOfApplication: 'TERRACE', qty: 10000, unit: 'SQM', materialValueL: 37.8, salesStatus: 'WON', outcomeMonth: m(-3), quotationValueL: 40, ourPosition: 'L1', reason1: 'SUPERIOR PRODUCT', reason2: 'TECHNICAL SERVICES', account: 'Arwade',
        order: { productName: 'AQUAARM SPU SPL:-25KGS', materialQty: 18000, materialUnit: 'KGS', pricePerUnit: 210, billedQty: 10000, cyProjQty: 5000, next3_proj_qty: 4000 } }],
      ['vinayak', { projectName: 'Lodha Bellissimo', clientName: 'Lodha Group', city: 'Mumbai', businessSegment: B, subSegment: 'RESIDENTIAL', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 800, specStatus: 'CLASS1', productSegment: WP, productName: 'AQUAARM TOP GUARD:-40KGS', materialValueL: 52, salesStatus: 'WON', outcomeMonth: m(-5), quotationValueL: 55, ourPosition: 'L1', reason1: 'KEY ACCOUNT MGMT', account: 'Lodha',
        order: { productName: 'AQUAARM TOP GUARD:-40KGS', materialQty: 26000, materialUnit: 'KGS', pricePerUnit: 200, billedQty: 26000, cyProjQty: 0 } }],
      ['aman', { projectName: 'Kalpataru Vista', clientName: 'Kalpataru Limited', city: 'Thane', businessSegment: B, subSegment: 'RESIDENTIAL', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 600, specStatus: 'GENERIC', productSegment: FL, productName: 'FLOARM COAT EFG:-4KGS', materialValueL: 30, salesStatus: 'WON', outcomeMonth: m(-1), ourPosition: 'L1', reason1: 'PAST EXPERIENCE', account: 'Kalpataru',
        order: { productName: 'FLOARM COAT EFG:-4KGS', materialQty: 6000, materialUnit: 'KGS', pricePerUnit: 500, billedQty: 1200, cyProjQty: 2000, next3_proj_qty: 2500 } }],
      ['akshay', { projectName: 'MCGM School Building Repairs', clientName: 'MCGM', city: 'Mumbai', businessSegment: B, subSegment: 'EDUCATION', projectType: 'GOVT', projectCategory: 'MEDIUM', projectCostCr: 40, specStatus: 'APPROVED', productSegment: RP, productName: 'REARM SBR 45:-20LTR', materialValueL: 12, salesStatus: 'WON', outcomeMonth: m(-2), reason1: 'CREDENTIALS', account: 'MCGM',
        order: { productName: 'REARM SBR 45:-20LTR', materialQty: 4000, materialUnit: 'LTRS', pricePerUnit: 300, billedQty: 1500, cyProjQty: 2500, next3_proj_qty: 2500 } }],

      // Lost deals (feed loss analysis and win-loss)
      ['vinayak', { projectName: 'Godrej & Boyce Plant Flooring', clientName: 'Godrej and Boyce', city: 'Mumbai', businessSegment: I, subSegment: 'METAL PROCESSING', projectType: 'PRIVATE', projectCategory: 'MEGA', projectCostCr: 5000, specStatus: 'CLASS1', productSegment: FL, productName: 'FLOARM ESF 2(M):-34KGS', materialValueL: 230, salesStatus: 'LOST', outcomeMonth: m(-2), quotationValueL: 295, ourPosition: 'L2', wonLostAgainst: 'Sika', competitorPosition: 'L1', reason1: 'PRICE FACTOR', reason2: 'PRODUCT COMPLIANCE', outcomeRemarks: 'Sika came in ~12% lower.' }],
      ['satilal', { projectName: 'AMNS Hazira Flooring', clientName: 'AMNS', city: 'Navi Mumbai', businessSegment: I, subSegment: 'METAL PROCESSING', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 1300, specStatus: 'CLASS1', productSegment: FL, productName: 'FLOARM TOP SL1-ST-1610 WHITE:-32KGS', materialValueL: 210, salesStatus: 'LOST', outcomeMonth: m(-1), quotationValueL: 250, ourPosition: 'L4', wonLostAgainst: 'Cipy', competitorPosition: 'L3', reason1: 'SPECIFICATION', outcomeRemarks: 'Spec was written around Cipy system.' }],
      ['aman', { projectName: 'Dream Apex 24 High', clientName: 'Dream Apex', city: 'Mumbai', businessSegment: B, subSegment: 'RESIDENTIAL', projectType: 'PRIVATE', projectCategory: 'LARGE', projectCostCr: 300, specStatus: 'GENERIC', productSegment: FL, productName: 'FLOARM COAT EFG:-4KGS', materialValueL: 70, salesStatus: 'LOST', outcomeMonth: m(0), quotationValueL: 120, ourPosition: 'L2', wonLostAgainst: 'Ardex', competitorPosition: 'L1', reason1: 'PRICE FACTOR' }],
      ['akshay', { projectName: 'BMC Ward Office Repairs', clientName: 'MCGM', city: 'Mumbai', businessSegment: B, subSegment: 'OTHERS', projectType: 'GOVT', projectCategory: 'MEDIUM', projectCostCr: 25, specStatus: 'NOT APPROVED', productSegment: RP, productName: 'REARM REPAIR MORTAR PB:-25KGS', materialValueL: 9, salesStatus: 'LOST', outcomeMonth: m(-4), wonLostAgainst: 'Fosroc', reason1: 'INHOUSE AGENCY', account: 'MCGM' }],
    ];
    for (const [owner, d] of deals) {
      const { order, account, ...fields } = d as Record<string, any>
      if (account) fields.accountId = acc[account]
      const id = await insert('deals', owner, fields)
      const log = (userId: number, note: string) => tx.insert(dealActivity).values({ dealId: id, userId, note })
      await log(team[owner], `Deal created (${fields.salesStatus})`)
      if (fields.remarks) await log(team[owner], fields.remarks)
      if (fields.mustWin) await log(team.manager, 'Added to must-win list')
      if (fields.salesStatus === 'WON' || fields.salesStatus === 'LOST') await log(team[owner], `Status changed NEGOTIATION → ${fields.salesStatus}`)
      if (order) await tx.insert(orders).values({ ...clean('orders', order), dealId: id } as any)
    }
  })

  console.log(`Demo data loaded. Sign in with any of these (password: ${PASSWORD}):
  manager${DOMAIN}   Priya Nair         manager — sees the whole team
  satilal${DOMAIN}   Satilal Chavan     sales — CS_Navi Mumbai
  vinayak${DOMAIN}   Vinayak Patil      sales — CS_Central Mumbai
  aman${DOMAIN}      Aman Patel         sales — CS_North Mumbai
  akshay${DOMAIN}    Akshay Chandorkar  sales — CS_Repair Mumbai
Remove it all later with: npm run demo:remove`)
}

const mode = process.argv[2]
if (mode === 'remove') await remove()
else if (mode === 'load') await load()
else console.log('Usage: node scripts/demo-data.ts load|remove')
await pool.end()
