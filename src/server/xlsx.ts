import '@tanstack/react-start/server-only'
// Excel files for downloads (exceljs). The open-opportunity log uses the old spreadsheet's columns.
import ExcelJS from 'exceljs'
import { eq } from 'drizzle-orm'
import { getDb } from './db.ts'
import { users } from './schema.ts'
import { isManager } from './access.ts'
import { optionalUser } from './session.ts'
import { exportLogs, getSpa, spaXlsx, type ProjectFilters } from './services.ts'
import { buildDashboard, type DashboardTable } from './dashboard.ts'

const WIDTHS: Record<string, number> = {
  SN: 6, 'LOG MONTH': 9, 'LOG YEAR': 9, REGION: 10, CLUSTER: 12, STATE: 14, CITY: 14, 'SALES PERSON': 20, 'CLIENT / ACCOUNT NAME': 28,
  'PROJECT NAME': 30, 'PROJECT COST (CRS)': 12, 'CONSULTANT / ARCHITECT': 24, PMC: 24, 'MAKE LIST / MAJOR COMPETITORS': 26,
  'EPC / CIVIL CONTRACTOR': 24, 'PA / APPLICATOR NAME': 24, 'PBA / DISTRIBUTOR NAME': 24, 'PRODUCT NAME': 28, 'AREA OF APPLICATION': 18,
  'QTY (AREA)': 11, UNIT: 7, 'TOTAL MATERIAL VAL (LACS)': 14, 'TOTAL MATERIAL VALUE (LACS)': 14, 'QUOTATION VAL (LACS)': 13,
  'MATERIAL QTY': 12, 'MAT UNIT': 8, 'MAT PRICE PER UNIT (INR)': 12, 'TOTAL MAT VALUE (LACS)': 13, 'ORDER STATUS': 12, 'REMARKS (IF ANY)': 40,
  'WON / LOST': 9, 'MYK POSITION': 10, 'WON / LOST AGAINST': 22, 'COMPETITOR POSITION': 12, 'MAIN REASON FOR WIN / LOSS': 24,
  'SECOND REASON FOR WIN / LOSS': 24, 'THIRD REASON FOR WIN / LOSS': 24, REMARKS: 50, 'REMARKS / ACTIVITY SO FAR': 60, 'KEY CONTACT PERSON': 20, 'CONTACT NUMBER': 15,
}
const NUMBER_FORMATS: Record<string, string> = {
  'PROJECT COST (CRS)': '#,##0.00', 'QTY (AREA)': '#,##0.##', 'TOTAL MATERIAL VAL (LACS)': '#,##0.00',
  'TOTAL MATERIAL VALUE (LACS)': '#,##0.00', 'QUOTATION VAL (LACS)': '#,##0.00', 'TOTAL MAT VALUE (LACS)': '#,##0.00',
  'YTD MAT BILLED VAL (LACS)': '#,##0.00', 'BILLED FROM AWARD VAL (LACS)': '#,##0.00', 'BAL MAT VAL (LACS)': '#,##0.00',
  'CURRENT YEAR PROJ MAT VAL (LACS)': '#,##0.00', 'NEXT 3 MONTHS MAT VAL (LACS)': '#,##0.00', 'SPILL OVER MAT VAL (LACS)': '#,##0.00',
  'MATERIAL QTY': '#,##0.##', 'MAT PRICE PER UNIT (INR)': '#,##0.00',
}

type Sheet = { title: string; header: string[]; rows: (string | number)[][] }

function addSheet(wb: ExcelJS.Workbook, { title, header, rows }: Sheet) {
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = header.map((h) => ({ header: h, key: h, width: WIDTHS[h] ?? 16, style: NUMBER_FORMATS[h] ? { numFmt: NUMBER_FORMATS[h] } : {} }))
  for (const r of rows) ws.addRow(r)
  // Style the heading cells one by one: styling the whole row would colour every column to the right as well.
  const head = ws.getRow(1)
  head.height = 32
  for (let c = 1; c <= header.length; c++) {
    const cell = head.getCell(c)
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F5FBF' } }
    cell.alignment = { vertical: 'middle', wrapText: true }
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: header.length } }
  for (const h of ['REMARKS / ACTIVITY SO FAR', 'REMARKS', 'REMARKS (IF ANY)']) {
    const col = header.indexOf(h) + 1
    if (col) ws.getColumn(col).alignment = { wrapText: true, vertical: 'top' }
  }
}

/**
 * The Dashboard sheet: three tables (funnel, order book, loss analysis), each with a title, column groups of NOS and
 * VALUE, one row per territory and a total; a yellow band between the tables, as in the team's own summary.
 */
function addDashboard(wb: ExcelJS.Workbook, tables: DashboardTable[]) {
  const ws = wb.addWorksheet('Dashboard', { views: [{ showGridLines: false }] })
  const width = 3 + Math.max(...tables.map((t) => t.groups.length)) * 2
  ws.columns = Array.from({ length: width }, (_, i) => ({ width: i === 0 ? 12 : i === 1 ? 22 : i === 2 ? 24 : 9 }))
  const thin = { style: 'thin' as const, color: { argb: 'FF9AA5B1' } }
  const box = { top: thin, left: thin, bottom: thin, right: thin }
  const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } })
  const GREEN = 'FF8BC34A', BLUE = 'FFDDEBF7', PEACH = 'FFFCE4D6', YELLOW = 'FFFFFF00', GREY = 'FFF2F2F2'
  let r = 1
  for (const [ti, t] of tables.entries()) {
    const last = 3 + t.groups.length * 2
    // title + group headings
    ws.mergeCells(r, 1, r, 3)
    const title = ws.getCell(r, 1)
    title.value = t.title
    title.font = { bold: true }
    title.alignment = { horizontal: 'center', vertical: 'middle' }
    title.fill = fill(GREEN)
    for (const [g, name] of t.groups.entries()) {
      const c = 4 + g * 2
      ws.mergeCells(r, c, r, c + 1)
      const cell = ws.getCell(r, c)
      cell.value = name
      cell.font = { bold: true }
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      cell.fill = fill(g % 2 ? PEACH : 'FFFFFFFF')
    }
    ws.getRow(r).height = 22
    r++
    for (const [c, h] of ['CLUSTER', 'TERRITORY', 'SALES PERSON'].entries()) ws.getCell(r, c + 1).value = h
    t.groups.forEach((_, g) => { ws.getCell(r, 4 + g * 2).value = 'NOS'; ws.getCell(r, 5 + g * 2).value = 'VALUE' })
    for (let c = 1; c <= last; c++) {
      const cell = ws.getCell(r, c)
      cell.font = { bold: true }
      cell.alignment = { horizontal: 'center' }
      cell.fill = fill(c <= 3 ? BLUE : Math.floor((c - 4) / 2) % 2 ? PEACH : 'FFFFFFFF')
    }
    r++
    const write = (label: [string, string, string], cells: { n: number; v: number }[], bold = false) => {
      label.forEach((v, c) => { ws.getCell(r, c + 1).value = v })
      cells.forEach((x, g) => {
        ws.getCell(r, 4 + g * 2).value = x.n
        const v = ws.getCell(r, 5 + g * 2)
        v.value = +x.v.toFixed(2)
        v.numFmt = '#,##0'
      })
      for (let c = 1; c <= last; c++) {
        const cell = ws.getCell(r, c)
        if (bold) cell.font = { bold: true }
        if (c > 3) cell.alignment = { horizontal: 'center' }
        cell.fill = fill(bold ? GREY : c <= 3 ? BLUE : Math.floor((c - 4) / 2) % 2 ? PEACH : 'FFFFFFFF')
      }
      r++
    }
    for (const row of t.rows) write([row.cluster, row.territory, row.people], row.cells, !!row.subtotal)
    write(['', '', 'TOTAL'], t.total, true)
    // borders around the table
    const top = r - t.rows.length - 3
    for (let y = top; y < r; y++) for (let c = 1; c <= last; c++) ws.getCell(y, c).border = box
    if (ti < tables.length - 1) { // yellow band
      for (let c = 1; c <= width; c++) ws.getCell(r, c).fill = fill(YELLOW)
      ws.getRow(r).height = 12
      r++
    }
  }
}

export async function logXlsx(sheets: Sheet[], dashboard?: DashboardTable[]) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Sales Funnel'
  if (dashboard) addDashboard(wb, dashboard)
  for (const sh of sheets) addSheet(wb, sh)
  return Buffer.from(await wb.xlsx.writeBuffer())
}

/** One-sheet version (open opportunities). */
export const openLogXlsx = (header: string[], rows: (string | number)[][]) => logXlsx([{ title: 'Open opportunities', header, rows }])

/** The sales log (Dashboard, then open opportunities, won & lost, and OIH) for the signed-in user, or null without a session. */
export async function openLogForRequest(filters: ProjectFilters) {
  const user = await optionalUser()
  if (!user) return null
  const db = getDb()
  const { open, wonLost, oih } = await exportLogs(db, user, filters)
  const dashboard = await buildDashboard(db, user, filters)
  const file = await logXlsx([{ title: 'Open opportunities', ...open }, { title: 'Won & lost', ...wonLost }, { title: 'OIH', ...oih }], dashboard)
  // "<Owner> Sales Log DDMMYY": the owner picked in the filters, a salesperson's own name, else the whole team
  let owner = 'Team'
  if (filters.owner) {
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, Number(filters.owner)))
    owner = u?.name ?? owner
  } else if (!isManager(user)) owner = user.name
  const day = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'Asia/Kolkata' }).replace(/\//g, '')
  return { file, name: `${owner.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim()} Sales Log ${day}.xlsx` }
}

/** One SPA revision as Excel, for the signed-in user (null: not signed in; undefined: not found / not theirs). */
export async function spaForRequest(spaId: number) {
  const user = await optionalUser()
  if (!user) return null
  try {
    const data = await getSpa(getDb(), user, spaId)
    if (!data) return undefined
    return { file: await spaXlsx(data), data }
  } catch { return undefined }
}
