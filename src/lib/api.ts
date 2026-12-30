// The RPC boundary between the browser and the server.
//
// Every export is a typed server function: route loaders and components call it like a normal async function,
// and TanStack Start turns the call into a fetch on the client (or a direct call during SSR).
// - Inputs are validated on the server by the zod schemas in ./schemas.ts before a handler runs.
// - Handlers only delegate to src/server/*, which is marked server-only (import protection keeps it — the
//   database driver, cookies, password hashing — out of the client bundle; the compiler strips these
//   handler bodies from the client build).
// - GET = read (safe to preload/retry); POST = changes something.
import { createServerFn } from '@tanstack/react-start'
import * as svc from '../server/services.ts'
import { authed, endSession, orNotFound, loginThrottle, optionalUser, run, sessionToken, startSession } from '../server/session.ts'
import { getDb } from '../server/db.ts'
import * as s from './schemas.ts'

const GET = { method: 'GET' } as const
const POST = { method: 'POST' } as const

// ---------- session ----------
export const getSession = createServerFn(GET).handler(() => run(async () => {
  const user = await optionalUser()
  return { user, needsSetup: user ? false : (await svc.userCount(getDb())) === 0 }
}))

export const loginFn = createServerFn(POST).validator(s.credentials).handler(({ data }) => run(async () => {
  const throttle = loginThrottle(data.email)
  const { token, user } = await svc.login(getDb(), data.email, data.password)
  throttle.clear()
  startSession(token)
  return user
}))

export const setupFn = createServerFn(POST).validator(s.form).handler(({ data }) => run(async () => {
  const { token, user } = await svc.setup(getDb(), data)
  startSession(token)
  return user
}))

export const logoutFn = createServerFn(POST).handler(() => run(async () => {
  await svc.logout(getDb(), sessionToken())
  endSession()
  return true
}))

export const changePasswordFn = createServerFn(POST).validator(s.passwordChange)
  .handler(({ data }) => authed((db, u) => svc.changePassword(db, u, data.current, data.password, sessionToken())))

// ---------- team & settings ----------
export const getMetaFn = createServerFn(GET).handler(() => authed((db, u) => svc.getMeta(db, u)))
export const listUsersFn = createServerFn(GET).handler(() => authed((db, u) => svc.listUsers(db, u)))
export const createUserFn = createServerFn(POST).validator(s.form).handler(({ data }) => authed((db, u) => svc.createUser(db, u, data)))
export const updateUserFn = createServerFn(POST).validator(s.updateById).handler(({ data }) => authed((db, u) => svc.updateUser(db, u, data.id, data.input)))
export const updateSettingsFn = createServerFn(POST).validator(s.form).handler(({ data }) => authed((db, u) => svc.updateSettings(db, u, data)))

// ---------- masters ----------
export const saveMasterFn = createServerFn(POST).validator(s.saveMaster)
  .handler(({ data }) => authed((db, u) => svc.saveMasterItem(db, u, data.kind, data.id, data.input)))
export const setMasterActiveFn = createServerFn(POST).validator(s.setActive)
  .handler(({ data }) => authed((db, u) => svc.setMasterActive(db, u, data.id, data.active)))
export const addProductFn = createServerFn(POST).validator(s.addProduct)
  .handler(({ data }) => authed((db, u) => svc.addProduct(db, u, data.input, data.allowDuplicate)))
export const reviewProductFn = createServerFn(POST).validator(s.reviewProduct)
  .handler(({ data }) => authed((db, u) => svc.reviewProduct(db, u, data.id, data.approve)))
export const similarProductsFn = createServerFn(GET).validator(s.similarName)
  .handler(({ data }) => authed((db) => svc.similarProducts(db, data.name, data.exceptId)))
export const addCityFn = createServerFn(POST).validator(s.addCity).handler(({ data }) => authed((db, u) => svc.addCity(db, u, data.stateId, data.name, data.allowDuplicate)))
export const similarCitiesFn = createServerFn(GET).validator(s.similarCity).handler(({ data }) => authed((db) => svc.similarCities(db, data.stateId, data.name)))
export const addCompetitorFn = createServerFn(POST).validator(s.addCompetitor)
  .handler(({ data }) => authed((db, u) => svc.addCompetitor(db, u, data.name, data.allowDuplicate)))
export const similarCompetitorsFn = createServerFn(GET).validator(s.similarName)
  .handler(({ data }) => authed((db) => svc.similarCompetitors(db, data.name)))
export const saveWeightsFn = createServerFn(POST).validator(s.saveWeights)
  .handler(({ data }) => authed((db, u) => svc.saveWeights(db, u, data.entries)))
export const saveProductFn = createServerFn(POST).validator(s.saveProduct)
  .handler(({ data }) => authed((db, u) => svc.saveProduct(db, u, data.id, data.input)))
export const listAuditFn = createServerFn(GET).handler(() => authed((db, u) => svc.listAudit(db, u)))

// ---------- companies & contacts ----------
export const listCompaniesFn = createServerFn(GET).validator(s.companyList).handler(({ data }) => authed((db) => svc.listCompanies(db, data.kind)))
export const listCompanyOptionsFn = createServerFn(GET).handler(() => authed((db) => svc.listCompanyOptions(db)))
export const getCompanyFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db) => orNotFound(svc.getCompany(db, data.id))))
export const similarCompaniesFn = createServerFn(GET).validator(s.similarCompany)
  .handler(({ data }) => authed((db) => svc.similarCompanies(db, data.kind, data.name, data.exceptId)))
export const createCompanyFn = createServerFn(POST).validator(s.createCompany)
  .handler(({ data }) => authed((db, u) => svc.createCompany(db, u, data.kind, data.input, data.allowDuplicate)))
export const updateCompanyFn = createServerFn(POST).validator(s.updateById)
  .handler(({ data }) => authed((db, u) => svc.updateCompany(db, u, data.id, data.input)))
export const saveContactFn = createServerFn(POST).validator(s.saveContact)
  .handler(({ data }) => authed((db, u) => svc.saveContact(db, u, data.companyId, data.id, data.input)))
export const deleteContactFn = createServerFn(POST).validator(s.byId)
  .handler(({ data }) => authed((db, u) => svc.deleteContact(db, u, data.id).then(() => true)))

// ---------- projects ----------
export const listProjectsFn = createServerFn(GET).validator(s.projectFilters).handler(({ data }) => authed((db, u) => svc.listProjects(db, u, data)))
export const getProjectFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db, u) => orNotFound(svc.getProject(db, u, data.id))))
export const similarProjectsFn = createServerFn(GET).validator(s.similarName)
  .handler(({ data }) => authed((db) => svc.similarProjects(db, data.name, data.exceptId)))
export const createProjectFn = createServerFn(POST).validator(s.form).handler(({ data }) => authed((db, u) => svc.createProject(db, u, data)))
export const updateProjectFn = createServerFn(POST).validator(s.updateById).handler(({ data }) => authed((db, u) => svc.updateProject(db, u, data.id, data.input)))
export const deleteProjectFn = createServerFn(POST).validator(s.deleteWithConfirm).handler(({ data }) => authed((db, u) => svc.deleteProject(db, u, data.id, data.confirmName).then(() => true)))
export const dropProjectFn = createServerFn(POST).validator(s.dropProject).handler(({ data }) => authed((db, u) => svc.dropProject(db, u, data.id, data.reason).then(() => true)))
export const restoreProjectFn = createServerFn(POST).validator(s.byId).handler(({ data }) => authed((db, u) => svc.restoreProject(db, u, data.id).then(() => true)))
export const addNoteFn = createServerFn(POST).validator(s.note)
  .handler(({ data }) => authed((db, u) => svc.addNote(db, u, data.id, data.note, data.opportunityId ?? null).then(() => true)))
export const getProjectContactsFn = createServerFn(GET).validator(s.byId)
  .handler(({ data }) => authed((db, u) => orNotFound(svc.getProjectContacts(db, u, data.id))))

// ---------- opportunities ----------
export const getOpportunityFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db, u) => orNotFound(svc.getOpportunity(db, u, data.id))))
export const createOpportunityFn = createServerFn(POST).validator(s.createUnder)
  .handler(({ data }) => authed((db, u) => svc.createOpportunity(db, u, data.parentId, data.input)))
export const updateOpportunityFn = createServerFn(POST).validator(s.updateById)
  .handler(({ data }) => authed((db, u) => svc.updateOpportunity(db, u, data.id, data.input)))
export const winOpportunityFn = createServerFn(POST).validator(s.winOpportunity)
  .handler(({ data }) => authed((db, u) => svc.winOpportunity(db, u, data.id, data)))
export const deleteOpportunityFn = createServerFn(POST).validator(s.deleteWithConfirm).handler(({ data }) => authed((db, u) => svc.deleteOpportunity(db, u, data.id, data.confirmName)))
export const saveAreasFn = createServerFn(POST).validator(s.saveAreas).handler(({ data }) => authed((db, u) => svc.saveAreas(db, u, data.id, data.areas, data.changeReason)))
export const splitOpportunityFn = createServerFn(POST).validator(s.splitOpportunity)
  .handler(({ data }) => authed((db, u) => svc.splitOpportunity(db, u, data.id, data)))
export const copyOpportunityFn = createServerFn(POST).validator(s.copyOpportunity)
  .handler(({ data }) => authed((db, u) => svc.copyOpportunity(db, u, data.id, data)))
// ---------- sales structure (admins) ----------
export const saveOrgLevelFn = createServerFn(POST).validator(s.orgLevelInput).handler(({ data }) => authed((db, u) => svc.saveOrgLevel(db, u, data.id, data).then(() => true)))
export const moveOrgLevelFn = createServerFn(POST).validator(s.orgLevelMove).handler(({ data }) => authed((db, u) => svc.moveOrgLevel(db, u, data.id, data.dir).then(() => true)))
export const deleteOrgLevelFn = createServerFn(POST).validator(s.byId).handler(({ data }) => authed((db, u) => svc.deleteOrgLevel(db, u, data.id).then(() => true)))
export const saveOrgUnitFn = createServerFn(POST).validator(s.orgUnitInput).handler(({ data }) => authed((db, u) => svc.saveOrgUnit(db, u, data.id, data).then(() => true)))
export const setOrgUnitActiveFn = createServerFn(POST).validator(s.orgUnitActive).handler(({ data }) => authed((db, u) => svc.setOrgUnitActive(db, u, data.id, data.active).then(() => true)))
export const saveOrgSettingsFn = createServerFn(POST).validator(s.orgSettingsInput).handler(({ data }) => authed((db, u) => svc.saveOrgSettings(db, u, data).then(() => true)))
export const listClosedFn = createServerFn(GET).validator(s.closedFilters)
  .handler(({ data }) => authed((db, u) => svc.listClosedOpportunities(db, u, data.stage, data)))

// ---------- SPA (special price approval) ----------
export const spaDraftFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db, u) => svc.spaDraft(db, u, data.id)))
export const listSpasFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db, u) => svc.listSpas(db, u, data.id)))
export const createSpaFn = createServerFn(POST).validator(s.spaInput).handler(({ data }) => authed((db, u) => svc.createSpa(db, u, data.id, data.input)))

// ---------- order in hand ----------
export const listOrdersFn = createServerFn(GET).validator(s.orderFilters).handler(({ data }) => authed((db, u) => svc.listOrders(db, u, data)))
export const getOrderFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db, u) => orNotFound(svc.getOrder(db, u, data.id))))
export const addBillingFn = createServerFn(POST).validator(s.billingInput).handler(({ data }) => authed((db, u) => svc.addBilling(db, u, data.id, data)))
export const deleteBillingFn = createServerFn(POST).validator(s.byId).handler(({ data }) => authed((db, u) => svc.deleteBilling(db, u, data.id)))
export const saveProjectionsFn = createServerFn(POST).validator(s.projectionInput).handler(({ data }) => authed((db, u) => svc.saveProjections(db, u, data.entries)))
export const updateExecutionFn = createServerFn(POST).validator(s.executionInput).handler(({ data }) => authed((db, u) => svc.updateExecution(db, u, data.id, data)))
export const setProjectionWindowFn = createServerFn(POST).validator(s.windowInput).handler(({ data }) => authed((db, u) => svc.setProjectionWindow(db, u, data.mode)))
export const listProjectionsFn = createServerFn(GET).validator(s.projectionFilters).handler(({ data }) => authed((db, u) => svc.listProjections(db, u, data)))
export const setOrderStatusFn = createServerFn(POST).validator(s.orderStatusInput).handler(({ data }) => authed((db, u) => svc.setOrderStatus(db, u, data.id, data.status, data.reason)))
