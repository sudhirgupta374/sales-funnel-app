import '@tanstack/react-start/server-only'
// Excel files for downloads (exceljs). The open-opportunity log uses the old spreadsheet's columns.
import ExcelJS from 'exceljs'
import { getDb } from './db.ts'
import { optionalUser } from './session.ts'
import { exportLogs, getSpa, spaXlsx, type ProjectFilters } from './services.ts'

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

export async function logXlsx(sheets: Sheet[]) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Sales Funnel'
  for (const sh of sheets) addSheet(wb, sh)
  return Buffer.from(await wb.xlsx.writeBuffer())
}

/** One-sheet version (open opportunities). */
export const openLogXlsx = (header: string[], rows: (string | number)[][]) => logXlsx([{ title: 'Open opportunities', header, rows }])

/** The sales log (sheet 1: open opportunities, sheet 2: won & lost) for the signed-in user, or null without a session. */
export async function openLogForRequest(filters: ProjectFilters) {
  const user = await optionalUser()
  if (!user) return null
  const { open, wonLost, oih } = await exportLogs(getDb(), user, filters)
  return logXlsx([{ title: 'Open opportunities', ...open }, { title: 'Won & lost', ...wonLost }, { title: 'OIH', ...oih }])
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
