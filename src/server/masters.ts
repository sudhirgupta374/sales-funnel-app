import '@tanstack/react-start/server-only'
// Masters: simple dropdown lists, the six company directories (with contacts), products, and the change history.
// Rules:
// - Admins maintain everything. Anyone can add companies (after a duplicate check) and add/edit contacts.
// - Nothing is deleted (except contacts, by admins); records are deactivated instead.
// - Every change is written to audit_log.
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { DB } from './db.ts'
import { applicationAreas, auditLog, companies, contacts, masterItems, opportunities, probabilityWeights, products, projects, users, type PublicUser } from './schema.ts'
import type { Weights } from '../lib/probability.ts'
import { clean } from './fields.ts'
import { NotFoundError, ValidationError } from './errors.ts'
import { isAdmin, requireRole } from './access.ts'
import { COMPANY_KINDS, MASTER_KINDS, masterCase, parentKind, type CompanyKind, type MasterKind, type MasterKindDef } from '../lib/masters.ts'
import { findSimilar } from '../lib/similar.ts'
import { tidyName } from '../lib/textcase.ts'

// ---------- change history ----------
type Entity = 'master' | 'company' | 'contact' | 'product' | 'weight'

function diff(prev: Record<string, unknown>, next: Record<string, unknown>) {
  const out: Record<string, [unknown, unknown]> = {}
  for (const [k, v] of Object.entries(next)) {
    const before = prev[k] ?? null
    const after = v ?? null
    if (String(before) !== String(after)) out[k] = [before, after]
  }
  return out
}

async function audit(db: DB, user: PublicUser, entity: Entity, entityId: number, label: string, action: string, changes: Record<string, unknown> = {}) {
  await db.insert(auditLog).values({
    entity, entityId, label, action, userId: user.id, changes: Object.keys(changes).length ? JSON.stringify(changes) : '',
  })
}

export async function listAudit(db: DB, user: PublicUser, limit = 300) {
  requireRole(user, 'admin')
  return db.select({
    id: auditLog.id, entity: auditLog.entity, entityId: auditLog.entityId, label: auditLog.label, action: auditLog.action,
    changes: auditLog.changes, at: auditLog.at, userName: users.name,
  }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId)).orderBy(desc(auditLog.at), desc(auditLog.id)).limit(limit)
}

const isUnique = (err: any) => err?.code === '23505' || err?.cause?.code === '23505' || /unique/i.test(String(err?.message ?? ''))

// ---------- simple masters ----------
export async function listMasters(db: DB) {
  return db.select().from(masterItems).orderBy(asc(masterItems.kind), asc(masterItems.sortOrder), asc(masterItems.id))
}

async function loadMaster(db: DB, id: number) {
  const [row] = await db.select().from(masterItems).where(eq(masterItems.id, id))
  if (!row) throw new NotFoundError('Master entry not found')
  return row
}

/** Checks that `id` is an entry of `kind` (inactive entries are allowed so existing records stay valid). */
export async function requireMaster(db: DB, kind: MasterKind, id: number | null | undefined, label: string) {
  if (id == null) return null
  const [row] = await db.select().from(masterItems).where(and(eq(masterItems.id, id), eq(masterItems.kind, kind)))
  if (!row) throw new ValidationError(`${label} is not valid`)
  return row
}

export async function saveMasterItem(db: DB, user: PublicUser, kind: string, id: number | null, input: Record<string, unknown>) {
  requireRole(user, 'admin')
  if (!(kind in MASTER_KINDS)) throw new ValidationError('Unknown master')
  const k = kind as MasterKind
  const def: MasterKindDef = MASTER_KINDS[k]
  const prev = id == null ? null : await loadMaster(db, id)
  if (prev && prev.kind !== k) throw new NotFoundError('Master entry not found')
  if (prev?.locked) throw new ValidationError(`“${prev.name}” is a fixed entry and can’t be changed`)

  const data = clean('masterItem', input, { partial: !!prev })
  const style = masterCase(k)
  if (style && typeof data.name === 'string') data.name = tidyName(data.name, style)
  const next: Record<string, any> = { ...(prev ?? {}), ...data }
  // Only the attributes this kind uses are kept.
  const parent = parentKind(def)
  if (parent) {
    if (!next.parentId && k === 'lostReason') { // a reason without a loss-analysis group counts under Others
      const [others] = await db.select({ id: masterItems.id }).from(masterItems).where(and(eq(masterItems.kind, 'lossGroup'), eq(masterItems.name, 'Others')))
      next.parentId = others?.id ?? null
    }
    if (!next.parentId) throw new ValidationError(`Choose the ${MASTER_KINDS[parent].one}`)
    await requireMaster(db, parent, next.parentId, MASTER_KINDS[parent].one)
  } else next.parentId = null
  if (k === 'salesStatus') next.tag = 'open' // new and editable statuses are always Open
  else if (def.tag) {
    if (!def.tag.options.some(([v]) => v === next.tag)) throw new ValidationError(`Choose ${def.tag.label.toLowerCase()}`)
  } else next.tag = ''
  if (def.unit) {
    const u = await requireMaster(db, 'unit', next.unitId, def.unit)
    if (u && u.tag === 'product') throw new ValidationError(`${def.unit}: choose an area unit`)
  } else next.unitId = null
  if (!def.flag) next.flag = false
  if (def.range) {
    if (next.minValue == null) throw new ValidationError('Give the “from” value of the range')
    if (next.maxValue != null && next.maxValue <= next.minValue) throw new ValidationError('“To” must be more than “from”')
  } else { next.minValue = null; next.maxValue = null }

  const values = { name: next.name, parentId: next.parentId, unitId: next.unitId ?? null, tag: next.tag ?? '', flag: !!next.flag, minValue: next.minValue ?? null, maxValue: next.maxValue ?? null }
  try {
    if (!prev) {
      const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${masterItems.sortOrder}), 0)::int` }).from(masterItems).where(eq(masterItems.kind, k))
      const [row] = await db.insert(masterItems).values({ ...values, kind: k, sortOrder: max + 1 }).returning()
      await audit(db, user, 'master', row.id, `${def.one}: ${row.name}`, 'created', values)
      return row
    }
    const changes = diff(prev, values)
    if (!Object.keys(changes).length) return prev
    const [row] = await db.update(masterItems).set({ ...values, updatedAt: new Date() }).where(eq(masterItems.id, prev.id)).returning()
    // Companies keep these as names: a rename follows through to them
    if (row.name !== prev.name) {
      const follow: Record<string, ('accountType' | 'coverage' | 'focusedSector' | 'headOffice' | 'regionalOffice')[]> =
        { accountType: ['accountType'], coverage: ['coverage'], focusedSector: ['focusedSector'], city: ['headOffice', 'regionalOffice'] }
      for (const f of follow[k] ?? []) await db.update(companies).set({ [f]: row.name }).where(sql`lower(${companies[f]}) = lower(${prev.name})`)
    }
    await audit(db, user, 'master', row.id, `${def.one}: ${row.name}`, 'updated', changes)
    return row
  } catch (err) {
    if (isUnique(err)) throw new ValidationError(`“${values.name}” already exists`)
    throw err
  }
}

export async function setMasterActive(db: DB, user: PublicUser, id: number, active: boolean) {
  requireRole(user, 'admin')
  const prev = await loadMaster(db, id)
  if (prev.locked) throw new ValidationError(`“${prev.name}” is a fixed entry and can’t be deactivated`)
  if (prev.active === active) return prev
  const [row] = await db.update(masterItems).set({ active, updatedAt: new Date() }).where(eq(masterItems.id, id)).returning()
  await audit(db, user, 'master', id, `${MASTER_KINDS[prev.kind as MasterKind]?.one ?? prev.kind}: ${prev.name}`, active ? 'reactivated' : 'deactivated')
  return row
}

// ---------- companies & contacts ----------
const companyCols = {
  id: companies.id, code: companies.code, kind: companies.kind, name: companies.name, city: companies.city, state: companies.state,
  remarks: companies.remarks, accountType: companies.accountType, coverage: companies.coverage, focusedSector: companies.focusedSector,
  paymentTermId: companies.paymentTermId, headOffice: companies.headOffice, regionalOffice: companies.regionalOffice, turnoverCr: companies.turnoverCr,
  isApplicator: companies.isApplicator, isDistributor: companies.isDistributor, sapCustomerCode: companies.sapCustomerCode,
  active: companies.active, createdBy: companies.createdBy, createdAt: companies.createdAt, updatedAt: companies.updatedAt,
}

const checkKind = (kind: string): CompanyKind => {
  if (!(kind in COMPANY_KINDS)) throw new ValidationError('Unknown directory')
  return kind as CompanyKind
}

/** All companies of one kind (or all kinds), with their contact count and who added them. */
export async function listCompanies(db: DB, kind?: string) {
  if (kind) checkKind(kind)
  return db.select({
    ...companyCols, createdByName: users.name,
    contactCount: sql<number>`(select count(*)::int from ${contacts} where ${contacts.companyId} = ${companies.id})`,
  }).from(companies).leftJoin(users, eq(users.id, companies.createdBy))
    .where(kind ? eq(companies.kind, kind) : undefined).orderBy(sql`lower(${companies.name})`)
}

/** id, kind, name for every company: the dropdown options on project and opportunity forms. */
export async function listCompanyOptions(db: DB) {
  return db.select({
    id: companies.id, code: companies.code, kind: companies.kind, name: companies.name, active: companies.active, accountType: companies.accountType,
    isApplicator: companies.isApplicator, isDistributor: companies.isDistributor, sapCustomerCode: companies.sapCustomerCode,
    paymentTermId: companies.paymentTermId,
  }).from(companies).orderBy(sql`lower(${companies.name})`)
}

export async function getCompany(db: DB, id: number) {
  const [row] = await db.select({ ...companyCols, createdByName: users.name }).from(companies)
    .leftJoin(users, eq(users.id, companies.createdBy)).where(eq(companies.id, id))
  if (!row) throw new NotFoundError('Company not found')
  const people = await db.select().from(contacts).where(eq(contacts.companyId, id)).orderBy(asc(contacts.name))
  return { ...row, contacts: people }
}

/** Existing companies of the same kind whose names are ~90% alike. */
export async function similarCompanies(db: DB, kind: string, name: string, exceptId = 0) {
  const k = checkKind(kind)
  const rows = await db.select({ id: companies.id, name: companies.name, city: companies.city, active: companies.active })
    .from(companies).where(and(eq(companies.kind, k), ne(companies.id, exceptId)))
  return findSimilar(name, rows).slice(0, 5)
}

const yes = (v: unknown) => v === true || v === 'true' || v === 'on' || v === '1' || v === 1

/** A name from a master list, written the way the master spells it (case-insensitive match); '' stays ''. */
async function masterName(db: DB, kind: MasterKind, value: unknown, label: string, prev?: string | null) {
  const v = String(value ?? '').trim()
  if (!v) return ''
  const rows = await db.select({ name: masterItems.name, active: masterItems.active }).from(masterItems).where(eq(masterItems.kind, kind))
  const hit = rows.find((r) => r.name.toLowerCase() === v.toLowerCase())
  if (!hit || (!hit.active && hit.name.toLowerCase() !== String(prev ?? '').toLowerCase())) throw new ValidationError(`${label}: “${v}” is not in the list`)
  return hit.name
}

/**
 * The editable fields of a company of one kind, cleaned. Accounts: name, type, coverage, sector, offices, turnover, SAP code,
 * payment terms. Channel partners: name, SAP code, PA / PBA, payment terms, turnover.
 * Names get each word capitalised; pick-lists are spelled as in their masters.
 */
async function companyData(db: DB, kind: CompanyKind, input: Record<string, unknown>, partial: boolean, prev?: Record<string, any>) {
  const data = clean('company', input, { partial })
  for (const f of ['city', 'state', 'remarks']) delete data[f]
  if (kind !== 'account') for (const f of ['accountType', 'coverage', 'focusedSector', 'headOffice', 'regionalOffice']) delete data[f]
  if (data.paymentTermId) await requireMaster(db, 'paymentTerm', data.paymentTermId, 'Payment terms')
  if (typeof data.name === 'string') data.name = tidyName(data.name, 'title')
  const lists: [string, MasterKind, string][] = [['accountType', 'accountType', 'Account type'], ['coverage', 'coverage', 'Coverage'],
    ['focusedSector', 'focusedSector', 'Focused sector'], ['headOffice', 'city', 'Head office'], ['regionalOffice', 'city', 'Regional office']]
  for (const [f, k, label] of lists) if (f in data) data[f] = await masterName(db, k, data[f], label, prev?.[f])
  if (data.turnoverCr != null && Number(data.turnoverCr) < 0) throw new ValidationError('Annual turnover can’t be negative')
  if (kind === 'partner') {
    if (!partial || 'isApplicator' in input) data.isApplicator = yes(input.isApplicator)
    if (!partial || 'isDistributor' in input) data.isDistributor = yes(input.isDistributor)
  }
  return data
}

function checkCompanyType(kind: CompanyKind, c: { isApplicator?: boolean; isDistributor?: boolean }) {
  if (kind === 'partner' && !c.isApplicator && !c.isDistributor) throw new ValidationError('Tick whether the channel partner is an applicator (PA), a distributor (PBA), or both')
}

export async function createCompany(db: DB, user: PublicUser, kind: string, input: Record<string, unknown>, allowDuplicate = false) {
  const k = checkKind(kind)
  const data = await companyData(db, k, input, false)
  checkCompanyType(k, data)
  if (!allowDuplicate) {
    const similar = await similarCompanies(db, k, data.name)
    if (similar.length) throw new ValidationError(`Similar ${COMPANY_KINDS[k].label.toLowerCase()} already exist: ${similar.map((s) => s.name).join(', ')}. Check them before creating a new one.`)
  }
  // Optional key contacts given with the new company (blank rows are skipped)
  const rows = (Array.isArray(input.contacts) ? input.contacts : []).slice(0, 20)
    .map((c) => (c && typeof c === 'object' ? c as Record<string, unknown> : {}))
    .filter((c) => ['name', 'phone', 'email'].some((k) => String(c[k] ?? '').trim()))
  if (rows.some((c) => !String(c.name ?? '').trim())) throw new ValidationError('Give the name of each key contact (or remove the row)')
  const people = rows.map((c) => clean('contact', { name: c.name, phone: c.phone ?? '', email: c.email ?? '' }))
  const id = await db.transaction(async (tx) => {
    const t = tx as unknown as DB
    const [row] = await t.insert(companies).values({ ...data, kind: k, createdBy: user.id } as typeof companies.$inferInsert).returning({ id: companies.id })
    await audit(t, user, 'company', row.id, `${COMPANY_KINDS[k].one}: ${data.name}`, 'created', data)
    for (const c of people) {
      const [p] = await t.insert(contacts).values({ ...c, companyId: row.id } as typeof contacts.$inferInsert).returning()
      await audit(t, user, 'contact', p.id, `${data.name}: ${p.name}`, 'created', c)
    }
    return row.id
  })
  return getCompany(db, id)
}

export async function updateCompany(db: DB, user: PublicUser, id: number, input: Record<string, unknown>) {
  requireRole(user, 'admin')
  const prev = await getCompany(db, id)
  const k = prev.kind as CompanyKind
  const data = await companyData(db, k, input, true, prev)
  checkCompanyType(k, { ...prev, ...data })
  if ('active' in input) data.active = input.active === true || input.active === 'true' || input.active === 'on'
  const changes = diff(prev, data)
  if (!Object.keys(changes).length) return prev
  await db.update(companies).set({ ...data, updatedAt: new Date() }).where(eq(companies.id, id))
  const action = 'active' in changes && Object.keys(changes).length === 1 ? (data.active ? 'reactivated' : 'deactivated') : 'updated'
  await audit(db, user, 'company', id, `${COMPANY_KINDS[k]?.one ?? k}: ${data.name ?? prev.name}`, action, changes)
  return getCompany(db, id)
}

async function loadContact(db: DB, id: number) {
  const [row] = await db.select().from(contacts).where(eq(contacts.id, id))
  if (!row) throw new NotFoundError('Contact not found')
  return row
}

export async function saveContact(db: DB, user: PublicUser, companyId: number, id: number | null, input: Record<string, unknown>) {
  const company = await getCompany(db, companyId)
  if (id == null) {
    const data = clean('contact', input)
    const [row] = await db.insert(contacts).values({ ...data, companyId: company.id } as typeof contacts.$inferInsert).returning()
    await audit(db, user, 'contact', row.id, `${company.name}: ${row.name}`, 'created', data)
    return row
  }
  const prev = await loadContact(db, id)
  if (prev.companyId !== company.id) throw new NotFoundError('Contact not found')
  const data = clean('contact', input, { partial: true })
  const changes = diff(prev, data)
  if (!Object.keys(changes).length) return prev
  const [row] = await db.update(contacts).set(data).where(eq(contacts.id, id)).returning()
  await audit(db, user, 'contact', id, `${company.name}: ${row.name}`, 'updated', changes)
  return row
}

export async function deleteContact(db: DB, user: PublicUser, id: number) {
  requireRole(user, 'admin')
  const prev = await loadContact(db, id)
  await db.delete(contacts).where(eq(contacts.id, id))
  await audit(db, user, 'contact', id, prev.name, 'deleted', { name: prev.name, designation: prev.designation, phone: prev.phone, email: prev.email })
}

// ---------- products ----------
export async function listProducts(db: DB) {
  return db.select({
    id: products.id, name: products.name, unitId: products.unitId, rate: products.rate, familyId: products.familyId,
    category2: products.category2, vap: products.vap, focus: products.focus, active: products.active,
    sapCode: products.sapCode, packType: products.packType, packSize: products.packSize,
    approved: products.approved, createdBy: products.createdBy, createdByName: users.name, createdAt: products.createdAt,
  }).from(products).leftJoin(users, eq(users.id, products.createdBy)).orderBy(sql`lower(${products.name})`)
}

async function loadProduct(db: DB, id: number) {
  const [row] = await db.select().from(products).where(eq(products.id, id))
  if (!row) throw new NotFoundError('Product not found')
  return row
}

export async function saveProduct(db: DB, user: PublicUser, id: number | null, input: Record<string, unknown>) {
  requireRole(user, 'admin')
  const prev = id == null ? null : await loadProduct(db, id)
  const data = clean('product', input, { partial: !!prev })
  if ('sapCode' in data) data.sapCode = data.sapCode ? String(data.sapCode).toUpperCase() : null
  if ('packSize' in data && !(data.packSize > 0)) throw new ValidationError('Pack size must be more than 0')
  if ('active' in input && prev) data.active = input.active === true || input.active === 'true' || input.active === 'on'
  const next = { ...(prev ?? {}), ...data } as Record<string, any>
  const unit = await requireMaster(db, 'unit', next.unitId, 'Unit')
  if (unit && unit.tag === 'area') throw new ValidationError(`“${unit.name}” is an area unit; choose a product unit`)
  await requireMaster(db, 'productFamily', next.familyId, 'Product family')
  try {
    if (!prev) {
      const [row] = await db.insert(products).values(data as typeof products.$inferInsert).returning()
      await audit(db, user, 'product', row.id, row.name, 'created', data)
      return row
    }
    const changes = diff(prev, data)
    if (!Object.keys(changes).length) return prev
    const [row] = await db.update(products).set({ ...data, updatedAt: new Date() }).where(eq(products.id, prev.id)).returning()
    const action = 'active' in changes && Object.keys(changes).length === 1 ? (data.active ? 'reactivated' : 'deactivated') : 'updated'
    await audit(db, user, 'product', row.id, row.name, action, changes)
    return row
  } catch (err) {
    if (isUnique(err)) throw new ValidationError(`A product with SAP code “${next.sapCode}” already exists`)
    throw err
  }
}

/** Existing products whose names are ~90% alike. */
export async function similarProducts(db: DB, name: string, exceptId = 0) {
  const rows = await db.select({ id: products.id, name: products.name }).from(products).where(ne(products.id, exceptId))
  return findSimilar(name, rows).slice(0, 5)
}

/**
 * Anyone can add a product (after the ~90% duplicate check). A salesperson's product waits for an admin's approval
 * before it can be used; an admin's is approved at once.
 */
export async function addProduct(db: DB, user: PublicUser, input: Record<string, unknown>, allowDuplicate = false) {
  const data = clean('product', input)
  data.sapCode = data.sapCode ? String(data.sapCode).toUpperCase() : null
  if (!(data.packSize > 0)) throw new ValidationError('Pack size must be more than 0')
  if (!allowDuplicate) {
    const similar = await similarProducts(db, data.name)
    if (similar.length) throw new ValidationError(`Similar products already exist: ${similar.map((x) => x.name).join(', ')}. Check them before adding a new one.`)
  }
  if (isAdmin(user)) return saveProduct(db, user, null, input)
  const unit = await requireMaster(db, 'unit', data.unitId, 'Unit')
  if (unit && unit.tag === 'area') throw new ValidationError(`“${unit.name}” is an area unit; choose a product unit`)
  await requireMaster(db, 'productFamily', data.familyId, 'Product family')
  try {
    const [row] = await db.insert(products).values({ ...data, approved: false, createdBy: user.id } as typeof products.$inferInsert).returning()
    await audit(db, user, 'product', row.id, row.name, 'created (waiting for approval)', data)
    return row
  } catch (err) {
    if (isUnique(err)) throw new ValidationError(`A product with SAP code “${data.sapCode}” already exists`)
    throw err
  }
}

/** Admin: approve a product a salesperson added (it can then be used), or reject it (it is deleted). */
export async function reviewProduct(db: DB, user: PublicUser, id: number, approve: boolean) {
  requireRole(user, 'admin')
  const prev = await loadProduct(db, id)
  if (prev.approved) throw new ValidationError(`“${prev.name}” is already approved`)
  if (approve) {
    await db.update(products).set({ approved: true, updatedAt: new Date() }).where(eq(products.id, id))
    await audit(db, user, 'product', id, prev.name, 'approved')
  } else {
    await db.delete(products).where(eq(products.id, id))
    await audit(db, user, 'product', id, prev.name, 'rejected')
  }
}

// ---------- competitors (anyone can add) ----------
export async function similarCompetitors(db: DB, name: string) {
  const rows = await db.select({ id: masterItems.id, name: masterItems.name }).from(masterItems).where(eq(masterItems.kind, 'competitor'))
  return findSimilar(name, rows).slice(0, 5)
}

/** Anyone can add a competitor (after the ~90% duplicate check); editing and deactivating stay with admins. */
export async function addCompetitor(db: DB, user: PublicUser, rawName: string, allowDuplicate = false) {
  const name = tidyName(String(rawName ?? '').trim(), 'title')
  if (!name) throw new ValidationError('Give the competitor’s name')
  if (name.length > 120) throw new ValidationError('Name is too long')
  if (!allowDuplicate) {
    const similar = await similarCompetitors(db, name)
    if (similar.length) throw new ValidationError(`Similar competitors already exist: ${similar.map((x) => x.name).join(', ')}. Check them before adding a new one.`)
  }
  // Saved through the admin path; the change history still records the salesperson (same user id).
  return saveMasterItem(db, { ...user, role: 'admin' }, 'competitor', null, { name })
}

// ---------- cities (anyone can add one under a state) ----------
export async function similarCities(db: DB, stateId: number, name: string) {
  const rows = await db.select({ id: masterItems.id, name: masterItems.name }).from(masterItems)
    .where(and(eq(masterItems.kind, 'city'), eq(masterItems.parentId, stateId)))
  return findSimilar(name, rows).slice(0, 5)
}

/** Anyone can add a missing city under a state (after the ~90% duplicate check); editing stays with admins. */
export async function addCity(db: DB, user: PublicUser, stateId: number, rawName: string, allowDuplicate = false) {
  const name = tidyName(String(rawName ?? '').trim(), 'title')
  if (!name) throw new ValidationError('Give the city’s name')
  if (name.length > 80) throw new ValidationError('Name is too long')
  await requireMaster(db, 'state', stateId, 'state')
  if (!allowDuplicate) {
    const similar = await similarCities(db, stateId, name)
    if (similar.length) throw new ValidationError(`Similar cities already exist in this state: ${similar.map((x) => x.name).join(', ')}. Check them before adding a new one.`)
  }
  return saveMasterItem(db, { ...user, role: 'admin' }, 'city', null, { name, parentId: stateId })
}

/**
 * Merges companies of the same directory that have the same name (e.g. after EPC firms moved into Accounts):
 * the oldest record stays, and gets the others' contacts, roles, partner types and links.
 */
export async function mergeDuplicateCompanies(db: DB) {
  const rows = await db.select().from(companies).orderBy(asc(companies.id))
  const groups = new Map<string, typeof rows>()
  for (const c of rows) {
    const k = `${c.kind}|${c.name.trim().toLowerCase()}`
    groups.set(k, [...(groups.get(k) ?? []), c])
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue
    const [keep, ...dups] = list
    const ids = dups.map((d) => d.id)
    await db.update(companies).set({
      isApplicator: list.some((c) => c.isApplicator), isDistributor: list.some((c) => c.isDistributor),
      accountType: keep.accountType || dups.find((d) => d.accountType)?.accountType || '',
      active: list.some((c) => c.active),
    }).where(eq(companies.id, keep.id))
    await db.update(contacts).set({ companyId: keep.id }).where(inArray(contacts.companyId, ids))
    await db.update(projects).set({ accountId: keep.id }).where(inArray(projects.accountId, ids))
    await db.update(projects).set({ epcId: keep.id }).where(inArray(projects.epcId, ids))
    await db.update(projects).set({ architectId: keep.id }).where(inArray(projects.architectId, ids))
    await db.update(projects).set({ pmcId: keep.id }).where(inArray(projects.pmcId, ids))
    await db.update(opportunities).set({ applicatorId: keep.id }).where(inArray(opportunities.applicatorId, ids))
    await db.update(opportunities).set({ distributorId: keep.id }).where(inArray(opportunities.distributorId, ids))
    await db.update(applicationAreas).set({ applicatorId: keep.id }).where(inArray(applicationAreas.applicatorId, ids))
    await db.delete(companies).where(inArray(companies.id, ids))
  }
}

// ---------- win-probability weightage ----------
export async function listWeights(db: DB): Promise<Weights> {
  const rows = await db.select().from(probabilityWeights)
  return Object.fromEntries(rows.map((r) => [r.key, r.points]))
}

const WEIGHT_KEY = /^(status|spec):\d+$|^(specHandled:yes|competitors:(0-1|2|3\+)|applicator:yes|overdue:yes)$/

/** Admin: set base % and points (only the keys given change). Every change goes to the change history. */
export async function saveWeights(db: DB, user: PublicUser, entries: Record<string, number>) {
  requireRole(user, 'admin')
  const before = await listWeights(db)
  const changes: Record<string, [unknown, unknown]> = {}
  for (const [key, raw] of Object.entries(entries)) {
    if (!WEIGHT_KEY.test(key)) throw new ValidationError(`Unknown weight “${key}”`)
    const points = Number(raw)
    if (!Number.isFinite(points) || Math.abs(points) > 100) throw new ValidationError('Weights must be numbers between −100 and 100')
    if (key.startsWith('status:') && (points < 0 || points > 100)) throw new ValidationError('A base % must be between 0 and 100')
    if (before[key] === points) continue
    await db.insert(probabilityWeights).values({ key, points }).onConflictDoUpdate({ target: probabilityWeights.key, set: { points, updatedAt: new Date() } })
    changes[key] = [before[key] ?? null, points]
  }
  if (Object.keys(changes).length) await audit(db, user, 'weight', 0, 'Win probability weightage', 'updated', changes)
  return listWeights(db)
}

export const canEditMasters = isAdmin
