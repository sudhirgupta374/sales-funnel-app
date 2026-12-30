// Loads (or removes) sample data for trying the app out.
//   npm run demo:load     add a demo team, companies, contacts, competitors and projects
//   npm run demo:remove   delete everything the demo team created
// Demo users all have emails ending in @demo.test and the password "demo1234".
// Demo competitors end in "(demo)". Your own records are never touched.
import { Pool } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-serverless'
import { ilike, inArray, like } from 'drizzle-orm'
import * as schema from '../src/server/schema.ts'
import { activity, companies, masterItems, opportunityCompetitors, projects, sessions, users, type PublicUser } from '../src/server/schema.ts'
import { hashPassword } from '../src/server/auth.ts'
import * as svc from '../src/server/services.ts'
import type { DB } from '../src/server/db.ts'

const DOMAIN = '@demo.test'
const PASSWORD = 'demo1234'
const url = process.env.DATABASE_URL
if (!url) { console.error('DATABASE_URL is not set (.env.local).'); process.exit(1) }
const pool = new Pool({ connectionString: url })
const db = drizzle({ client: pool, schema }) as unknown as DB

const demoUsers = () => db.select().from(users).where(like(users.email, `%${DOMAIN}`))

async function remove() {
  const ids = (await demoUsers()).map((u) => u.id)
  const comps = (await db.select({ id: masterItems.id }).from(masterItems).where(ilike(masterItems.name, '% (demo)'))).map((c) => c.id)
  if (!ids.length && !comps.length) return console.log('No demo data found.')
  await db.transaction(async (tx) => {
    if (ids.length) {
      await tx.delete(projects).where(inArray(projects.ownerId, ids)) // opportunities, areas, lines, activity cascade
      await tx.update(activity).set({ userId: null }).where(inArray(activity.userId, ids))
      await tx.delete(companies).where(inArray(companies.createdBy, ids)) // contacts cascade
      await tx.delete(sessions).where(inArray(sessions.userId, ids))
      await tx.delete(users).where(inArray(users.id, ids))
    }
    if (comps.length) {
      await tx.delete(opportunityCompetitors).where(inArray(opportunityCompetitors.competitorId, comps))
      await tx.delete(masterItems).where(inArray(masterItems.id, comps))
    }
  })
  console.log(`Removed ${ids.length} demo users with their projects and companies, and ${comps.length} demo competitors.`)
}

const addMonths = (n: number) => {
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

async function load() {
  if ((await demoUsers()).length) return console.log('Demo data is already loaded. Run "npm run demo:remove" first to reload it.')
  const hash = await hashPassword(PASSWORD)
  const team: Record<string, PublicUser> = {}
  for (const [key, name, role, territory] of [
    ['manager', 'Priya Nair (demo)', 'manager', ''],
    ['satilal', 'Satilal Chavan (demo)', 'sales', 'CS_Navi Mumbai'],
    ['vinayak', 'Vinayak Patil (demo)', 'sales', 'CS_Central Mumbai'],
    ['aman', 'Aman Patel (demo)', 'sales', 'CS_North Mumbai'],
    ['akshay', 'Akshay Chandorkar (demo)', 'sales', 'CS_Repair Mumbai'],
  ] as const) {
    const city = territory.includes('Navi Mumbai') ? 'Navi Mumbai' : 'Mumbai'
    // Placed on their territory in the sales structure (region / cluster follow from it)
    const [unit] = territory ? await db.select({ id: schema.orgUnits.id }).from(schema.orgUnits).where(ilike(schema.orgUnits.name, territory)) : []
    const [u] = await db.insert(users).values({ name, email: `${key}${DOMAIN}`, passwordHash: hash, role, region: 'West 1', cluster: 'Mumbai', territory, unitId: unit?.id ?? null, state: 'Maharashtra', city })
      .returning({ id: users.id, name: users.name, email: users.email, role: users.role, region: users.region, cluster: users.cluster, territory: users.territory,
        unitId: users.unitId, state: users.state, city: users.city, active: users.active })
    team[key] = u
  }
  // Competitors are an admin master; the demo manager stands in as the admin that adds them.
  const actingAdmin = { ...team.manager, role: 'admin' as const }
  const competitor: Record<string, number> = {}
  for (const name of ['Fosroc', 'Sika', 'Dr. Fixit', 'Master Builders', 'Choksey']) {
    competitor[name] = (await svc.saveMasterItem(db, actingAdmin, 'competitor', null, { name: `${name} (demo)` })).id
  }

  const m = await svc.listMasters(db)
  const mid = (kind: string, name: string) => m.find((x) => x.kind === kind && x.name.toLowerCase() === name.toLowerCase())!.id
  const meta = await svc.getMeta(db, team.manager)
  // Demo lines name the product without its pack ("AquaArm 2C-P"); pick its SKU (the most common pack).
  const key = (n: string) => n.split(':-')[0].toLowerCase().replace(/[^a-z0-9]/g, '')
  const product = (name: string) => {
    const k = name.toLowerCase().replace(/[^a-z0-9]/g, '')
    const skus = meta.products.filter((x) => x.sapCode && x.active)
    let c = skus.filter((x) => key(x.name) === k)
    if (!c.length) c = skus.filter((x) => x.name.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(k))
    if (!c.length) throw new Error(`Unknown product ${name}`)
    return c.sort((a, b) => b.packSize - a.packSize)[0].id
  }

  // ---------- companies & contacts ----------
  const co: Record<string, number> = {}
  const role = (n: string) => String(mid('consultantRole', n))
  const kinds: Record<string, [string, Record<string, unknown>]> = {
    consultant: ['consultant', { roleIds: role('Architect') }], pmc: ['consultant', { roleIds: role('Project management consultant') }],
    epc: ['account', { accountType: 'EPC' }], applicator: ['partner', { isApplicator: true }], distributor: ['partner', { isDistributor: true }],
  }
  const company = async (owner: string, kindKey: string, name: string, extra: Record<string, unknown> = {}, people: [string, string, string][] = []) => {
    const [kind, preset] = kinds[kindKey] ?? [kindKey, {}]
    const c = await svc.createCompany(db, team[owner], kind, { name, city: 'Mumbai', state: 'Maharashtra', ...preset, ...extra }, true)
    for (const [n, designation, phone] of people) await svc.saveContact(db, team[owner], c.id, null, { name: n, designation, phone })
    co[name] = c.id
  }
  await company('vinayak', 'account', 'Lodha Group (Macrotech Developers)', { accountType: 'DEVELOPER', coverage: 'NATIONAL', focusedSector: 'BUILDINGS' },
    [['Rahul Mehta', 'Purchase manager', '9800000001'], ['Neha Shah', 'Design manager', '9800000002']])
  await company('aman', 'account', 'Kalpataru Limited', { accountType: 'DEVELOPER', coverage: 'REGIONAL', focusedSector: 'BUILDINGS' }, [['Sanjay Kulkarni', 'Contracts head', '9800000003']])
  await company('satilal', 'account', 'L&T Constructions', { accountType: 'EPC', coverage: 'NATIONAL', focusedSector: 'MIXED' }, [['K. Raman', 'Purchase manager', '9800000004']])
  await company('vinayak', 'account', 'K Raheja Corp', { accountType: 'DEVELOPER', coverage: 'NATIONAL', focusedSector: 'BUILDINGS' })
  await company('akshay', 'account', 'MCGM', { accountType: 'GOVT BODY', coverage: 'LOCAL', remarks: 'Tenders on the MCGM e-tender portal.' }, [['Executive Engineer (Bldg)', 'Executive engineer', '9800000006']])
  await company('satilal', 'account', 'Mahindra Logistics Parks', { accountType: 'INDUSTRIAL', coverage: 'NATIONAL', focusedSector: 'INDUSTRY' })
  await company('vinayak', 'consultant', 'Sterling Engineering Consultancy', {}, [['Ajay Rao', 'Senior structural engineer', '9800000021']])
  await company('aman', 'consultant', 'Hafeez Contractor', {}, [['Mehul Joshi', 'Project architect', '9800000022']])
  await company('satilal', 'pmc', 'Turner Project Management', {}, [['Ravi Iyer', 'Project manager', '9800000023']])
  await company('vinayak', 'pmc', 'Colliers Project Services')
  await company('satilal', 'epc', 'Shapoorji Pallonji', {}, [['Deepak Nair', 'Planning engineer', '9800000024']])
  await company('aman', 'epc', 'Capacite Infraprojects')
  await company('satilal', 'applicator', 'Badri Coatings', { city: 'Pune' }, [['Madhusudan', 'Owner', '9800000012']])
  await company('aman', 'applicator', 'Headway Waterproofing', { city: 'Thane' }, [['Harish', 'Owner', '9800000013']])
  await company('akshay', 'applicator', 'Erocare Engineers', { city: 'Navi Mumbai' }, [['Prakash', 'Director', '9800000015']])
  await company('satilal', 'distributor', 'Aqua Floor Solutions', {}, [['Yogesh', 'Proprietor', '9800000011']])
  await company('vinayak', 'distributor', 'Safe Enterprises', {}, [['Imran', 'Partner', '9800000014']])

  // ---------- projects ----------
  type Line = [string, number] // product, consumption per area unit
  type Area = [string, number, string, Line[]] // area, qty, unit, lines
  type Opp = { name: string; status: string; conv: number; spec?: string; competitors?: string[]; pa?: string; pba?: string; areas: Area[]; close?: { status: string; month: number; reason?: string; remark?: string } }
  const project = async (owner: string, p: Record<string, unknown>, opps: Opp[], mustWin = false) => {
    const { id } = await svc.createProject(db, team[owner], { ...p, allowDuplicate: true })
    for (const o of opps) {
      const { id: oid } = await svc.createOpportunity(db, team[owner], id, {
        name: o.name, salesStatusId: o.close ? mid('salesStatus', 'IN-PROCESS') : mid('salesStatus', o.status), expectedConv: addMonths(o.conv),
        specStatusId: o.spec ? mid('specStatus', o.spec) : null, applicatorId: o.pa ? co[o.pa] : null, distributorId: o.pba ? co[o.pba] : null,
        competitorIds: (o.competitors ?? []).map((c) => competitor[c]),
      })
      await svc.saveAreas(db, team[owner], oid, o.areas.map(([area, qty, unit, lines]) => ({
        areaId: mid('applicationArea', area), qty, unitId: mid('unit', unit),
        lines: lines.map(([name, consumption]) => ({ productId: product(name), consumption, rate: null })),
      })))
      if (o.close) {
        const d = new Date(); d.setDate(15); d.setMonth(d.getMonth() + o.close.month)
        await svc.updateOpportunity(db, team[owner], oid, {
          salesStatusId: mid('salesStatus', o.close.status), lostReasonId: o.close.reason ? mid('lostReason', o.close.reason) : null,
          closeRemarks: o.close.remark ?? '',
          ...(o.close.status !== 'DROPPED' ? { ourPosition: 'L2', against: String(competitor[o.competitors?.[0] ?? 'Sika']), competitorPosition: 'L1' } : {}),
          ...(o.close.status === 'WON' ? { winReasonId: mid('lostReason', 'Specification'), durationMonths: 4, execStart: addMonths(1), tripartite: 'yes', techService: 'yes' } : {}),
        }, d)
      }
    }
    if (mustWin) await svc.updateProject(db, team.manager, id, { mustWin: true })
  }
  const seg = (s: string, sub?: string) => ({ businessSegmentId: mid('businessSegment', s), subSegmentId: sub ? mid('subSegment', sub) : null })

  await project('vinayak', {
    name: 'Lodha World Towers Phase 3', accountId: co['Lodha Group (Macrotech Developers)'], costCr: 2400, ...seg('BUILDINGS', 'RESIDENTIAL'),
    projectTypeId: mid('projectType', 'PRIVATE'), projectStatusId: mid('projectStatus', 'CONSTRUCTION'), [`consultant_${mid('consultantRole', 'Architect')}`]: co['Sterling Engineering Consultancy'],
    [`consultant_${mid('consultantRole', 'Project management consultant')}`]: co['Colliers Project Services'], epcId: co['Shapoorji Pallonji'], contactName: 'Rahul Mehta', contactPhone: '9800000001',
  }, [
    { name: 'Basement & raft waterproofing', status: 'NEGOTIATION', conv: 1, spec: 'CLASS1', competitors: ['Fosroc', 'Sika'], pa: 'Headway Waterproofing', pba: 'Safe Enterprises',
      areas: [['RAFT', 12000, 'm²', [['AquaArm Power Prufe 800', 1.1], ['AquaArm Primer EPW-44', 0.2]]], ['BASEMENT', 8000, 'm²', [['AquaArm C-25', 1.5]]]] },
    { name: 'Toilets & wet areas', status: 'QUOTED', conv: 3, spec: 'APPROVED', competitors: ['Dr. Fixit'],
      areas: [['WET AREAS', 25000, 'm²', [['AquaArm 2C-P', 2]]]] },
  ], true)
  await project('aman', {
    name: 'Kalpataru Parkcity Tower D', accountId: co['Kalpataru Limited'], costCr: 650, ...seg('BUILDINGS', 'RESIDENTIAL'),
    projectTypeId: mid('projectType', 'PRIVATE'), projectStatusId: mid('projectStatus', 'TENDERING'), [`consultant_${mid('consultantRole', 'Architect')}`]: co['Hafeez Contractor'], epcId: co['Capacite Infraprojects'],
  }, [
    { name: 'Terrace waterproofing', status: 'IN-PROCESS', conv: 2, spec: 'GENERIC', competitors: ['Dr. Fixit', 'Choksey'], pa: 'Headway Waterproofing',
      areas: [['TERRACE', 6000, 'm²', [['AquaArm WPU 1K', 1.2], ['AquaArm Primer EPW-44', 0.15]]]] },
    { name: 'Podium', status: 'IN-PROCESS', conv: 4, areas: [['PODIUM', 4000, 'm²', [['AquaArm SPU', 1.5]]]] },
  ])
  await project('satilal', {
    name: 'Mahindra Logistics Park Bhiwandi', accountId: co['Mahindra Logistics Parks'], costCr: 320, ...seg('INDUSTRY', 'WAREHOUSE'),
    projectTypeId: mid('projectType', 'PRIVATE'), projectStatusId: mid('projectStatus', 'CONSTRUCTION'), [`consultant_${mid('consultantRole', 'Project management consultant')}`]: co['Turner Project Management'], epcId: co['Shapoorji Pallonji'],
  }, [
    { name: 'Warehouse flooring', status: 'NEGOTIATION', conv: 0, spec: 'APPROVED', competitors: ['Master Builders'], pba: 'Aqua Floor Solutions',
      areas: [['IND FLOORING', 40000, 'm²', [['FloArm Hard M', 5], ['FloArm Top HPU 4 plus', 4]]]] },
    { name: 'Dock levellers repair', status: 'WON', conv: 0, close: { status: 'WON', month: -1 },
      areas: [['REPAIRS', 900, 'm²', [['ReArm Crete MC', 25]]]] },
  ], true)
  await project('satilal', {
    name: 'Navi Mumbai Metro Line 2 Stations', accountId: co['L&T Constructions'], costCr: 2900, ...seg('INFRA', 'METRO'),
    projectTypeId: mid('projectType', 'GOVT'), projectStatusId: mid('projectStatus', 'TENDERING'),
  }, [
    { name: 'Station boxes waterproofing', status: 'IN-PROCESS', conv: 5, spec: 'NOT APPROVED', competitors: ['Fosroc', 'Sika'],
      areas: [['BASEMENT', 30000, 'm²', [['AquaArm Power Prufe 900', 1.1]]], ['OTHERS', 2500, 'rmt', [['AquaArm PVC WS', 1.05]]]] },
  ])
  await project('vinayak', {
    name: 'Raheja Mindspace IT Park B5', accountId: co['K Raheja Corp'], costCr: 900, ...seg('BUILDINGS', 'IT PARK'),
    projectTypeId: mid('projectType', 'PRIVATE'), projectStatusId: mid('projectStatus', 'DESIGN'), [`consultant_${mid('consultantRole', 'Project management consultant')}`]: co['Colliers Project Services'],
  }, [
    { name: 'Car park deck coating', status: 'QUOTED', conv: 2, spec: 'CLASS2', competitors: ['Sika'], pba: 'Safe Enterprises',
      areas: [['COMM FLOORING', 18000, 'm²', [['FloArm DeckCoat PU-1', 1.8], ['FloArm Primer 1290', 0.25]]]] },
    { name: 'Facade sealants', status: 'IN-PROCESS', conv: 1, close: { status: 'LOST', month: -2, reason: 'PRICE FACTOR' }, competitors: ['Sika'],
      areas: [['OTHERS', 7000, 'rmt', [['SealArm PU', 0.12]]]] },
  ])
  await project('akshay', {
    name: 'MCGM Hospital Structural Repairs', accountId: co['MCGM'], costCr: 45, ...seg('BUILDINGS', 'HOSPITAL'),
    projectTypeId: mid('projectType', 'GOVT'), projectStatusId: mid('projectStatus', 'TENDERING'),
  }, [
    { name: 'Column jacketing & repairs', status: 'IN-PROCESS', conv: 1, competitors: ['Fosroc'], pa: 'Erocare Engineers',
      areas: [['REPAIRS', 3000, 'm²', [['ReArm Crete RM Plus', 20], ['ReArm Bond 4031', 0.3], ['ReArm Coat Anticarb', 0.35]]]] },
    { name: 'Water tank repairs', status: 'IN-PROCESS', conv: 0, close: { status: 'DROPPED', month: -1, remark: 'Tender cancelled by MCGM' },
      areas: [['WATER BODIES', 1200, 'm²', [['AquaArm IC', 1.2]]]] },
  ])
  await project('aman', {
    name: 'Kalpataru Elitus Commercial', accountId: co['Kalpataru Limited'], costCr: 180, ...seg('BUILDINGS', 'COMMERCIAL'),
    projectTypeId: mid('projectType', 'PRIVATE'), projectStatusId: mid('projectStatus', 'CONSTRUCTION'),
  }, [
    { name: 'Basement waterproofing', status: 'IN-PROCESS', conv: -1, close: { status: 'LOST', month: -3, reason: 'BRAND PULL' }, competitors: ['Dr. Fixit'],
      areas: [['BASEMENT', 5000, 'm²', [['AquaArm C-35', 1.2]]]] },
  ])
  const n = await db.select({ id: projects.id }).from(projects).where(inArray(projects.ownerId, Object.values(team).map((u) => u.id)))
  console.log(`Demo data loaded: 5 users, 17 companies, ${n.length} projects. Sign in as manager${DOMAIN} (or satilal/vinayak/aman/akshay${DOMAIN}), password "${PASSWORD}".`)
}

const cmd = process.argv[2]
try {
  if (cmd === 'load') await load()
  else if (cmd === 'remove') await remove()
  else console.log('Usage: node scripts/demo-data.ts load|remove')
} finally {
  await pool.end()
}
