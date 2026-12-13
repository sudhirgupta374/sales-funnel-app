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

// ---------- reference data & admin ----------
export const getMetaFn = createServerFn(GET).handler(() => authed((db, u) => svc.getMeta(db, u)))
export const listUsersFn = createServerFn(GET).handler(() => authed((db, u) => svc.listUsers(db, u)))
export const createUserFn = createServerFn(POST).validator(s.form).handler(({ data }) => authed((db, u) => svc.createUser(db, u, data)))
export const updateUserFn = createServerFn(POST).validator(s.updateById).handler(({ data }) => authed((db, u) => svc.updateUser(db, u, data.id, data.input)))
export const updateSettingsFn = createServerFn(POST).validator(s.form).handler(({ data }) => authed((db, u) => svc.updateSettings(db, u, data)))
export const addProductFn = createServerFn(POST).validator(s.form).handler(({ data }) => authed((db, u) => svc.addProduct(db, u, data)))
export const setProductActiveFn = createServerFn(POST).validator(s.productActive)
  .handler(({ data }) => authed((db, u) => svc.setProductActive(db, u, data.id, data.active)))

// ---------- deals ----------
export const listDealsFn = createServerFn(GET).validator(s.dealFilters).handler(({ data }) => authed((db, u) => svc.listDeals(db, u, data)))
export const getDealFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db, u) => orNotFound(svc.getDeal(db, u, data.id))))
export const createDealFn = createServerFn(POST).validator(s.form).handler(({ data }) => authed((db, u) => svc.createDeal(db, u, data)))
export const updateDealFn = createServerFn(POST).validator(s.updateById).handler(({ data }) => authed((db, u) => svc.updateDeal(db, u, data.id, data.input)))
export const deleteDealFn = createServerFn(POST).validator(s.byId).handler(({ data }) => authed((db, u) => svc.deleteDeal(db, u, data.id).then(() => true)))
export const addNoteFn = createServerFn(POST).validator(s.note).handler(({ data }) => authed((db, u) => svc.addNote(db, u, data.id, data.note).then(() => true)))

// ---------- orders ----------
export const listOrdersFn = createServerFn(GET).handler(() => authed((db, u) => svc.listOrders(db, u)))
export const createOrderFn = createServerFn(POST).validator(s.form).handler(({ data }) => authed((db, u) => svc.createOrder(db, u, data)))
export const updateOrderFn = createServerFn(POST).validator(s.updateById).handler(({ data }) => authed((db, u) => svc.updateOrder(db, u, data.id, data.input)))
export const deleteOrderFn = createServerFn(POST).validator(s.byId).handler(({ data }) => authed((db, u) => svc.deleteOrder(db, u, data.id).then(() => true)))

// ---------- accounts & channel ----------
export const listAccountsFn = createServerFn(GET).handler(() => authed((db) => svc.listDirectory(db, 'accounts')))
export const listPartnersFn = createServerFn(GET).handler(() => authed((db) => svc.listDirectory(db, 'channelPartners')))
export const getAccountFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db, u) => orNotFound(svc.getAccount(db, u, data.id))))
export const listAccountDealsFn = createServerFn(GET).validator(s.byId).handler(({ data }) => authed((db, u) => svc.listAccountDeals(db, u, data.id)))
export const saveDirectoryFn = createServerFn(POST).validator(s.saveDirectory)
  .handler(({ data }) => authed((db, u) => svc.saveDirectory(db, u, data.kind, data.id, data.input)))
export const deleteDirectoryFn = createServerFn(POST).validator(s.deleteDirectory)
  .handler(({ data }) => authed((db, u) => svc.deleteDirectory(db, u, data.kind, data.id).then(() => true)))

// ---------- dashboard & analysis ----------
export const getDashboardFn = createServerFn(GET).validator(s.viewFilter).handler(({ data }) => authed((db, u) => svc.getDashboard(db, u, data)))
export const getWinLossFn = createServerFn(GET).validator(s.viewFilter).handler(({ data }) => authed((db, u) => svc.getWinLoss(db, u, data)))
