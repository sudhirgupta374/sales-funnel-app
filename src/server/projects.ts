import '@tanstack/react-start/server-only'
// The sales log: project → opportunity → application area → product line.
// Salespeople see and edit their own projects; managers and admins see everyone's.
import { and, asc, desc, eq, getTableColumns, ilike, inArray, isNotNull, ne, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { DB } from './db.ts'
import {
  activity, applicationAreas, companies, contacts, masterItems, opportunities, opportunityCompetitors, productLines, products,
  projectConsultants, projects, users, type MasterItem, type Opportunity, type PublicUser,
} from './schema.ts'
import { clean } from './fields.ts'
import { ForbiddenError, NotFoundError, ValidationError } from './errors.ts'
import { getUser, isAdmin, isManager, requireRole, resolveOwner } from './access.ts'
import { listMasters, listWeights, requireMaster } from './masters.ts'
import {
  categoryFor, COMPANY_KINDS, isEpcType, lineQty, POSITIONS, reasonFits, lineValueL, minProjectCost, MONTH, monthKey, MUST_WIN_LIMIT, PARTIAL_AWARD, type CompanyKind, type Stage,
} from '../lib/masters.ts'
import { findSimilar } from '../lib/similar.ts'
import { combinedLevel, probabilityOf, type Probability } from '../lib/probability.ts'
import { areasValueL, balanceOf } from '../lib/award.ts'
import { exportOih } from './oih.ts'

// ---------- helpers ----------
type Masters = Map<number, MasterItem>
const masterMap = async (db: DB): Promise<Masters> => new Map((await listMasters(db)).map((m) => [m.id, m]))
const stageOf = (m: Masters, statusId: number) => (m.get(statusId)?.tag || 'open') as Stage
const ranges = (m: Masters) => [...m.values()].filter((x) => x.kind === 'projectCategory').sort((a, b) => (a.minValue ?? 0) - (b.minValue ?? 0))
const fmtL = (v: number) => `₹${v.toFixed(2)} L`
const masterName = (m: Masters, id: number | null) => (id == null ? '' : m.get(id)?.name ?? '')
const STAGE_NAME: Record<Stage, string> = { open: 'Open', won: 'Won', lost: 'Lost', dropped: 'Dropped' }

/** Salespeople see their own projects; managers and admins see everyone's. */
const scope = (user: PublicUser): SQL | undefined => (isManager(user) ? undefined : eq(projects.ownerId, user.id))

/** Which company a field accepts: an account, an EPC / contractor account, a channel partner by type, or a consultant by role. */
type CompanyCheck = 'account' | 'epc' | 'applicator' | 'distributor' | { consultantRole: number }

async function requireCompany(db: DB, check: CompanyCheck, id: number | null | undefined, label: string) {
  if (id == null) return null
  const [c] = await db.select({
    id: companies.id, name: companies.name, kind: companies.kind, accountType: companies.accountType,
    isApplicator: companies.isApplicator, isDistributor: companies.isDistributor, roleIds: companies.roleIds,
  }).from(companies).where(eq(companies.id, id))
  const ok = !!c && (
    check === 'account' ? c.kind === 'account'
      : check === 'epc' ? c.kind === 'account' && isEpcType(c.accountType)
        : check === 'applicator' ? c.kind === 'partner' && c.isApplicator
          : check === 'distributor' ? c.kind === 'partner' && c.isDistributor
            : c.kind === 'consultant' && (c.roleIds ?? []).includes(check.consultantRole))
  if (!ok) throw new ValidationError(`${label} is not valid`)
  return c
}

/** The consultant fields of a project form: input keys `consultant_<roleId>` → company id (or null to clear). */
function parseConsultants(input: Record<string, unknown>, m: Masters) {
  const out = new Map<number, number | null>()
  for (const [k, v] of Object.entries(input)) {
    const match = /^consultant_(\d+)$/.exec(k)
    if (!match) continue
    const roleId = Number(match[1])
    if (m.get(roleId)?.kind !== 'consultantRole') throw new ValidationError('A consultant role is not valid')
    const id = v === '' || v == null ? null : Number(v)
    if (id !== null && !(Number.isInteger(id) && id > 0)) throw new ValidationError('A consultant is not valid')
    out.set(roleId, id)
  }
  return out
}

async function checkConsultants(db: DB, m: Masters, consultants: Map<number, number | null>) {
  for (const [roleId, companyId] of consultants) await requireCompany(db, { consultantRole: roleId }, companyId, m.get(roleId)!.name)
}

async function writeConsultants(t: DB, projectId: number, consultants: Map<number, number | null>) {
  for (const [roleId, companyId] of consultants) {
    await t.delete(projectConsultants).where(and(eq(projectConsultants.projectId, projectId), eq(projectConsultants.roleId, roleId)))
    if (companyId) await t.insert(projectConsultants).values({ projectId, roleId, companyId })
  }
}

const log = (db: DB, projectId: number, userId: number, note: string, opportunityId: number | null = null) =>
  db.insert(activity).values({ projectId, opportunityId, userId, note })

/** Value (₹ L) and product segments of each opportunity, from its product lines. */
async function opportunityValues(db: DB, oppIds: number[]) {
  const out = new Map<number, { valueL: number; segmentIds: Set<number> }>()
  for (const id of oppIds) out.set(id, { valueL: 0, segmentIds: new Set() })
  if (!oppIds.length) return out
  const rows = await db.select({
    oppId: applicationAreas.opportunityId, qty: applicationAreas.qty, consumption: productLines.consumption,
    rate: productLines.rate, packSize: productLines.packSize, segmentId: masterItems.parentId,
  }).from(productLines)
    .innerJoin(applicationAreas, eq(applicationAreas.id, productLines.applicationAreaId))
    .innerJoin(products, eq(products.id, productLines.productId))
    .innerJoin(masterItems, eq(masterItems.id, products.familyId))
    .where(inArray(applicationAreas.opportunityId, oppIds))
  for (const r of rows) {
    const o = out.get(r.oppId)!
    o.valueL += lineValueL(r.qty, r.consumption, r.rate, r.packSize)
    if (r.segmentId) o.segmentIds.add(r.segmentId)
  }
  return out
}

/** Win probability of open opportunities (competitor count and "any applicator" are looked up here). */
async function probabilities(db: DB, m: Masters, opps: { id: number; salesStatusId: number; specStatusId: number | null; specHandled: boolean; applicatorId: number | null; expectedConv: string }[]) {
  const out = new Map<number, Probability>()
  const open = opps.filter((o) => stageOf(m, o.salesStatusId) === 'open')
  if (!open.length) return out
  const ids = open.map((o) => o.id)
  const [w, comps, pas] = await Promise.all([
    listWeights(db),
    db.select({ id: opportunityCompetitors.opportunityId }).from(opportunityCompetitors).where(inArray(opportunityCompetitors.opportunityId, ids)),
    db.select({ id: applicationAreas.opportunityId }).from(applicationAreas).where(and(inArray(applicationAreas.opportunityId, ids), isNotNull(applicationAreas.applicatorId))),
  ])
  const today = monthKey(new Date())
  const nameOf = (id: number | null) => (id ? m.get(id)?.name ?? '' : '')
  for (const o of open) {
    out.set(o.id, probabilityOf({
      salesStatusId: o.salesStatusId, specStatusId: o.specStatusId, specHandled: o.specHandled, expectedConv: o.expectedConv,
      competitorCount: comps.filter((c) => c.id === o.id).length, hasApplicator: !!o.applicatorId || pas.some((a) => a.id === o.id),
    }, w, nameOf, today))
  }
  return out
}

// ---------- projects ----------
const projectCols = { ...getTableColumns(projects), ownerName: users.name, ownerCluster: users.cluster, ownerRegion: users.region }

async function loadProject(db: DB, user: PublicUser, id: number) {
  const [row] = await db.select(projectCols).from(projects).innerJoin(users, eq(users.id, projects.ownerId))
    .where(and(eq(projects.id, Number(id)), scope(user)))
  if (!row) throw new NotFoundError('Project not found')
  return row
}

/** Projects (of anyone) whose names are ~90% alike. Only the name and owner are shown. */
export async function similarProjects(db: DB, name: string, exceptId = 0) {
  const rows = await db.select({ id: projects.id, name: projects.name, ownerName: users.name })
    .from(projects).innerJoin(users, eq(users.id, projects.ownerId)).where(ne(projects.id, exceptId))
  return findSimilar(name, rows).slice(0, 5).map(({ name, ownerName }) => ({ name, ownerName }))
}

async function checkProject(db: DB, m: Masters, p: Record<string, any>) {
  const min = minProjectCost(ranges(m))
  if (Number.isFinite(min) && (p.costCr ?? 0) < min) throw new ValidationError(`Project cost must be at least ₹${min} Cr`)
  await requireCompany(db, 'account', p.accountId, 'Account')
  await requireCompany(db, 'epc', p.epcId, 'EPC / civil contractor (an account of type EPC or Contractor)')
  await requireMaster(db, 'projectType', p.projectTypeId, 'Project type')
  await requireMaster(db, 'projectStatus', p.projectStatusId, 'Project status')
  await requireMaster(db, 'businessSegment', p.businessSegmentId, 'Business segment')
  const sub = await requireMaster(db, 'subSegment', p.subSegmentId, 'Sub-segment')
  if (sub && sub.parentId !== p.businessSegmentId) throw new ValidationError('The sub-segment does not belong to the business segment')
}

async function duplicateGuard(db: DB, name: string, allow: unknown, exceptId = 0) {
  if (allow === true || allow === 'true') return
  const similar = await similarProjects(db, name, exceptId)
  if (similar.length) {
    throw new ValidationError(`Similar projects already exist: ${similar.map((s) => `${s.name} (${s.ownerName})`).join(', ')}. Talk to the owner before creating another.`)
  }
}

async function openOpportunityCount(db: DB, projectId: number, m: Masters) {
  const openIds = [...m.values()].filter((x) => x.kind === 'salesStatus' && x.tag === 'open').map((x) => x.id)
  if (!openIds.length) return 0
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(opportunities)
    .where(and(eq(opportunities.projectId, projectId), inArray(opportunities.salesStatusId, openIds)))
  return n
}

async function checkMustWin(db: DB, m: Masters, projectId: number, ownerId: number) {
  if (!(await openOpportunityCount(db, projectId, m))) throw new ValidationError('A project can be must-win only while it has an open opportunity')
  const owner = await getUser(db, ownerId)
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(projects).innerJoin(users, eq(users.id, projects.ownerId))
    .where(and(eq(projects.mustWin, true), eq(users.cluster, owner.cluster), ne(projects.id, projectId)))
  if (n >= MUST_WIN_LIMIT) throw new ValidationError(`The ${owner.cluster || 'cluster'} must-win list already has ${MUST_WIN_LIMIT} projects`)
}

export async function createProject(db: DB, user: PublicUser, input: Record<string, unknown>) {
  const data = clean('project', input)
  data.ownerId = await resolveOwner(db, user, input.ownerId, user.id)
  await duplicateGuard(db, data.name, input.allowDuplicate)
  const m = await masterMap(db)
  await checkProject(db, m, data)
  const consultants = parseConsultants(input, m)
  await checkConsultants(db, m, consultants)
  const id = await db.transaction(async (tx) => {
    const [p] = await tx.insert(projects).values(data as typeof projects.$inferInsert).returning({ id: projects.id })
    await writeConsultants(tx as unknown as DB, p.id, consultants)
    await log(tx as unknown as DB, p.id, user.id, 'Project created')
    return p.id
  })
  return { id }
}

export async function updateProject(db: DB, user: PublicUser, id: number, input: Record<string, unknown>) {
  const prev = await loadProject(db, user, id)
  const m = await masterMap(db)
  const data = clean('project', input, { partial: true })
  if ('ownerId' in input) data.ownerId = await resolveOwner(db, user, input.ownerId, prev.ownerId)
  if ('mustWin' in input) data.mustWin = input.mustWin === true || input.mustWin === 'true' || input.mustWin === 'on'
  const merged: Record<string, any> = { ...prev, ...data }
  if (data.name && data.name.toLowerCase() !== prev.name.toLowerCase()) await duplicateGuard(db, data.name, input.allowDuplicate, prev.id)
  await checkProject(db, m, merged)
  const consultants = parseConsultants(input, m)
  await checkConsultants(db, m, consultants)
  const before = await db.select().from(projectConsultants).where(eq(projectConsultants.projectId, prev.id))
  const consultantsChanged = [...consultants].some(([roleId, companyId]) => (before.find((b) => b.roleId === roleId)?.companyId ?? null) !== companyId)
  if (merged.mustWin && (!prev.mustWin || merged.ownerId !== prev.ownerId)) await checkMustWin(db, m, prev.id, merged.ownerId)

  const changed = Object.keys(data).filter((k) => String((prev as any)[k] ?? '') !== String(data[k] ?? ''))
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    await t.update(projects).set({ ...data, updatedAt: new Date() }).where(eq(projects.id, prev.id))
    if (consultantsChanged) await writeConsultants(t, prev.id, consultants)
    if (changed.includes('ownerId')) await log(t, prev.id, user.id, `Owner changed ${prev.ownerName} → ${(await getUser(t, data.ownerId)).name}`)
    if (changed.includes('mustWin')) await log(t, prev.id, user.id, data.mustWin ? 'Added to the must-win list' : 'Removed from the must-win list')
    if (changed.includes('costCr')) await log(t, prev.id, user.id, `Project cost changed ₹${prev.costCr} Cr → ₹${data.costCr} Cr`)
    const other = changed.filter((k) => !['ownerId', 'mustWin', 'costCr'].includes(k))
    if (other.length || consultantsChanged) await log(t, prev.id, user.id, 'Project details updated')
  })
  return { id: prev.id }
}

// ---------- delete / drop ----------
// Anything can be deleted until a sales status changes: an opportunity only while it is open and its status has never
// changed; a project only while all its opportunities can be. After that it is dropped instead (admins can still delete,
// after typing the name to confirm).
const canDeleteOpp = (stage: Stage, statusChanged: boolean) => stage === 'open' && !statusChanged
function adminConfirm(user: PublicUser, name: string, confirmName: string | undefined, what: string) {
  if (!isAdmin(user)) throw new ForbiddenError(what)
  if ((confirmName ?? '').trim().toLowerCase() !== name.trim().toLowerCase()) throw new ValidationError(`Type the name “${name}” to confirm`)
}

export async function deleteProject(db: DB, user: PublicUser, id: number, confirmName?: string) {
  const p = await loadProject(db, user, id)
  const m = await masterMap(db)
  const opps = await db.select({ salesStatusId: opportunities.salesStatusId, statusChanged: opportunities.statusChanged }).from(opportunities).where(eq(opportunities.projectId, p.id))
  if (!opps.every((o) => canDeleteOpp(stageOf(m, o.salesStatusId), o.statusChanged))) {
    adminConfirm(user, p.name, confirmName, 'An opportunity’s status has changed, so this project can’t be deleted. Drop it once every opportunity is lost or dropped.')
  }
  await db.delete(projects).where(eq(projects.id, p.id))
}

export async function dropProject(db: DB, user: PublicUser, id: number, reason: string) {
  const p = await loadProject(db, user, id)
  const m = await masterMap(db)
  if (p.dropped) throw new ValidationError('This project is already dropped')
  const why = String(reason ?? '').trim().slice(0, 1000)
  if (!why) throw new ValidationError('Give a reason for dropping the project')
  const opps = await db.select({ salesStatusId: opportunities.salesStatusId }).from(opportunities).where(eq(opportunities.projectId, p.id))
  if (!opps.length) throw new ValidationError('This project has no opportunities: delete it instead')
  if (!opps.every((o) => ['lost', 'dropped'].includes(stageOf(m, o.salesStatusId)))) throw new ValidationError('A project can be dropped only when all its opportunities are lost or dropped')
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    await t.update(projects).set({ dropped: true, droppedAt: new Date(), dropReason: why, mustWin: false, updatedAt: new Date() }).where(eq(projects.id, p.id))
    await log(t, p.id, user.id, `Project dropped. Why: ${why}`)
  })
}

export async function restoreProject(db: DB, user: PublicUser, id: number) {
  const p = await loadProject(db, user, id)
  if (!p.dropped) return
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    await t.update(projects).set({ dropped: false, droppedAt: null, dropReason: '', updatedAt: new Date() }).where(eq(projects.id, p.id))
    await log(t, p.id, user.id, 'Project restored (no longer dropped)')
  })
}

export interface ProjectFilters {
  q?: string; owner?: number; cluster?: string; account?: number; segment?: number; productSegment?: number
  category?: number; stage?: string; convFrom?: string; convTo?: string; mustWin?: boolean
  /** dropped projects only (true), active only (default), or both ('all', for exports) */
  dropped?: boolean | 'all'
}

export async function listProjects(db: DB, user: PublicUser, f: ProjectFilters = {}) {
  const where: (SQL | undefined)[] = [scope(user)]
  if (f.owner && isManager(user)) where.push(eq(projects.ownerId, f.owner))
  if (f.cluster && isManager(user)) where.push(eq(users.cluster, f.cluster))
  if (f.account) where.push(eq(projects.accountId, f.account))
  if (f.segment) where.push(eq(projects.businessSegmentId, f.segment))
  if (f.mustWin) where.push(eq(projects.mustWin, true))
  if (f.dropped !== 'all') where.push(eq(projects.dropped, !!f.dropped))
  if (f.q) {
    const like = `%${f.q.replace(/[%_\\]/g, (c) => '\\' + c)}%`
    where.push(or(ilike(projects.name, like), ilike(companies.name, like), ilike(projects.contactName, like), ilike(projects.city, like), ilike(projects.location, like)))
  }
  const rows = await db.select({ ...projectCols, accountName: companies.name }).from(projects)
    .innerJoin(users, eq(users.id, projects.ownerId)).leftJoin(companies, eq(companies.id, projects.accountId))
    .where(and(...where)).orderBy(desc(projects.updatedAt), desc(projects.id))
  const m = await masterMap(db)
  const opps = rows.length
    ? await db.select({
      id: opportunities.id, projectId: opportunities.projectId, salesStatusId: opportunities.salesStatusId, expectedConv: opportunities.expectedConv,
      specStatusId: opportunities.specStatusId, specHandled: opportunities.specHandled, applicatorId: opportunities.applicatorId,
    }).from(opportunities).where(inArray(opportunities.projectId, rows.map((r) => r.id)))
    : []
  const values = await opportunityValues(db, opps.map((o) => o.id))
  const probs = await probabilities(db, m, opps)
  const cats = ranges(m)

  const out = rows.map((p) => {
    const mine = opps.filter((o) => o.projectId === p.id).map((o) => ({ ...o, stage: stageOf(m, o.salesStatusId), ...values.get(o.id)! }))
    const open = mine.filter((o) => o.stage === 'open')
    const segmentIds = new Set(mine.flatMap((o) => [...o.segmentIds]))
    const category = categoryFor(p.costCr, cats)
    return {
      ...p, categoryId: category?.id ?? null, categoryName: category?.name ?? '',
      opportunityCount: mine.length, openCount: open.length,
      stageCounts: { open: open.length, won: mine.filter((o) => o.stage === 'won').length, lost: mine.filter((o) => o.stage === 'lost').length, dropped: mine.filter((o) => o.stage === 'dropped').length },
      openValueL: open.reduce((s, o) => s + o.valueL, 0), totalValueL: mine.reduce((s, o) => s + o.valueL, 0),
      nextConv: open.map((o) => o.expectedConv).filter(Boolean).sort()[0] ?? '',
      productSegmentIds: [...segmentIds],
      winProbability: combinedLevel(open.map((o) => ({ score: probs.get(o.id)?.score ?? 0, valueL: o.valueL })))?.pct ?? null,
      openConvs: open.map((o) => o.expectedConv).filter(Boolean),
      stages: new Set(mine.map((o) => o.stage)),
    }
  })
  return out.filter((p) => {
    if (f.category && p.categoryId !== f.category) return false
    if (f.productSegment && !p.productSegmentIds.includes(f.productSegment)) return false
    if (f.stage && f.stage !== 'none' && !p.stages.has(f.stage as Stage)) return false
    if (f.stage === 'none' && p.opportunityCount) return false
    if (f.convFrom && !p.openConvs.some((c) => c >= f.convFrom!)) return false
    if (f.convTo && !p.openConvs.some((c) => c <= f.convTo!)) return false
    return true
  }).map(({ stages, openConvs, ...p }) => p)
}
export type ProjectRow = Awaited<ReturnType<typeof listProjects>>[number]

export async function getProject(db: DB, user: PublicUser, id: number) {
  const p = await loadProject(db, user, id)
  const m = await masterMap(db)
  const consultants = await db.select({ roleId: projectConsultants.roleId, companyId: projectConsultants.companyId, name: companies.name })
    .from(projectConsultants).innerJoin(companies, eq(companies.id, projectConsultants.companyId)).where(eq(projectConsultants.projectId, p.id))
  const companyIds = [p.accountId, p.epcId].filter((x): x is number => x != null)
  const [names, opps, log] = await Promise.all([
    companyIds.length ? db.select({ id: companies.id, name: companies.name }).from(companies).where(inArray(companies.id, companyIds)) : [],
    listProjectOpportunities(db, p.id, m),
    db.select({ id: activity.id, at: activity.at, note: activity.note, userName: users.name, opportunityId: activity.opportunityId, opportunityName: opportunities.name })
      .from(activity).leftJoin(users, eq(users.id, activity.userId)).leftJoin(opportunities, eq(opportunities.id, activity.opportunityId))
      .where(eq(activity.projectId, p.id)).orderBy(desc(activity.at), desc(activity.id)),
  ])
  const nameOf = (cid: number | null) => names.find((c) => c.id === cid)?.name ?? ''
  const category = categoryFor(p.costCr, ranges(m))
  return {
    ...p, categoryName: category?.name ?? '',
    accountName: nameOf(p.accountId), epcName: nameOf(p.epcId),
    consultants: consultants.sort((a, b) => (m.get(a.roleId)?.sortOrder ?? 0) - (m.get(b.roleId)?.sortOrder ?? 0)),
    opportunities: opps, activity: log,
    canDelete: opps.every((o) => o.canDelete),
    canDrop: !p.dropped && opps.length > 0 && opps.every((o) => o.stage === 'lost' || o.stage === 'dropped'),
    openValueL: opps.filter((o) => o.stage === 'open').reduce((s, o) => s + o.valueL, 0),
    totalValueL: opps.reduce((s, o) => s + o.valueL, 0),
  }
}
export type ProjectDetail = Awaited<ReturnType<typeof getProject>>

async function listProjectOpportunities(db: DB, projectId: number, m: Masters) {
  const applicator = alias(companies, 'applicator')
  const distributor = alias(companies, 'distributor')
  const rows = await db.select({ ...getTableColumns(opportunities), applicatorName: applicator.name, distributorName: distributor.name })
    .from(opportunities).leftJoin(applicator, eq(applicator.id, opportunities.applicatorId)).leftJoin(distributor, eq(distributor.id, opportunities.distributorId))
    .where(eq(opportunities.projectId, projectId)).orderBy(asc(opportunities.id))
  const values = await opportunityValues(db, rows.map((r) => r.id))
  const comps = rows.length
    ? await db.select().from(opportunityCompetitors).where(inArray(opportunityCompetitors.opportunityId, rows.map((r) => r.id)))
    : []
  const probs = await probabilities(db, m, rows)
  return rows.map((o) => ({
    ...o, stage: stageOf(m, o.salesStatusId), valueL: values.get(o.id)!.valueL, productSegmentIds: [...values.get(o.id)!.segmentIds],
    canDelete: canDeleteOpp(stageOf(m, o.salesStatusId), o.statusChanged),
    probability: probs.get(o.id) ?? null,
    competitorIds: comps.filter((c) => c.opportunityId === o.id).map((c) => c.competitorId),
  }))
}

export async function addNote(db: DB, user: PublicUser, projectId: number, note: string, opportunityId: number | null = null) {
  const p = await loadProject(db, user, projectId)
  const text = String(note ?? '').trim()
  if (!text) throw new ValidationError('Write a note first')
  if (text.length > 2000) throw new ValidationError('Note is too long')
  if (opportunityId) {
    const [o] = await db.select({ id: opportunities.id }).from(opportunities).where(and(eq(opportunities.id, opportunityId), eq(opportunities.projectId, p.id)))
    if (!o) throw new ValidationError('That opportunity is not on this project')
  }
  await db.insert(activity).values({ projectId: p.id, opportunityId, userId: user.id, note: text, isNote: true })
}

/** Every contact of every company on the project (account, consultant, PMC, EPC, and its opportunities' applicators and distributors). */
export async function getProjectContacts(db: DB, user: PublicUser, projectId: number) {
  const p = await loadProject(db, user, projectId)
  const opps = await db.select({ applicatorId: opportunities.applicatorId, distributorId: opportunities.distributorId })
    .from(opportunities).where(eq(opportunities.projectId, p.id))
  const areaPAs = await db.select({ applicatorId: applicationAreas.applicatorId }).from(applicationAreas)
    .innerJoin(opportunities, eq(opportunities.id, applicationAreas.opportunityId)).where(eq(opportunities.projectId, p.id))
  const pcs = await db.select({ companyId: projectConsultants.companyId }).from(projectConsultants).where(eq(projectConsultants.projectId, p.id))
  const ids = [...new Set([p.accountId, p.epcId, ...pcs.map((c) => c.companyId), ...opps.flatMap((o) => [o.applicatorId, o.distributorId]), ...areaPAs.map((a) => a.applicatorId)]
    .filter((x): x is number => x != null))]
  if (!ids.length) return { project: { id: p.id, name: p.name }, companies: [] }
  const [list, people] = await Promise.all([
    db.select({ id: companies.id, kind: companies.kind, name: companies.name, city: companies.city }).from(companies).where(inArray(companies.id, ids)),
    db.select().from(contacts).where(inArray(contacts.companyId, ids)).orderBy(asc(contacts.name)),
  ])
  const order = Object.keys(COMPANY_KINDS)
  return {
    project: { id: p.id, name: p.name },
    companies: list.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name))
      .map((c) => ({ ...c, role: COMPANY_KINDS[c.kind as CompanyKind]?.one ?? c.kind, contacts: people.filter((x) => x.companyId === c.id) })),
  }
}

// ---------- opportunities ----------
export async function loadOpportunity(db: DB, user: PublicUser, id: number) {
  const [row] = await db.select({
    ...getTableColumns(opportunities), projectName: projects.name, ownerId: projects.ownerId, ownerName: users.name, projectMustWin: projects.mustWin, projectDropped: projects.dropped,
  }).from(opportunities).innerJoin(projects, eq(projects.id, opportunities.projectId)).innerJoin(users, eq(users.id, projects.ownerId))
    .where(and(eq(opportunities.id, Number(id)), scope(user)))
  if (!row) throw new NotFoundError('Opportunity not found')
  return row
}

async function checkOpportunity(db: DB, m: Masters, o: Record<string, any>, competitorIds?: number[]) {
  const status = m.get(o.salesStatusId)
  if (!status || status.kind !== 'salesStatus') throw new ValidationError('Sales status is not valid')
  await requireMaster(db, 'specStatus', o.specStatusId, 'Specification status')
  await requireCompany(db, 'applicator', o.applicatorId, 'Applicator (PA)')
  await requireCompany(db, 'distributor', o.distributorId, 'Distributor (PBA)')
  for (const c of competitorIds ?? []) {
    if (m.get(c)?.kind !== 'competitor') throw new ValidationError('A competitor is not valid')
  }
}

const yesFlag = (v: unknown) => v === true || v === 'true' || v === 'on' || v === '1' || v === 'yes'

/** At least one competitor, or "No competitor" (not both). */
function checkCompetitorChoice(competitorIds: number[], noCompetitor: boolean) {
  if (noCompetitor && competitorIds.length) throw new ValidationError('Either pick the competitors or tick “No competitor”, not both')
  if (!noCompetitor && !competitorIds.length) throw new ValidationError('Mark at least one competitor (or tick “No competitor”)')
}

const parseIds = (v: unknown): number[] | undefined => {
  if (v === undefined) return undefined
  const list = Array.isArray(v) ? v : String(v ?? '').split(',')
  return [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
}

export async function createOpportunity(db: DB, user: PublicUser, projectId: number, input: Record<string, unknown>) {
  const p = await loadProject(db, user, projectId)
  if (p.dropped) throw new ValidationError('This project is dropped. Restore it first to add an opportunity')
  const m = await masterMap(db)
  if (!input.salesStatusId) {
    const def = [...m.values()].find((x) => x.kind === 'salesStatus' && x.tag === 'open' && x.locked)
    input = { ...input, salesStatusId: def?.id }
  }
  const data = clean('opportunity', input)
  if (stageOf(m, data.salesStatusId) !== 'open') throw new ValidationError('A new opportunity starts in an open status')
  if (!data.expectedConv) throw new ValidationError('Expected conversion month is required')
  for (const k of ['outcomeMonth', 'lostReasonId', 'winReasonId', 'reason2Id', 'reason3Id', 'ourPosition', 'competitorPosition', 'closeRemarks', 'durationMonths', 'execStart', 'tripartite', 'techService', 'quotationValueL']) delete data[k]
  data.specHandled = !!data.specHandled
  const competitorIds = parseIds(input.competitorIds) ?? []
  data.noCompetitor = yesFlag(input.noCompetitor)
  checkCompetitorChoice(competitorIds, data.noCompetitor)
  await checkOpportunity(db, m, data, competitorIds)
  const id = await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    const [o] = await t.insert(opportunities).values({ ...data, projectId: p.id } as typeof opportunities.$inferInsert).returning({ id: opportunities.id })
    if (competitorIds.length) await t.insert(opportunityCompetitors).values(competitorIds.map((c) => ({ opportunityId: o.id, competitorId: c })))
    await log(t, p.id, user.id, `Opportunity “${data.name}” added (${m.get(data.salesStatusId)!.name})`, o.id)
    await t.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, p.id))
    return o.id
  })
  return { id }
}

type LoadedOpportunity = Awaited<ReturnType<typeof loadOpportunity>>
type Plan = Awaited<ReturnType<typeof planUpdate>>

/** Status fields: on a closed opportunity, changing any of these needs a reason. */
const STATUS_FIELDS = ['salesStatusId', 'outcomeMonth', 'lostReasonId', 'winReasonId', 'reason2Id', 'reason3Id', 'ourPosition',
  'againstCompetitorId', 'againstUnknown', 'competitorPosition', 'closeRemarks', 'expectedConv',
  'durationMonths', 'execStart', 'tripartite', 'techService', 'quotationValueL'] as const

/** Validates an update and works out what to save and log (nothing is written yet). */
async function planUpdate(db: DB, user: PublicUser, prev: LoadedOpportunity, m: Masters, input: Record<string, unknown>, today: Date) {
  const data = clean('opportunity', input, { partial: true })
  // "Won / lost against": a competitor id, or "unknown"
  if ('against' in input) {
    const a = String(input.against ?? '').trim()
    data.againstUnknown = a === 'unknown'
    data.againstCompetitorId = a && a !== 'unknown' ? Number(a) : null
  }
  const competitorIds = parseIds(input.competitorIds)
  if ('noCompetitor' in input || competitorIds !== undefined) data.noCompetitor = yesFlag(input.noCompetitor)
  const merged: Record<string, any> = { ...prev, ...data }
  if (competitorIds !== undefined) checkCompetitorChoice(competitorIds, !!merged.noCompetitor)
  // "No competitor": nobody to be won / lost against, so those answers are ignored
  if (merged.noCompetitor) for (const k of ['againstUnknown', 'againstCompetitorId', 'competitorPosition']) { delete data[k]; merged[k] = (prev as any)[k] }
  const marked = competitorIds ?? (await db.select({ c: opportunityCompetitors.competitorId }).from(opportunityCompetitors)
    .where(eq(opportunityCompetitors.opportunityId, prev.id))).map((r) => r.c)
  const before = stageOf(m, prev.salesStatusId)
  const after = stageOf(m, merged.salesStatusId)
  const same = (k: string) => String(data[k] ?? '') === String((prev as any)[k] ?? '')

  // A closed opportunity: its status (and closing details) can be changed by the owner or a manager, with a reason;
  // its other details only by a manager.
  const reason = String(input.changeReason ?? '').trim().slice(0, 1000)
  const statusTouched = STATUS_FIELDS.some((k) => k in data && !same(k))
  const detailsTouched = Object.keys(data).some((k) => !(STATUS_FIELDS as readonly string[]).includes(k) && !same(k)) || competitorIds !== undefined
  if (before !== 'open') {
    if (statusTouched && !reason) throw new ValidationError('Give a reason for changing a closed opportunity')
    if (detailsTouched && !isManager(user)) throw new ForbiddenError('This opportunity is closed; only a manager can edit its details')
  }
  if (merged.specHandled == null) merged.specHandled = false
  if (after === 'open') {
    if (!merged.expectedConv) throw new ValidationError('Expected conversion month is required while the opportunity is open')
    merged.outcomeMonth = ''; merged.lostReasonId = null; merged.closeRemarks = ''
  } else {
    if (!merged.outcomeMonth) merged.outcomeMonth = monthKey(today)
    if ((before !== after || ('outcomeMonth' in data && !same('outcomeMonth'))) && after !== 'dropped' && merged.outcomeMonth > monthKey(today))
      throw new ValidationError(`The ${after === 'won' ? 'won' : 'lost'} month can’t be later than this month`)
    if (after === 'lost') {
      if (!merged.lostReasonId) throw new ValidationError('Choose the main reason for the loss')
      const r = await requireMaster(db, 'lostReason', merged.lostReasonId, 'Lost reason')
      if (!reasonFits(r?.tag, 'loss')) throw new ValidationError(`“${r?.name}” is a win reason, not a loss reason`)
    } else merged.lostReasonId = null
    if (after === 'dropped' && !merged.closeRemarks) throw new ValidationError('Add a remark saying why the opportunity was dropped')
  }
  // Won or lost: MYK position, won / lost against (or "Not known") and the competitor's position are required;
  // the second and third reasons are optional and must suit the outcome.
  if (after === 'won' || after === 'lost') {
    const outcome = after === 'won' ? 'win' : 'loss'
    // The quotation value is asked when the opportunity is won or lost
    if (before !== after && !(Number(merged.quotationValueL) > 0)) throw new ValidationError('Give the quotation value (₹ L)')
    if (!(POSITIONS as readonly string[]).includes(merged.ourPosition)) throw new ValidationError('Choose the MYK position (L1, L2, … or Not known)')
    if (merged.noCompetitor) {
      // No competitor: nobody to be won / lost against
      merged.againstCompetitorId = null; merged.againstUnknown = false; merged.competitorPosition = ''
    } else {
      if (!merged.againstUnknown) {
        if (!merged.againstCompetitorId) throw new ValidationError(`Choose the competitor it was ${after} against (or Not known)`)
        if (m.get(merged.againstCompetitorId)?.kind !== 'competitor') throw new ValidationError('The competitor it was won / lost against is not valid')
        if ('againstCompetitorId' in data && !marked.includes(merged.againstCompetitorId)) throw new ValidationError('Pick one of the competitors marked on this opportunity')
      } else merged.againstCompetitorId = null
      if (!(POSITIONS as readonly string[]).includes(merged.competitorPosition)) throw new ValidationError('Choose the competitor’s position (L1, L2, … or Not known)')
    }
    const main = after === 'won' ? merged.winReasonId : merged.lostReasonId
    for (const [k, label] of [['reason2Id', 'Second reason'], ['reason3Id', 'Third reason']] as const) {
      if (!merged[k]) { merged[k] = null; continue }
      const r = await requireMaster(db, 'lostReason', merged[k], label)
      if (!reasonFits(r?.tag, outcome)) throw new ValidationError(`${label}: “${r?.name}” is not a ${outcome} reason`)
      if (merged[k] === main) throw new ValidationError(`${label} is the same as the main reason`)
    }
    if (merged.reason2Id && merged.reason2Id === merged.reason3Id) throw new ValidationError('The second and third reasons are the same')
    if (!merged.reason2Id && merged.reason3Id) { merged.reason2Id = merged.reason3Id; merged.reason3Id = null }
  } else {
    merged.reason2Id = null; merged.reason3Id = null; merged.ourPosition = ''; merged.againstCompetitorId = null
    merged.againstUnknown = false; merged.competitorPosition = ''
  }
  // Won: duration, execution start and the warranty / technical service answers are required.
  // A tripartite warranty always includes technical service.
  if (after === 'won') {
    if (!merged.winReasonId) throw new ValidationError('Choose the main reason for the win')
    const r = await requireMaster(db, 'lostReason', merged.winReasonId, 'Win reason')
    if (!reasonFits(r?.tag, 'win')) throw new ValidationError(`“${r?.name}” is a loss reason, not a win reason`)
    if (!(Number(merged.durationMonths) > 0)) throw new ValidationError('Give the duration in months')
    if (!merged.execStart) throw new ValidationError('Give the execution start month')
    if (merged.tripartite == null) throw new ValidationError('Say whether a tripartite warranty is required')
    if (merged.tripartite) merged.techService = true
    if (merged.techService == null) throw new ValidationError('Say whether technical service is required')
  } else {
    merged.durationMonths = null; merged.execStart = ''; merged.tripartite = null; merged.techService = null; merged.winReasonId = null
  }
  await checkOpportunity(db, m, merged, competitorIds)

  const set = {
    name: merged.name, salesStatusId: merged.salesStatusId, expectedConv: merged.expectedConv, specStatusId: merged.specStatusId,
    applicatorId: merged.applicatorId, distributorId: merged.distributorId, remarks: merged.remarks, specHandled: !!merged.specHandled, noCompetitor: !!merged.noCompetitor,
    outcomeMonth: merged.outcomeMonth, lostReasonId: merged.lostReasonId, winReasonId: merged.winReasonId, closeRemarks: merged.closeRemarks,
    reason2Id: merged.reason2Id, reason3Id: merged.reason3Id, ourPosition: merged.ourPosition ?? '',
    againstCompetitorId: merged.againstCompetitorId, againstUnknown: !!merged.againstUnknown, competitorPosition: merged.competitorPosition ?? '',
    quotationValueL: merged.quotationValueL ?? null,
    durationMonths: merged.durationMonths, execStart: merged.execStart, tripartite: merged.tripartite, techService: merged.techService,
    // The value at award is fixed when the opportunity becomes Won (winOpportunity overrides it with the awarded value).
    wonValueL: after !== 'won' ? null : before === 'won' ? prev.wonValueL : (await opportunityValues(db, [prev.id])).get(prev.id)!.valueL,
    updatedAt: new Date(),
  }
  const yn = (v: boolean | null) => (v ? 'yes' : 'no')
  const wonDetails = after === 'won'
    ? ` (reason: ${m.get(merged.winReasonId)?.name}, duration ${merged.durationMonths} months, start ${merged.execStart}, tripartite warranty ${yn(merged.tripartite)}, technical service ${yn(merged.techService)})` : ''
  const logs: string[] = []
  const why = reason ? `. Why: ${reason}` : ''
  if (merged.salesStatusId !== prev.salesStatusId) {
    const vs = after === 'won' || after === 'lost'
      ? `; MYK ${merged.ourPosition}, ${merged.noCompetitor ? 'no competitor' : `${after} against ${merged.againstUnknown ? 'not known' : m.get(merged.againstCompetitorId)?.name} (${merged.competitorPosition})`}` : ''
    const extra = (after === 'lost' ? ` (reason: ${m.get(merged.lostReasonId)?.name})` : after === 'dropped' ? ` (${merged.closeRemarks})` : wonDetails) + vs
    const verb = before !== 'open' && after === 'open' ? 'Reopened' : 'Status changed'
    logs.push(`${verb}: ${m.get(prev.salesStatusId)?.name} → ${m.get(merged.salesStatusId)?.name}${extra}${why}`)
  } else if (before !== 'open' && statusTouched) {
    logs.push(`${STAGE_NAME[after]} details changed${wonDetails}${why}`)
  }
  if (merged.expectedConv !== prev.expectedConv && after === 'open' && prev.expectedConv) {
    logs.push(`Expected conversion moved ${prev.expectedConv} → ${merged.expectedConv}`)
  }
  return { set, competitorIds, logs, before, after }
}

/** Writes a planned update (inside the caller's transaction). */
async function applyUpdate(t: DB, user: PublicUser, prev: LoadedOpportunity, plan: Plan, extraLogs: string[] = []) {
  const statusMoved = plan.set.salesStatusId != null && plan.set.salesStatusId !== prev.salesStatusId
  await t.update(opportunities).set(statusMoved ? { ...plan.set, statusChanged: true } : plan.set).where(eq(opportunities.id, prev.id))
  if (plan.competitorIds) {
    await t.delete(opportunityCompetitors).where(eq(opportunityCompetitors.opportunityId, prev.id))
    if (plan.competitorIds.length) await t.insert(opportunityCompetitors).values(plan.competitorIds.map((c) => ({ opportunityId: prev.id, competitorId: c })))
  }
  for (const note of [...plan.logs, ...extraLogs]) await log(t, prev.projectId, user.id, note, prev.id)
  await t.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, prev.projectId))
}

/** Must-win only applies while the project has an open opportunity. */
async function dropMustWinIfClosed(t: DB, user: PublicUser, prev: LoadedOpportunity, m: Masters) {
  if (prev.projectMustWin && !(await openOpportunityCount(t, prev.projectId, m))) {
    await t.update(projects).set({ mustWin: false }).where(eq(projects.id, prev.projectId))
    await log(t, prev.projectId, user.id, 'Removed from the must-win list (no open opportunity left)')
  }
}

export async function updateOpportunity(db: DB, user: PublicUser, id: number, input: Record<string, unknown>, today = new Date()) {
  const prev = await loadOpportunity(db, user, id)
  const m = await masterMap(db)
  const plan = await planUpdate(db, user, prev, m, input, today)
  if (prev.projectDropped && plan.after === 'open' && plan.before !== 'open') throw new ValidationError('This project is dropped. Restore it first to reopen an opportunity')
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    await applyUpdate(t, user, prev, plan)
    if (plan.after !== 'open') await dropMustWinIfClosed(t, user, prev, m)
  })
  return { id: prev.id }
}

export type BalanceChoice = 'open' | 'lost' | 'discard'
export interface WinInput {
  input: Record<string, unknown>
  areas: { areaId: number; qty: number; unitId: number; applicatorId?: number | null; srcAreaId?: number | null; lines: { productId: number; consumption: number; rate: number | null; srcLineId?: number | null }[] }[]
  balance?: BalanceChoice | null
  balanceConv?: string | null
}

/**
 * Marks an opportunity WON with the awarded quantities (which may differ from the quoted ones).
 * If less was awarded, the rest is either kept open as a new "– balance" opportunity, marked lost
 * as a new opportunity (reason: Partial award), or discarded (only noted in the activity log).
 */
export async function winOpportunity(db: DB, user: PublicUser, id: number, w: WinInput, today = new Date()) {
  const prev = await loadOpportunity(db, user, id)
  const m = await masterMap(db)
  const plan = await planUpdate(db, user, prev, m, w.input, today)
  if (plan.after !== 'won') throw new ValidationError('Choose a Won status')
  if (plan.before === 'won') throw new ValidationError('This opportunity is already won')

  const original = (await getOpportunity(db, user, prev.id)).areas
  const ownAreaIds = new Set(original.map((a) => a.id))
  const ownLineIds = new Set(original.flatMap((a) => a.lines.map((l) => l.id)))
  const awarded = await resolveAreas(db, m, w.areas.map((a) => ({
    ...a, srcAreaId: a.srcAreaId && ownAreaIds.has(a.srcAreaId) ? a.srcAreaId : null,
    lines: a.lines.map((l) => ({ ...l, srcLineId: l.srcLineId && ownLineIds.has(l.srcLineId) ? l.srcLineId : null })),
  })))
  if (!awarded.length) throw new ValidationError('Add at least one application area with the awarded quantities')
  const balance = balanceOf(original, awarded)
  const originalValue = areasValueL(original)
  const wonValue = areasValueL(awarded)
  const balanceValue = areasValueL(balance)
  const choice = balance.length ? w.balance : null
  if (balance.length && !choice) throw new ValidationError('Less was awarded than quoted: choose what happens to the rest')
  if (choice === 'open' && !(w.balanceConv && MONTH.test(w.balanceConv))) throw new ValidationError('Give the expected conversion month for the balance')

  plan.set.wonValueL = wonValue
  const outcomeMonth = plan.set.outcomeMonth
  const balanceName = `${prev.name} – balance`.slice(0, 120)
  const summary = `Awarded ${fmtL(wonValue)} of ${fmtL(originalValue)} quoted`
  const extra = !balance.length
    ? (Math.abs(wonValue - originalValue) > 0.005 ? [summary] : [])
    : choice === 'open' ? [`${summary}. The rest (${fmtL(balanceValue)}) stays open as “${balanceName}”`]
      : choice === 'lost' ? [`${summary}. The rest (${fmtL(balanceValue)}) is lost as “${balanceName}” (${PARTIAL_AWARD})`]
        : [`${summary}. The rest (${fmtL(balanceValue)}) was discarded`]

  const newId = await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    await writeAreas(t, prev.id, awarded)
    await applyUpdate(t, user, prev, plan, extra)
    let created: number | null = null
    if (choice === 'open' || choice === 'lost') {
      const statuses = [...m.values()].filter((x) => x.kind === 'salesStatus')
      const status = choice === 'open'
        ? statuses.find((x) => x.tag === 'open' && x.locked) ?? statuses.find((x) => x.tag === 'open')
        : statuses.find((x) => x.tag === 'lost' && x.locked) ?? statuses.find((x) => x.tag === 'lost')
      const reason = [...m.values()].find((x) => x.kind === 'lostReason' && x.name.toLowerCase() === PARTIAL_AWARD.toLowerCase())
      if (!status || (choice === 'lost' && !reason)) throw new ValidationError('The sales status or lost reason masters are missing an entry')
      const comps = await t.select().from(opportunityCompetitors).where(eq(opportunityCompetitors.opportunityId, prev.id))
      const [o] = await t.insert(opportunities).values({
        projectId: prev.projectId, name: balanceName, salesStatusId: status.id, specStatusId: prev.specStatusId,
        applicatorId: prev.applicatorId, distributorId: prev.distributorId, specHandled: prev.specHandled, balanceOfId: prev.id, noCompetitor: prev.noCompetitor,
        ...(choice === 'open'
          ? { expectedConv: w.balanceConv! }
          : { expectedConv: prev.expectedConv, outcomeMonth, lostReasonId: reason!.id, statusChanged: true, closeRemarks: `Rest of “${prev.name}” after a partial award`,
              ourPosition: 'Not known', againstUnknown: true, competitorPosition: 'Not known' }),
      }).returning({ id: opportunities.id })
      if (comps.length) await t.insert(opportunityCompetitors).values(comps.map((c) => ({ opportunityId: o.id, competitorId: c.competitorId })))
      await writeAreas(t, o.id, balance)
      await log(t, prev.projectId, user.id, `Balance of “${prev.name}” after a partial award: ${fmtL(balanceValue)}, ${choice === 'open' ? 'kept open' : `lost (${PARTIAL_AWARD})`}`, o.id)
      created = o.id
    }
    if (choice !== 'open') await dropMustWinIfClosed(t, user, prev, m)
    return created
  })
  return { id: prev.id, balanceId: newId, wonValue, balanceValue }
}

export async function deleteOpportunity(db: DB, user: PublicUser, id: number, confirmName?: string) {
  const o = await loadOpportunity(db, user, id)
  const m = await masterMap(db)
  if (!canDeleteOpp(stageOf(m, o.salesStatusId), o.statusChanged)) {
    adminConfirm(user, o.name, confirmName, 'This opportunity’s status has changed, so it can’t be deleted. Mark it Dropped instead.')
  }
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    await t.update(opportunities).set({ splitFromId: null }).where(eq(opportunities.splitFromId, o.id))
    await t.update(opportunities).set({ balanceOfId: null }).where(eq(opportunities.balanceOfId, o.id))
    await t.delete(opportunities).where(eq(opportunities.id, o.id))
    await log(t, o.projectId, user.id, `Opportunity “${o.name}” deleted`)
    if (o.projectMustWin && !(await openOpportunityCount(t, o.projectId, m))) {
      await t.update(projects).set({ mustWin: false }).where(eq(projects.id, o.projectId))
      await log(t, o.projectId, user.id, 'Removed from the must-win list (no open opportunity left)')
    }
  })
  return { projectId: o.projectId }
}

export async function getOpportunity(db: DB, user: PublicUser, id: number) {
  const o = await loadOpportunity(db, user, id)
  const m = await masterMap(db)
  const [areas, lines, comps] = await Promise.all([
    db.select().from(applicationAreas).where(eq(applicationAreas.opportunityId, o.id)).orderBy(asc(applicationAreas.sortOrder), asc(applicationAreas.id)),
    db.select({ ...getTableColumns(productLines) }).from(productLines)
      .innerJoin(applicationAreas, eq(applicationAreas.id, productLines.applicationAreaId))
      .where(eq(applicationAreas.opportunityId, o.id)).orderBy(asc(productLines.sortOrder), asc(productLines.id)),
    db.select({ competitorId: opportunityCompetitors.competitorId }).from(opportunityCompetitors).where(eq(opportunityCompetitors.opportunityId, o.id)),
  ])
  const notes = await db.select({ id: activity.id, at: activity.at, note: activity.note, userName: users.name })
    .from(activity).leftJoin(users, eq(users.id, activity.userId))
    .where(eq(activity.opportunityId, o.id)).orderBy(desc(activity.at), desc(activity.id))
  const partnerIds = [...new Set([o.applicatorId, o.distributorId, ...areas.map((a) => a.applicatorId)].filter((x): x is number => x != null))]
  const partners = partnerIds.length ? await db.select({ id: companies.id, name: companies.name }).from(companies).where(inArray(companies.id, partnerIds)) : []
  const partnerName = (cid: number | null) => partners.find((c) => c.id === cid)?.name ?? ''
  const withLines = areas.map((a) => ({ ...a, lines: lines.filter((l) => l.applicationAreaId === a.id) }))
  const valueL = withLines.reduce((s, a) => s + a.lines.reduce((x, l) => x + lineValueL(a.qty, l.consumption, l.rate, l.packSize), 0), 0)
  // Value handled by each applicator (an area without its own applicator uses the opportunity's).
  const split = new Map<number | null, number>()
  for (const a of withLines) {
    const who = a.applicatorId ?? o.applicatorId ?? null
    split.set(who, (split.get(who) ?? 0) + a.lines.reduce((x, l) => x + lineValueL(a.qty, l.consumption, l.rate, l.packSize), 0))
  }
  const probability = (await probabilities(db, m, [o])).get(o.id) ?? null
  const related = await db.select({ id: opportunities.id, name: opportunities.name }).from(opportunities)
    .where(or(eq(opportunities.splitFromId, o.id), o.splitFromId ? eq(opportunities.id, o.splitFromId) : sql`false`))
  const splitFromName = related.find((r) => r.id === o.splitFromId)?.name ?? null
  const splitInto = related.filter((r) => r.id !== o.splitFromId)
  const applicatorSplit = [...split.entries()].map(([id, v]) => ({ id, name: id ? partnerName(id) : '', valueL: v }))
  return { ...o, canDelete: canDeleteOpp(stageOf(m, o.salesStatusId), o.statusChanged), stage: stageOf(m, o.salesStatusId), competitorIds: comps.map((c) => c.competitorId), areas: withLines, valueL, activity: notes, applicatorSplit, probability, splitFromName, splitInto,
    applicatorName: partnerName(o.applicatorId), distributorName: partnerName(o.distributorId) }
}
export type OpportunityDetail = Awaited<ReturnType<typeof getOpportunity>>

export interface AreaInput { areaId: number; qty: number; unitId: number; applicatorId?: number | null; lines: { productId: number; consumption: number; rate: number | null }[] }

/** Replaces all application areas and product lines of an open opportunity. */
type ResolvedArea<T extends AreaInput> = Omit<T, 'lines'> & { lines: (T['lines'][number] & { rate: number; packSize: number })[] }

/** Validates application areas and fills in each line's rate from the product master when it was left blank. */
async function resolveAreas<T extends AreaInput>(db: DB, m: Masters, areas: T[]): Promise<ResolvedArea<T>[]> {
  if (areas.length > 100) throw new ValidationError('Too many application areas')
  const productIds = [...new Set(areas.flatMap((a) => a.lines.map((l) => l.productId)))]
  const productRows = productIds.length ? await db.select().from(products).where(inArray(products.id, productIds)) : []
  return areas.map((a, i) => {
    const n = `Application area ${i + 1}`
    if (m.get(a.areaId)?.kind !== 'applicationArea') throw new ValidationError(`${n}: choose the area of application`)
    if (!(a.qty > 0)) throw new ValidationError(`${n}: quantity must be more than 0`)
    const unit = m.get(a.unitId)
    if (unit?.kind !== 'unit' || unit.tag === 'product') throw new ValidationError(`${n}: choose an area unit`)
    if (a.lines.length > 50) throw new ValidationError(`${n}: too many products`)
    return {
      ...a, applicatorId: null, // one applicator per opportunity: a different applicator's part is split off
      lines: a.lines.map((l, j) => {
        const p = productRows.find((x) => x.id === l.productId)
        if (!p) throw new ValidationError(`${n}, product ${j + 1}: choose a product`)
        if (!p.approved) throw new ValidationError(`${n}: ${p.name} is waiting for an admin's approval and can't be used yet`)
        if (!(l.consumption > 0)) throw new ValidationError(`${n}, ${p.name}: consumption must be more than 0`)
        if (l.rate != null && !(l.rate >= 0)) throw new ValidationError(`${n}, ${p.name}: rate cannot be negative`)
        return { ...l, rate: l.rate ?? p.rate, packSize: p.packSize > 0 ? p.packSize : 1 }
      }),
    }
  })
}

/** Replaces an opportunity's application areas and product lines (inside the caller's transaction). */
async function writeAreas(t: DB, opportunityId: number, areas: { areaId: number; qty: number; unitId: number; applicatorId?: number | null; lines: { productId: number; consumption: number; rate: number; packSize?: number }[] }[]) {
  await t.delete(applicationAreas).where(eq(applicationAreas.opportunityId, opportunityId))
  for (const [i, a] of areas.entries()) {
    const [row] = await t.insert(applicationAreas).values({ opportunityId, areaId: a.areaId, qty: a.qty, unitId: a.unitId, applicatorId: a.applicatorId ?? null, sortOrder: i })
      .returning({ id: applicationAreas.id })
    if (a.lines.length) {
      await t.insert(productLines).values(a.lines.map((l, j) => ({
        applicationAreaId: row.id, productId: l.productId, consumption: l.consumption, rate: l.rate, packSize: l.packSize ?? 1, sortOrder: j,
      })))
    }
  }
}

/**
 * Replaces all application areas and product lines of an opportunity. Open ones change freely; a won one's scope
 * can still change (the value may go up or down) but needs a reason, which is logged. Lost / dropped ones are locked.
 */
export async function saveAreas(db: DB, user: PublicUser, opportunityId: number, areas: AreaInput[], changeReason = '') {
  const o = await loadOpportunity(db, user, opportunityId)
  const m = await masterMap(db)
  const stage = stageOf(m, o.salesStatusId)
  if (stage === 'lost' || stage === 'dropped') throw new ValidationError(`This opportunity is ${stage}; its application areas can’t be changed`)
  const reason = String(changeReason ?? '').trim().slice(0, 1000)
  if (stage === 'won' && !reason) throw new ValidationError('Give a reason for changing the scope of a won opportunity')
  const resolved = await resolveAreas(db, m, areas)
  const before = (await opportunityValues(db, [o.id])).get(o.id)!.valueL
  const after = areasValueL(resolved)
  await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    await writeAreas(t, o.id, resolved)
    if (stage === 'won') await log(t, o.projectId, user.id, `Won scope changed ${fmtL(before)} → ${fmtL(after)}. Why: ${reason}`, o.id)
    else if (Math.abs(before - after) > 0.005) await log(t, o.projectId, user.id, `Material value ${fmtL(before)} → ${fmtL(after)}`, o.id)
    await t.update(opportunities).set({ updatedAt: new Date() }).where(eq(opportunities.id, o.id))
    await t.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, o.projectId))
  })
  return getOpportunity(db, user, o.id)
}

// ---------- split between applicators ----------
// One opportunity = one applicator. "Split" gives part of the scope to another applicator as a separate opportunity
// ("<name> – <applicator>") under the same project, with the same products, consumptions, rates, competitors,
// specification and distributor. A won one stays won: its won value and quotation value are divided in proportion.
export interface SplitInput { applicatorId: number; parts: { srcAreaId: number; qty: number }[]; reason?: string }

const withApplicator = (name: string, applicator: string) => {
  const base = name.trim()
  if (!applicator || base.toLowerCase().endsWith(`– ${applicator}`.toLowerCase())) return base.slice(0, 120)
  return `${base} – ${applicator}`.slice(0, 120)
}

/** The split itself (inside the caller's transaction); access, stage and input are checked by the caller. */
async function splitCore(t: DB, o: Opportunity, areas: { id: number; qty: number; lines: { consumption: number; rate: number; packSize: number; productId: number; skuCheck: boolean }[] }[],
  applicatorId: number, parts: Map<number, number>, userId: number, reason: string, m: Masters) {
  const names = new Map((await t.select({ id: companies.id, name: companies.name }).from(companies)
    .where(inArray(companies.id, [applicatorId, ...(o.applicatorId ? [o.applicatorId] : [])]))).map((c) => [c.id, c.name]))
  const total = areasValueL(areas)
  const moved = areasValueL(areas.filter((a) => parts.has(a.id)).map((a) => ({ ...a, qty: parts.get(a.id)! })))
  const share = total > 0 ? moved / total : 0
  const won = stageOf(m, o.salesStatusId) === 'won'
  const part = (v: number | null) => (v == null ? null : Number((v * share).toFixed(4)))
  const rest = (v: number | null) => (v == null ? null : Number((v - (part(v) ?? 0)).toFixed(4)))
  const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = o
  const ownSuffix = o.applicatorId ? ` – ${names.get(o.applicatorId) ?? ''}` : null
  const base = ownSuffix && o.name.toLowerCase().endsWith(ownSuffix.toLowerCase()) ? o.name.slice(0, -ownSuffix.length) : o.name
  const newName = withApplicator(base, names.get(applicatorId) ?? '')
  const [n] = await t.insert(opportunities).values({
    ...copy, name: newName, applicatorId, splitFromId: o.id, balanceOfId: null, oihStatus: 'active', oihReason: '', statusChanged: won,
    wonValueL: won ? part(o.wonValueL) : null, quotationValueL: part(o.quotationValueL),
  }).returning({ id: opportunities.id })
  const origName = o.applicatorId ? withApplicator(o.name, names.get(o.applicatorId) ?? '') : o.name
  await t.update(opportunities).set({
    name: origName, updatedAt: new Date(),
    ...(won ? { wonValueL: rest(o.wonValueL) } : {}), quotationValueL: rest(o.quotationValueL),
  }).where(eq(opportunities.id, o.id))
  const comps = await t.select().from(opportunityCompetitors).where(eq(opportunityCompetitors.opportunityId, o.id))
  if (comps.length) await t.insert(opportunityCompetitors).values(comps.map((c) => ({ opportunityId: n.id, competitorId: c.competitorId })))
  for (const a of areas) {
    const q = parts.get(a.id)
    if (q == null) continue
    if (q >= a.qty - 1e-9) { // the whole area moves, with its product lines
      await t.update(applicationAreas).set({ opportunityId: n.id, applicatorId: null }).where(eq(applicationAreas.id, a.id))
      continue
    }
    await t.update(applicationAreas).set({ qty: Number((a.qty - q).toFixed(6)) }).where(eq(applicationAreas.id, a.id))
    const [src] = await t.select().from(applicationAreas).where(eq(applicationAreas.id, a.id))
    const [row] = await t.insert(applicationAreas).values({ opportunityId: n.id, areaId: src.areaId, qty: q, unitId: src.unitId, sortOrder: src.sortOrder })
      .returning({ id: applicationAreas.id })
    if (a.lines.length) await t.insert(productLines).values(a.lines.map((l, j) => ({
      applicationAreaId: row.id, productId: l.productId, consumption: l.consumption, rate: l.rate, packSize: l.packSize, skuCheck: l.skuCheck, sortOrder: j,
    })))
  }
  const why = reason ? ` Why: ${reason}` : ''
  await log(t, o.projectId, userId, `Split: ${fmtL(moved)} of ${fmtL(total)} given to ${names.get(applicatorId) ?? 'another applicator'} as “${newName}”.${why}`, o.id)
  await log(t, o.projectId, userId, `Split from “${origName}”: ${fmtL(moved)}${won ? ` (won value ${fmtL(part(o.wonValueL) ?? 0)})` : ''}.${why}`, n.id)
  await t.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, o.projectId))
  return n.id
}

export async function splitOpportunity(db: DB, user: PublicUser, id: number, s: SplitInput) {
  const o = await loadOpportunity(db, user, id)
  const m = await masterMap(db)
  const stage = stageOf(m, o.salesStatusId)
  if (stage === 'lost' || stage === 'dropped') throw new ValidationError(`This opportunity is ${stage}; it can’t be split`)
  const reason = String(s.reason ?? '').trim().slice(0, 1000)
  if (stage === 'won' && !reason) throw new ValidationError('Give a reason for splitting a won opportunity')
  await requireCompany(db, 'applicator', s.applicatorId, 'Applicator (PA)')
  if (s.applicatorId === o.applicatorId) throw new ValidationError('Choose a different applicator from this opportunity’s own')
  const { areas } = await getOpportunity(db, user, o.id)
  const parts = new Map<number, number>()
  for (const p of s.parts) {
    if (!(p.qty > 0)) continue
    const a = areas.find((x) => x.id === p.srcAreaId)
    if (!a) throw new ValidationError('An application area is not on this opportunity')
    if (p.qty > a.qty + 1e-9) throw new ValidationError(`${masterName(m, a.areaId)}: give at most ${a.qty} ${masterName(m, a.unitId)}`)
    parts.set(a.id, Math.min(p.qty, a.qty))
  }
  if (!parts.size) throw new ValidationError('Give a quantity for at least one application area')
  if (areas.every((a) => (parts.get(a.id) ?? 0) >= a.qty - 1e-9)) throw new ValidationError('Leave some scope on this opportunity (to give all of it to another applicator, change its applicator instead)')
  const { projectName: _p, ownerId: _o, ownerName: _n, projectMustWin: _w, projectDropped: _d, ...row } = o
  const newId = await db.transaction((tx) => splitCore(tx as unknown as DB, row as Opportunity, areas, s.applicatorId, parts, user.id, reason, m))
  return { id: o.id, newId }
}

// ---------- copy ----------
// A copy is a new open opportunity under the same project with the same scope (areas, products, consumptions, rates),
// specification and competitors, for another applicator and / or distributor. Nothing closed (won details, SPAs, billing) is copied.
export interface CopyInput { name: string; applicatorId?: number | null; distributorId?: number | null; expectedConv: string }

export async function copyOpportunity(db: DB, user: PublicUser, id: number, c: CopyInput) {
  const o = await loadOpportunity(db, user, id)
  const m = await masterMap(db)
  const name = String(c.name ?? '').trim().slice(0, 120)
  if (!name) throw new ValidationError('Opportunity name is required')
  if (!c.applicatorId && !c.distributorId) throw new ValidationError('Choose the applicator (PA) or the distributor (PBA) for the copy')
  if (!(c.expectedConv && MONTH.test(c.expectedConv))) throw new ValidationError('Expected conversion month is required')
  await requireCompany(db, 'applicator', c.applicatorId, 'Applicator (PA)')
  await requireCompany(db, 'distributor', c.distributorId, 'Distributor (PBA)')
  const status = [...m.values()].find((x) => x.kind === 'salesStatus' && x.tag === 'open' && x.locked) ?? [...m.values()].find((x) => x.kind === 'salesStatus' && x.tag === 'open')
  if (!status) throw new ValidationError('The sales status master has no open status')
  const { areas } = await getOpportunity(db, user, o.id)
  const comps = await db.select().from(opportunityCompetitors).where(eq(opportunityCompetitors.opportunityId, o.id))
  const newId = await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    const [n] = await t.insert(opportunities).values({
      projectId: o.projectId, name, salesStatusId: status.id, expectedConv: c.expectedConv, specStatusId: o.specStatusId,
      applicatorId: c.applicatorId ?? null, distributorId: c.distributorId ?? null, specHandled: o.specHandled, noCompetitor: o.noCompetitor, remarks: o.remarks,
    }).returning({ id: opportunities.id })
    if (comps.length) await t.insert(opportunityCompetitors).values(comps.map((x) => ({ opportunityId: n.id, competitorId: x.competitorId })))
    await writeAreas(t, n.id, areas.map((a) => ({ ...a, applicatorId: null })))
    await log(t, o.projectId, user.id, `Copied from “${o.name}” (${fmtL(areasValueL(areas))})`, n.id)
    await log(t, o.projectId, user.id, `Copied as “${name}”`, o.id)
    await t.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, o.projectId))
    return n.id
  })
  return { id: newId }
}

/**
 * One-time (Dec 2026): areas that named their own applicator inside an opportunity become separate opportunities.
 * Areas with no applicator, or the opportunity's own, stay. If none stay, the opportunity takes the first applicator instead.
 */
export async function separateAreaApplicators(db: DB) {
  const m = await masterMap(db)
  const flagged = await db.selectDistinct({ id: applicationAreas.opportunityId }).from(applicationAreas).where(isNotNull(applicationAreas.applicatorId))
  for (const { id } of flagged) {
    await db.transaction(async (tx) => {
      const t = tx as unknown as DB
      const [o] = await t.select().from(opportunities).where(eq(opportunities.id, id))
      const [p] = await t.select({ ownerId: projects.ownerId }).from(projects).where(eq(projects.id, o.projectId))
      const areas = await t.select().from(applicationAreas).where(eq(applicationAreas.opportunityId, id))
      const own = (a: typeof areas[number]) => a.applicatorId == null || a.applicatorId === o.applicatorId
      if (areas.every(own)) { await t.update(applicationAreas).set({ applicatorId: null }).where(eq(applicationAreas.opportunityId, id)); return }
      let current = o
      if (!areas.some(own)) { // nothing stays with the opportunity's applicator: it takes the first one
        const first = areas[0].applicatorId!
        await t.update(opportunities).set({ applicatorId: first }).where(eq(opportunities.id, id))
        current = { ...o, applicatorId: first }
      }
      const lines = await t.select().from(productLines).where(inArray(productLines.applicationAreaId, areas.map((a) => a.id)))
      const withLines = areas.map((a) => ({ ...a, lines: lines.filter((l) => l.applicationAreaId === a.id) }))
      const others = [...new Set(areas.map((a) => a.applicatorId).filter((x): x is number => x != null && x !== current.applicatorId))]
      for (const who of others) {
        const [fresh] = await t.select().from(opportunities).where(eq(opportunities.id, id))
        const live = (await t.select().from(applicationAreas).where(eq(applicationAreas.opportunityId, id))).map((a) => ({ ...a, lines: withLines.find((w) => w.id === a.id)?.lines ?? [] }))
        const parts = new Map(live.filter((a) => a.applicatorId === who).map((a) => [a.id, a.qty]))
        await splitCore(t, fresh, live, who, parts, p.ownerId, 'its areas had different applicators', m)
      }
      await t.update(applicationAreas).set({ applicatorId: null }).where(eq(applicationAreas.opportunityId, id))
    })
  }
}

/** Closed opportunities of one stage, for the Won and Lost orders lists. */
export async function listClosedOpportunities(db: DB, user: PublicUser, stage: 'won' | 'lost' | 'dropped', f: { owner?: number; from?: string; to?: string } = {}) {
  const m = await masterMap(db)
  const statusIds = [...m.values()].filter((x) => x.kind === 'salesStatus' && x.tag === stage).map((x) => x.id)
  if (!statusIds.length) return []
  const rows = await db.select({
    id: opportunities.id, name: opportunities.name, projectId: projects.id, projectName: projects.name, ownerName: users.name, updatedAt: opportunities.updatedAt,
    ownerCluster: users.cluster, accountName: companies.name, salesStatusId: opportunities.salesStatusId, outcomeMonth: opportunities.outcomeMonth,
    lostReasonId: opportunities.lostReasonId, winReasonId: opportunities.winReasonId, closeRemarks: opportunities.closeRemarks, specStatusId: opportunities.specStatusId,
    wonValueL: opportunities.wonValueL, applicatorId: opportunities.applicatorId, distributorId: opportunities.distributorId,
    ourPosition: opportunities.ourPosition, againstCompetitorId: opportunities.againstCompetitorId, againstUnknown: opportunities.againstUnknown,
    competitorPosition: opportunities.competitorPosition, quotationValueL: opportunities.quotationValueL,
  }).from(opportunities).innerJoin(projects, eq(projects.id, opportunities.projectId)).innerJoin(users, eq(users.id, projects.ownerId))
    .leftJoin(companies, eq(companies.id, projects.accountId))
    .where(and(scope(user), inArray(opportunities.salesStatusId, statusIds),
      f.owner && isManager(user) ? eq(projects.ownerId, f.owner) : undefined,
      f.from ? sql`${opportunities.outcomeMonth} >= ${f.from}` : undefined,
      f.to ? sql`${opportunities.outcomeMonth} <= ${f.to}` : undefined))
    .orderBy(desc(opportunities.updatedAt), desc(opportunities.id)) // the last edited first
  const values = await opportunityValues(db, rows.map((r) => r.id))
  const comps = rows.length ? await db.select().from(opportunityCompetitors).where(inArray(opportunityCompetitors.opportunityId, rows.map((r) => r.id))) : []
  const areaPAs = rows.length ? await db.select({ opportunityId: applicationAreas.opportunityId, applicatorId: applicationAreas.applicatorId })
    .from(applicationAreas).where(inArray(applicationAreas.opportunityId, rows.map((r) => r.id))) : []
  const partnerIds = [...new Set([...rows.flatMap((r) => [r.applicatorId, r.distributorId]), ...areaPAs.map((a) => a.applicatorId)].filter((x): x is number => x != null))]
  const partners = partnerIds.length ? await db.select({ id: companies.id, name: companies.name }).from(companies).where(inArray(companies.id, partnerIds)) : []
  const partnerName = (id: number | null) => (id ? partners.find((c) => c.id === id)?.name ?? '' : '')
  return rows.map((r) => ({
    ...r, valueL: values.get(r.id)!.valueL, productSegmentIds: [...values.get(r.id)!.segmentIds],
    competitorIds: comps.filter((c) => c.opportunityId === r.id).map((c) => c.competitorId),
    // Applicators actually on the opportunity: each area's own, else the opportunity's
    applicatorNames: [...new Set((areaPAs.some((a) => a.opportunityId === r.id)
      ? areaPAs.filter((a) => a.opportunityId === r.id).map((a) => a.applicatorId ?? r.applicatorId) : [r.applicatorId])
      .map((id) => partnerName(id)).filter(Boolean))],
    distributorName: partnerName(r.distributorId),
  }))
}

// ---------- CSV export ----------
/** One row per product line (a project without opportunities gets one row; opportunities without products are left out). */
export async function exportProjectsCsv(db: DB, user: PublicUser) {
  const m = await masterMap(db)
  const name = (id: number | null | undefined) => (id ? m.get(id)?.name ?? '' : '')
  const list = await listProjects(db, user, { dropped: 'all' })
  const ids = list.map((p) => p.id)
  const [companyRows, opps, comps, areas, lines, productRows, pcs] = await Promise.all([
    db.select({ id: companies.id, name: companies.name }).from(companies),
    ids.length ? db.select().from(opportunities).where(inArray(opportunities.projectId, ids)).orderBy(asc(opportunities.id)) : [],
    db.select().from(opportunityCompetitors),
    db.select().from(applicationAreas).orderBy(asc(applicationAreas.sortOrder)),
    db.select().from(productLines).orderBy(asc(productLines.sortOrder)),
    db.select().from(products),
    db.select().from(projectConsultants),
  ])
  const roles = [...m.values()].filter((x) => x.kind === 'consultantRole').sort((a, b) => a.sortOrder - b.sortOrder)
  const company = (id: number | null) => (id ? companyRows.find((c) => c.id === id)?.name ?? '' : '')
  const header = ['Project ID', 'Project', 'Owner', 'Cluster', 'Account', 'Project type', 'Project cost (Cr)', 'Project category',
    'Business segment', 'Sub-segment', ...roles.map((r) => r.name), 'EPC / Civil contractor', 'Project status', 'Location', 'City', 'State', 'Key contact',
    'Contact number', 'Must win', 'Opportunity', 'Sales status', 'Stage', 'Expected conversion', 'Handled by specifications', 'Specification status',
    'Competitors', 'Applicator (PA)', 'Distributor (PBA)', 'Won / lost month', 'Win / loss reason', 'Won value at award (₹ L)', 'Duration (months)', 'Execution start',
    'Tripartite warranty', 'Technical service', 'Application area', 'Area qty',
    'Area unit', 'Product', 'Product segment', 'Product family', 'Product unit', 'Consumption', 'Product qty', 'Rate (₹)', 'Value (₹ L)']
  const PA_COL = header.indexOf('Applicator (PA)')
  const out: unknown[][] = []
  for (const p of list) {
    const base = [p.id, p.name, p.ownerName, p.ownerCluster, p.accountName ?? '', name(p.projectTypeId), p.costCr, p.categoryName,
      name(p.businessSegmentId), name(p.subSegmentId),
      ...roles.map((r) => company(pcs.find((c) => c.projectId === p.id && c.roleId === r.id)?.companyId ?? null)), company(p.epcId),
      name(p.projectStatusId), p.location, p.city, p.state, p.contactName, p.contactPhone, p.mustWin ? 'Yes' : '']
    const pOpps = opps.filter((o) => o.projectId === p.id)
    if (!pOpps.length) { out.push(base); continue }
    for (const o of pOpps) {
      const yn = (v: boolean | null) => (v == null ? '' : v ? 'Yes' : 'No')
      const oBase = [...base, o.name, name(o.salesStatusId), stageOf(m, o.salesStatusId), o.expectedConv, yn(o.specHandled), name(o.specStatusId),
        o.noCompetitor ? 'No competitor' : comps.filter((c) => c.opportunityId === o.id).map((c) => name(c.competitorId)).join('; '),
        company(o.applicatorId), company(o.distributorId), o.outcomeMonth, name(o.winReasonId ?? o.lostReasonId),
        o.wonValueL != null ? +o.wonValueL.toFixed(4) : '', o.durationMonths ?? '', o.execStart, yn(o.tripartite), yn(o.techService)]
      // Only product lines are exported: an opportunity (or area) without products isn't in the file
      const oAreas = areas.filter((a) => a.opportunityId === o.id)
      for (const a of oAreas) {
        const aLines = lines.filter((l) => l.applicationAreaId === a.id)
        // The applicator column shows who does this area (its own applicator, else the opportunity's).
        const aBase = [...oBase.slice(0, PA_COL), company(a.applicatorId ?? o.applicatorId), ...oBase.slice(PA_COL + 1), name(a.areaId), a.qty, name(a.unitId)]
        if (!aLines.length) continue
        for (const l of aLines) {
          const prod = productRows.find((x) => x.id === l.productId)
          const fam = prod ? m.get(prod.familyId) : undefined
          out.push([...aBase, prod?.name ?? '', name(fam?.parentId), fam?.name ?? '', name(prod?.unitId), l.consumption,
            +lineQty(a.qty, l.consumption, l.packSize).toFixed(3), l.rate, +lineValueL(a.qty, l.consumption, l.rate, l.packSize).toFixed(4)])
        }
      }
    }
  }
  const esc = (v: unknown) => {
    let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v)
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s // keep spreadsheet apps from running formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '﻿' + [header, ...out].map((r) => r.map(esc).join(',')).join('\r\n')
}

// ---------- sales log (Excel): open opportunities, and won & lost ----------
const PROJECT_COLS = ['REGION', 'CLUSTER', 'STATE', 'CITY', 'SALES PERSON', 'CLIENT / ACCOUNT NAME',
  'PROJECT NAME', 'PROJECT TYPE', 'PROJECT COST (CRS)', 'PROJECT CATEGORY', 'BUSINESS SEGMENT', 'BUSINESS SUB-SEGMENT',
  'CONSULTANT / ARCHITECT', 'PMC', 'PROJECT STATUS', 'SPECIFICATION STATUS', 'MAKE LIST / MAJOR COMPETITORS', 'SALES STATUS',
  'EPC / CIVIL CONTRACTOR', 'PA / APPLICATOR NAME', 'PBA / DISTRIBUTOR NAME', 'PRODUCT SEGMENT', 'PRODUCT NAME', 'AREA OF APPLICATION',
  'QTY (AREA)', 'UNIT'] as const
export const OPEN_LOG_HEADER = ['SN', 'LOG MONTH', 'LOG YEAR', ...PROJECT_COLS, 'TOTAL MATERIAL VAL (LACS)', 'EXPECTED CONV MONTH', 'CONV YEAR',
  'WINNING PROBABLITY', 'REMARKS / ACTIVITY SO FAR', 'KEY CONTACT PERSON', 'CONTACT NUMBER'] as const
export const WON_LOST_HEADER = ['SN', 'WIN/LOSS MONTH', 'WIN/LOSS YEAR', ...PROJECT_COLS, 'TOTAL MATERIAL VALUE (LACS)', 'QUOTATION VAL (LACS)',
  'WON / LOST', 'MYK POSITION', 'WON / LOST AGAINST', 'COMPETITOR POSITION', 'MAIN REASON FOR WIN / LOSS', 'SECOND REASON FOR WIN / LOSS',
  'THIRD REASON FOR WIN / LOSS', 'REMARKS'] as const

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const splitMonth = (key: string | null | undefined): [string, number | ''] => {
  if (!key || !MONTH.test(key)) return ['', '']
  return [MON[Number(key.slice(5, 7)) - 1], Number(key.slice(0, 4))]
}
type Cell = string | number

/**
 * The sales log in the old spreadsheet's layout, one row per product line (an opportunity without products gets
 * one row), using the same filters as the Projects list:
 * - open: open opportunities, with expected conversion, win probability and the last 3 notes;
 * - wonLost: won and lost opportunities (not dropped), with quotation value (first row of each opportunity only),
 *   positions, who it was won / lost against and up to three reasons. Values are the current ones.
 */
export async function exportLogs(db: DB, user: PublicUser, f: ProjectFilters = {}) {
  const m = await masterMap(db)
  const name = (id: number | null | undefined) => (id ? m.get(id)?.name ?? '' : '')
  const list = await listProjects(db, user, { ...f, dropped: f.dropped || 'all' }) // won & lost include dropped projects
  const ids = list.map((p) => p.id)
  const all = ids.length ? await db.select().from(opportunities).where(inArray(opportunities.projectId, ids)).orderBy(asc(opportunities.id)) : []
  const opps = all.filter((o) => stageOf(m, o.salesStatusId) !== 'dropped')
  const oppIds = opps.map((o) => o.id)
  const [companyRows, comps, areas, productRows, pcs, notes] = await Promise.all([
    db.select({ id: companies.id, name: companies.name, city: companies.city, state: companies.state }).from(companies),
    oppIds.length ? db.select().from(opportunityCompetitors).where(inArray(opportunityCompetitors.opportunityId, oppIds)) : [],
    oppIds.length ? db.select().from(applicationAreas).where(inArray(applicationAreas.opportunityId, oppIds)).orderBy(asc(applicationAreas.sortOrder), asc(applicationAreas.id)) : [],
    db.select({ id: products.id, name: products.name, familyId: products.familyId }).from(products),
    ids.length ? db.select().from(projectConsultants).where(inArray(projectConsultants.projectId, ids)) : [],
    oppIds.length ? db.select({ opportunityId: activity.opportunityId, at: activity.at, note: activity.note }).from(activity)
      .where(and(inArray(activity.opportunityId, oppIds), eq(activity.isNote, true))).orderBy(desc(activity.at), desc(activity.id)) : [],
  ])
  const lines = areas.length ? await db.select().from(productLines).where(inArray(productLines.applicationAreaId, areas.map((a) => a.id)))
    .orderBy(asc(productLines.sortOrder), asc(productLines.id)) : []
  const probs = await probabilities(db, m, opps)
  const company = (id: number | null | undefined) => (id ? companyRows.find((c) => c.id === id) : undefined)
  const roleId = (n: string) => [...m.values()].find((x) => x.kind === 'consultantRole' && x.name.toLowerCase() === n.toLowerCase())?.id
  const architect = roleId('Architect'), pmc = roleId('Project management consultant')
  const consultant = (projectId: number, role: number | undefined) =>
    role ? company(pcs.find((c) => c.projectId === projectId && c.roleId === role)?.companyId)?.name ?? '' : ''
  const fmtDay = (d: Date | string) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

  // The project / opportunity columns shared by all three sheets (REGION … PBA / DISTRIBUTOR NAME)
  const baseCells = (p: (typeof list)[number], o: (typeof opps)[number], pa: string): Cell[] => {
    const account = company(p.accountId)
    return [
      p.ownerRegion, p.ownerCluster, p.state || '', p.city || '', p.ownerName,
      account?.name ?? '', p.name, name(p.projectTypeId), p.costCr, p.categoryName, name(p.businessSegmentId), name(p.subSegmentId),
      consultant(p.id, architect), consultant(p.id, pmc), name(p.projectStatusId), name(o.specStatusId),
      o.noCompetitor ? 'No competitor' : comps.filter((c) => c.opportunityId === o.id).map((c) => name(c.competitorId)).join('; '), name(o.salesStatusId),
      company(p.epcId)?.name ?? '', pa, company(o.distributorId)?.name ?? '',
    ]
  }
  const open: Cell[][] = [], wonLost: Cell[][] = []
  for (const p of list) {
    for (const o of opps.filter((x) => x.projectId === p.id)) {
      const stage = stageOf(m, o.salesStatusId)
      const projectCells = (pa: string, segment: Cell, product: Cell, area: Cell, qty: Cell, unit: Cell): Cell[] =>
        [...baseCells(p, o, pa), segment, product, area, qty, unit]
      // One entry per product line (or one empty one)
      const items: { pa: string; cells: Cell[]; value: number }[] = []
      for (const a of areas.filter((x) => x.opportunityId === o.id)) {
        const pa = company(a.applicatorId ?? o.applicatorId)?.name ?? ''
        for (const l of lines.filter((x) => x.applicationAreaId === a.id)) {
          const prod = productRows.find((x) => x.id === l.productId)
          items.push({ pa, value: +lineValueL(a.qty, l.consumption, l.rate, l.packSize).toFixed(4),
            cells: [name(m.get(prod?.familyId ?? 0)?.parentId), prod?.name ?? '', name(a.areaId), a.qty, name(a.unitId)] })
        }
      }
      if (!items.length) continue // an opportunity without products isn't in the log

      if (stage === 'open') {
        const [logMon, logYear] = splitMonth(monthKey(new Date(o.createdAt)))
        const [convMon, convYear] = splitMonth(o.expectedConv)
        const lastNotes = notes.filter((n) => n.opportunityId === o.id).slice(0, 3).map((n) => `${fmtDay(n.at)}: ${n.note}`)
        const remarks = [o.remarks, ...lastNotes].filter(Boolean).join('\n')
        const prob = probs.get(o.id)
        for (const it of items) {
          open.push([0, logMon, logYear, ...projectCells(it.pa, ...(it.cells as [Cell, Cell, Cell, Cell, Cell])), it.value, convMon, convYear,
            prob ? `${prob.level.pct}%` : '', remarks, p.contactName, p.contactPhone])
        }
      } else {
        const [mon, year] = splitMonth(o.outcomeMonth)
        const against = o.noCompetitor ? 'No competitor' : o.againstUnknown ? 'Not known' : name(o.againstCompetitorId)
        const main = stage === 'won' ? name(o.winReasonId) : name(o.lostReasonId)
        items.forEach((it, i) => {
          wonLost.push([0, mon, year, ...projectCells(it.pa, ...(it.cells as [Cell, Cell, Cell, Cell, Cell])), it.value,
            i === 0 && o.quotationValueL != null ? o.quotationValueL : '', stage === 'won' ? 'WON' : 'LOST', o.ourPosition, against,
            o.noCompetitor ? 'NA' : o.competitorPosition, main, name(o.reason2Id) || (main ? 'NA' : ''), name(o.reason3Id) || (main ? 'NA' : ''), [o.closeRemarks, o.remarks].filter(Boolean).join('\n')])
        })
      }
    }
  }
  open.forEach((r, i) => { r[0] = i + 1 })
  wonLost.forEach((r, i) => { r[0] = i + 1 })
  // Sheet 3: order in hand (won opportunities), PA = the applicators on the order's areas
  const oih = await exportOih(db, user, f, async (projectId, oppId) => {
    const p = list.find((x) => x.id === projectId)!, o = opps.find((x) => x.id === oppId)!
    const pas = [...new Set(areas.filter((a) => a.opportunityId === o.id).map((a) => company(a.applicatorId ?? o.applicatorId)?.name ?? '').filter(Boolean))]
    return baseCells(p, o, pas.join(', ') || company(o.applicatorId)?.name || '')
  })
  return { open: { header: [...OPEN_LOG_HEADER] as string[], rows: open }, wonLost: { header: [...WON_LOST_HEADER] as string[], rows: wonLost }, oih }
}

/** Just the open sheet (kept for callers that only need it). */
export async function exportOpenLog(db: DB, user: PublicUser, f: ProjectFilters = {}) {
  return (await exportLogs(db, user, f)).open
}
