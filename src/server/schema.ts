import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import {
  boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, type AnyPgColumn,
} from 'drizzle-orm/pg-core'

const created = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updated = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
const str = (name: string) => text(name).notNull().default('')

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['sales', 'manager', 'admin'] }).notNull().default('sales'),
  region: str('region'),
  cluster: str('cluster'),
  territory: str('territory'),
  // Where the person sits in the sales structure (usually a territory); region, cluster and territory above follow from it
  unitId: integer('unit_id'),
  state: str('state'), // default state / city for the user's new projects and directory entries
  city: str('city'),
  active: boolean('active').notNull().default(true),
  createdAt: created(),
}, (t) => [uniqueIndex('users_email_lower').on(sql`lower(${t.email})`)])

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [index('sessions_user').on(t.userId)])

// ---------- sales structure (Country › Zone › Region › … › Territory), shaped by admins ----------
/** The levels, top first; the last one is the territory, the level salespeople are given. */
export const orgLevels = pgTable('org_levels', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
})
/** The entries of the structure; each sits under one entry of a higher level (none at the top). */
export const orgUnits = pgTable('org_units', {
  id: serial('id').primaryKey(),
  levelId: integer('level_id').notNull().references(() => orgLevels.id),
  parentId: integer('parent_id'),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [index('org_units_parent').on(t.parentId)])

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

// ---------- masters ----------

/**
 * Every simple dropdown master in one table, told apart by `kind` (see MASTER_KINDS in src/lib/masters.ts).
 * - parentId: sub-segment → business segment, product family → product segment
 * - tag: sales status → stage (open/won/lost/dropped); unit → use (area/product/both)
 * - flag: specification status → counts as specified
 * - minValue/maxValue: project category → cost range in ₹ Cr (min inclusive, max exclusive, max null = no limit)
 * - locked: the sales statuses that carry logic; they can't be renamed or deactivated
 * Rows are never deleted, only deactivated.
 */
export const masterItems = pgTable('master_items', {
  id: serial('id').primaryKey(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  parentId: integer('parent_id').references((): AnyPgColumn => masterItems.id),
  unitId: integer('unit_id').references((): AnyPgColumn => masterItems.id), // application areas: default unit
  tag: str('tag'),
  flag: boolean('flag').notNull().default(false),
  minValue: doublePrecision('min_value'),
  maxValue: doublePrecision('max_value'),
  locked: boolean('locked').notNull().default(false),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  uniqueIndex('master_items_kind_name').on(t.kind, sql`coalesce(${t.parentId}, 0)`, sql`lower(${t.name})`),
  index('master_items_kind').on(t.kind),
])

/** The company directories: accounts (incl. EPCs, architects, PMCs) and channel partners. */
export const companies = pgTable('companies', {
  id: serial('id').primaryKey(),
  code: text('code'), // AC-00001 / CP-00001, set by the database when the row is added; never changes or gets reused
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  city: str('city'),
  state: str('state'),
  remarks: str('remarks'),
  // Accounts only: names from the accountType / coverage / focusedSector masters
  accountType: str('account_type'),
  coverage: str('coverage'),
  focusedSector: str('focused_sector'),
  headOffice: str('head_office'), // city names from the Cities master
  regionalOffice: str('regional_office'),
  // Accounts and channel partners
  turnoverCr: doublePrecision('turnover_cr'), // annual turnover, ₹ Cr
  sapCustomerCode: str('sap_customer_code'), // SAP customer code (billing); parent / child codes to follow
  // Accounts and channel partners: default payment terms (filled into an SPA billed to them)
  paymentTermId: integer('payment_term_id').references(() => masterItems.id),
  // Channel partners only: what the firm does (one or both)
  isApplicator: boolean('is_applicator').notNull().default(false),
  isDistributor: boolean('is_distributor').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('companies_kind').on(t.kind), uniqueIndex('companies_code').on(t.code)])

export const contacts = pgTable('contacts', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  designation: str('designation'),
  phone: str('phone'),
  email: str('email'),
  createdAt: created(),
}, (t) => [index('contacts_company').on(t.companyId)])

export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  sapCode: text('sap_code'), // SAP material code: the unique key of a SKU
  name: text('name').notNull(), // material description, e.g. "AquaArm 1K:-25Kgs"
  packType: str('pack_type'), // BAG, PAC, ROL, DR, PIL, CAN, NOS, CBS, BT
  packSize: doublePrecision('pack_size').notNull().default(1), // in the product unit, e.g. 25 (Kg)
  unitId: integer('unit_id').notNull().references(() => masterItems.id),
  rate: doublePrecision('rate').notNull().default(0), // tentative price per product unit (₹); price per pack = rate × pack size
  familyId: integer('family_id').notNull().references(() => masterItems.id), // Category 1 → product segment
  category2: str('category2'),
  vap: boolean('vap').notNull().default(false),
  focus: str('focus'), // Focus / Star / Fighter Products
  active: boolean('active').notNull().default(true),
  approved: boolean('approved').notNull().default(true), // products added by salespeople wait for an admin
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [uniqueIndex('products_sap_code').on(t.sapCode), index('products_name').on(t.name)])

/**
 * Win-probability weightage (admin master). Keys: `status:<salesStatusId>` = base %, `spec:<specStatusId>`,
 * `specHandled:yes`, `competitors:0-1|2|3+`, `applicator:yes`, `overdue:yes` = points added or taken away.
 */
export const probabilityWeights = pgTable('probability_weights', {
  key: text('key').primaryKey(),
  points: doublePrecision('points').notNull().default(0),
  updatedAt: updated(),
})

/** Who changed which master record, and how (JSON of { field: [old, new] }). */
export const auditLog = pgTable('audit_log', {
  id: serial('id').primaryKey(),
  entity: text('entity').notNull(), // master | company | contact | product
  entityId: integer('entity_id').notNull(),
  label: str('label'),
  action: text('action').notNull(), // created | updated | deactivated | reactivated | deleted
  changes: str('changes'),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('audit_entity').on(t.entity, t.entityId)])

// ---------- sales log ----------

const companyRef = (name: string) => integer(name).references(() => companies.id, { onDelete: 'set null' })
const masterRef = (name: string) => integer(name).references(() => masterItems.id)

export const projects = pgTable('projects', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id').notNull().references(() => users.id),
  code: text('code'), // PR-00001, set by the database
  oppSeq: integer('opp_seq').notNull().default(0), // last opportunity number used under this project (PR-00001/01, /02 …)
  name: text('name').notNull(),
  accountId: companyRef('account_id'),
  projectTypeId: masterRef('project_type_id'),
  costCr: doublePrecision('cost_cr').notNull(),
  businessSegmentId: masterRef('business_segment_id'),
  subSegmentId: masterRef('sub_segment_id'),
  epcId: companyRef('epc_id'), // accounts whose type feeds the EPC field (EPC, Contractor)
  architectId: companyRef('architect_id'), // … the Architect field
  pmcId: companyRef('pmc_id'), // … the PMC field
  projectStatusId: masterRef('project_status_id'),
  location: str('location'), // site / locality, e.g. "Worli, near Atria Mall"
  city: str('city'),
  state: str('state'),
  contactName: str('contact_name'),
  contactPhone: str('contact_phone'),
  mustWin: boolean('must_win').notNull().default(false),
  remarks: str('remarks'),
  // Dropped: every opportunity is lost or dropped; it leaves the Projects list (still under Dropped) and can be restored
  dropped: boolean('dropped').notNull().default(false),
  droppedAt: timestamp('dropped_at', { withTimezone: true }),
  dropReason: str('drop_reason'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('projects_owner').on(t.ownerId), index('projects_account').on(t.accountId), uniqueIndex('projects_code').on(t.code)])

export const opportunities = pgTable('opportunities', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  code: text('code'), // project code + /nn, e.g. PR-00001/02, set by the database
  name: text('name').notNull(),
  salesStatusId: integer('sales_status_id').notNull().references(() => masterItems.id),
  expectedConv: str('expected_conv'), // YYYY-MM
  specStatusId: masterRef('spec_status_id'),
  applicatorId: companyRef('applicator_id'),
  distributorId: companyRef('distributor_id'),
  specHandled: boolean('spec_handled').notNull().default(false), // handled by specifications (Yes / No)
  noCompetitor: boolean('no_competitor').notNull().default(false), // "No competitor" ticked instead of naming competitors
  remarks: str('remarks'),
  // Set when the opportunity closes
  outcomeMonth: str('outcome_month'), // YYYY-MM
  lostReasonId: masterRef('lost_reason_id'),
  winReasonId: masterRef('win_reason_id'), // main reason for the win (same Win / loss reasons master)
  reason2Id: masterRef('reason2_id'), // optional second and third reasons for the win / loss
  reason3Id: masterRef('reason3_id'),
  ourPosition: str('our_position'), // MYK price position among bidders: L1…L5 or Not known
  againstCompetitorId: masterRef('against_competitor_id'), // won / lost against (empty with againstUnknown)
  againstUnknown: boolean('against_unknown').notNull().default(false),
  competitorPosition: str('competitor_position'),
  quotationValueL: doublePrecision('quotation_value_l'), // value quoted to the client (₹ L)
  closeRemarks: str('close_remarks'),
  // Asked when it is won
  durationMonths: doublePrecision('duration_months'),
  execStart: str('exec_start'), // YYYY-MM
  tripartite: boolean('tripartite'), // tripartite warranty required
  techService: boolean('tech_service'), // technical service required (always yes with a tripartite warranty)
  wonValueL: doublePrecision('won_value_l'), // value (₹ L) fixed at the moment it was won
  balanceOfId: integer('balance_of_id'),
  statusChanged: boolean('status_changed').notNull().default(false), // its sales status has ever changed: it can no longer be deleted (admins excepted)
  splitFromId: integer('split_from_id'), // made with Split: the opportunity it was split from (another applicator's part)
  // Order in hand (won opportunities): active | on_hold | short_closed | completed
  oihStatus: text('oih_status').notNull().default('active'),
  oihReason: str('oih_reason'), // a partial award's balance: the opportunity it was split from
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('opportunities_project').on(t.projectId), uniqueIndex('opportunities_code').on(t.code)])

export const opportunityCompetitors = pgTable('opportunity_competitors', {
  opportunityId: integer('opportunity_id').notNull().references(() => opportunities.id, { onDelete: 'cascade' }),
  competitorId: integer('competitor_id').notNull().references(() => masterItems.id),
}, (t) => [primaryKey({ columns: [t.opportunityId, t.competitorId] })])

export const applicationAreas = pgTable('application_areas', {
  id: serial('id').primaryKey(),
  opportunityId: integer('opportunity_id').notNull().references(() => opportunities.id, { onDelete: 'cascade' }),
  areaId: integer('area_id').notNull().references(() => masterItems.id),
  qty: doublePrecision('qty').notNull(),
  unitId: integer('unit_id').notNull().references(() => masterItems.id),
  applicatorId: companyRef('applicator_id'), // empty = the opportunity's applicator
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [index('areas_opportunity').on(t.opportunityId)])

export const productLines = pgTable('product_lines', {
  id: serial('id').primaryKey(),
  applicationAreaId: integer('application_area_id').notNull().references(() => applicationAreas.id, { onDelete: 'cascade' }),
  productId: integer('product_id').notNull().references(() => products.id),
  consumption: doublePrecision('consumption').notNull(), // product unit per area unit, wastage included
  rate: doublePrecision('rate').notNull(), // sales price per product unit (₹); defaults to the master price
  packSize: doublePrecision('pack_size').notNull().default(1), // the SKU's pack size when saved: quantities round up to whole packs
  skuCheck: boolean('sku_check').notNull().default(false), // switched to a SKU automatically: someone should check the choice
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [index('lines_area').on(t.applicationAreaId)])

/** Order in hand: billing entries (one per PO / invoice and SKU, any number in a month), in packs. */
export const billingEntries = pgTable('billing_entries', {
  id: serial('id').primaryKey(),
  opportunityId: integer('opportunity_id').notNull().references(() => opportunities.id, { onDelete: 'cascade' }),
  productId: integer('product_id').notNull().references(() => products.id),
  billedOn: text('billed_on').notNull(), // YYYY-MM-DD
  packs: doublePrecision('packs').notNull(),
  reference: str('reference'), // PO / invoice number
  remarks: str('remarks'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: created(),
}, (t) => [index('billing_opportunity').on(t.opportunityId)])

/** Projections (history kept; the latest per SKU and cycle counts). Packs for the cycle's calendar year (from the cycle month) and its next 3 months. */
export const projections = pgTable('projections', {
  id: serial('id').primaryKey(),
  opportunityId: integer('opportunity_id').notNull().references(() => opportunities.id, { onDelete: 'cascade' }),
  productId: integer('product_id').notNull().references(() => products.id),
  month: text('month').notNull(), // YYYY-MM it was made in
  cycle: text('cycle').notNull().default(''), // YYYY-MM the projection is for (made 22–25 of the month before)
  source: text('source').notNull().default('manual'), // manual (typed) | confirmed (auto values confirmed) | auto (auto values frozen at the window's close)
  nextMonthPacks: doublePrecision('next_month_packs').notNull().default(0),
  cyPacks: doublePrecision('cy_packs').notNull(),
  next3Packs: doublePrecision('next3_packs').notNull(),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: created(),
}, (t) => [index('projections_opportunity').on(t.opportunityId)])

/** Special Price Approval sheets: each revision keeps a full copy of what was printed, so it can be downloaded again. */
export const spas = pgTable('spas', {
  id: serial('id').primaryKey(),
  opportunityId: integer('opportunity_id').notNull().references(() => opportunities.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull(),
  data: jsonb('data').notNull(), // header, product lines, competitor lines and totals (see server/spa.ts)
  totalL: doublePrecision('total_l').notNull().default(0),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: created(),
}, (t) => [uniqueIndex('spas_opportunity_revision').on(t.opportunityId, t.revision)])

export const activity = pgTable('activity', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  opportunityId: integer('opportunity_id').references(() => opportunities.id, { onDelete: 'set null' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  note: text('note').notNull(),
  isNote: boolean('is_note').notNull().default(false), // typed by a person (not an automatic log line)
}, (t) => [index('activity_project').on(t.projectId)])

export type User = typeof users.$inferSelect
export type MasterItem = typeof masterItems.$inferSelect
export type Company = typeof companies.$inferSelect
export type Contact = typeof contacts.$inferSelect
export type Product = typeof products.$inferSelect
export type Project = typeof projects.$inferSelect
export type Opportunity = typeof opportunities.$inferSelect
export type PublicUser = Pick<User, 'id' | 'name' | 'email' | 'role' | 'region' | 'cluster' | 'territory' | 'unitId' | 'state' | 'city' | 'active'>
