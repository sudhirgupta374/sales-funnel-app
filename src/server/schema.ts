import '@tanstack/react-start/server-only'
import { sql } from 'drizzle-orm'
import {
  boolean, doublePrecision, index, integer, pgTable, serial, text, timestamp, uniqueIndex,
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
  active: boolean('active').notNull().default(true),
  createdAt: created(),
}, (t) => [uniqueIndex('users_email_lower').on(sql`lower(${t.email})`)])

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [index('sessions_user').on(t.userId)])

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  family: str('family'),
  category: str('category'),
  active: boolean('active').notNull().default(true),
})

export const accounts = pgTable('accounts', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  accountType: str('account_type'),
  coverage: str('coverage'),
  state: str('state'),
  city: str('city'),
  hoLocation: str('ho_location'),
  roLocation: str('ro_location'),
  focusedSector: str('focused_sector'),
  annualTurnoverCr: doublePrecision('annual_turnover_cr'),
  contractsName: str('contracts_name'),
  contractsPhone: str('contracts_phone'),
  contractsEmail: str('contracts_email'),
  purchaseName: str('purchase_name'),
  purchasePhone: str('purchase_phone'),
  purchaseEmail: str('purchase_email'),
  designName: str('design_name'),
  designPhone: str('design_phone'),
  designEmail: str('design_email'),
  remarks: str('remarks'),
  createdAt: created(),
  updatedAt: updated(),
})

export const channelPartners = pgTable('channel_partners', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id').notNull().references(() => users.id),
  name: text('name').notNull(),
  partnerType: str('partner_type'),
  state: str('state'),
  city: str('city'),
  hoLocation: str('ho_location'),
  majorSegment: str('major_segment'),
  annualTurnoverL: doublePrecision('annual_turnover_l'),
  annualPotentialL: doublePrecision('annual_potential_l'),
  lySalesL: doublePrecision('ly_sales_l'),
  cyPlanL: doublePrecision('cy_plan_l'),
  ytdSalesL: doublePrecision('ytd_sales_l'),
  contact1Name: str('contact1_name'),
  contact1Phone: str('contact1_phone'),
  contact2Name: str('contact2_name'),
  contact2Phone: str('contact2_phone'),
  remarks: str('remarks'),
  createdAt: created(),
  updatedAt: updated(),
})

export const deals = pgTable('deals', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id').notNull().references(() => users.id),
  accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  clientName: str('client_name'),
  projectName: text('project_name').notNull(),
  state: str('state'),
  city: str('city'),
  projectType: str('project_type'),
  projectCostCr: doublePrecision('project_cost_cr'),
  projectCategory: str('project_category'),
  businessSegment: str('business_segment'),
  subSegment: str('sub_segment'),
  consultant: str('consultant'),
  pmc: str('pmc'),
  projectStatus: str('project_status'),
  specStatus: str('spec_status'),
  competitors: str('competitors'),
  salesStatus: text('sales_status').notNull().default('IN-PROCESS'),
  epcContractor: str('epc_contractor'),
  applicator: str('applicator'),
  distributor: str('distributor'),
  productSegment: str('product_segment'),
  productName: str('product_name'),
  areaOfApplication: str('area_of_application'),
  qty: doublePrecision('qty'),
  unit: str('unit'),
  materialValueL: doublePrecision('material_value_l').notNull().default(0),
  expectedConv: str('expected_conv'),
  probability: doublePrecision('probability'),
  remarks: str('remarks'),
  contactPerson: str('contact_person'),
  contactNumber: str('contact_number'),
  outcomeMonth: str('outcome_month'),
  quotationValueL: doublePrecision('quotation_value_l'),
  ourPosition: str('our_position'),
  wonLostAgainst: str('won_lost_against'),
  competitorPosition: str('competitor_position'),
  reason1: str('reason1'),
  reason2: str('reason2'),
  reason3: str('reason3'),
  outcomeRemarks: str('outcome_remarks'),
  mustWin: boolean('must_win').notNull().default(false),
  supportRequired: str('support_required'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('deals_owner').on(t.ownerId), index('deals_status').on(t.salesStatus), index('deals_account').on(t.accountId)])

export const dealActivity = pgTable('deal_activity', {
  id: serial('id').primaryKey(),
  dealId: integer('deal_id').notNull().references(() => deals.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  note: text('note').notNull(),
}, (t) => [index('activity_deal').on(t.dealId)])

export const orders = pgTable('orders', {
  id: serial('id').primaryKey(),
  dealId: integer('deal_id').notNull().references(() => deals.id, { onDelete: 'cascade' }),
  productName: str('product_name'),
  materialQty: doublePrecision('material_qty').notNull().default(0),
  materialUnit: str('material_unit'),
  pricePerUnit: doublePrecision('price_per_unit').notNull().default(0),
  billedQty: doublePrecision('billed_qty').notNull().default(0),
  cyProjQty: doublePrecision('cy_proj_qty').notNull().default(0),
  next3ProjQty: doublePrecision('next3_proj_qty').notNull().default(0),
  remarks: str('remarks'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('orders_deal').on(t.dealId)])

export type User = typeof users.$inferSelect
export type Deal = typeof deals.$inferSelect
export type Order = typeof orders.$inferSelect
export type Account = typeof accounts.$inferSelect
export type ChannelPartner = typeof channelPartners.$inferSelect
export type PublicUser = Pick<User, 'id' | 'name' | 'email' | 'role' | 'region' | 'cluster' | 'territory' | 'active'>
