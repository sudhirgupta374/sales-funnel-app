// Mass upload of Accounts and Channel partners from the "Directory upload template" Excel file.
//   node --env-file-if-exists=.env.local scripts/import-directory.ts <file.xlsx>           check only (nothing is saved)
//   node --env-file-if-exists=.env.local scripts/import-directory.ts <file.xlsx> --apply   check, then save
// Every row goes through the same rules as the app's forms (names tidied, pick-lists checked against the masters).
// A name already in the directory is reported as a problem, so running it twice adds nothing twice. All rows are saved together or not at all.
import { Pool } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-serverless'
import { and, asc, eq, notLike } from 'drizzle-orm'
import ExcelJS from 'exceljs'
import * as schema from '../src/server/schema.ts'
import { companies, masterItems, users, type PublicUser } from '../src/server/schema.ts'
import * as svc from '../src/server/services.ts'
import type { DB } from '../src/server/db.ts'

const [file, flag] = process.argv.slice(2)
const apply = flag === '--apply'
if (!file) { console.error('Usage: scripts/import-directory.ts <file.xlsx> [--apply]'); process.exit(1) }
const url = process.env.DATABASE_URL
if (!url) { console.error('DATABASE_URL is not set (.env.local).'); process.exit(1) }
const pool = new Pool({ connectionString: url })
const db = drizzle({ client: pool, schema }) as unknown as DB

// Office cities written differently from the Cities master
const CITY_ALIASES: Record<string, string> = { kalyan: 'Kalyan-Dombivli', pimpri: 'Pimpri-Chinchwad', ahmednagar: 'Ahilyanagar', virar: 'Vasai-Virar' }
// "Consultant" accounts that are architecture practices (checked 30 Dec 2026); the rest stay Consultant (engineering firms)
const ARCHITECTS = ['Architect Hafeez Contractor', 'C P Kukreja Architects', 'DSP Design Associates', 'Edifice Consultants', 'Hiten Sethi & Associates',
  'Kapadia Associates', 'Malik Architecture', 'Morphogenesis', 'P G Patki Architects', 'Reza Kabul Architects (ARK)', 'RSP Design Consultants (India)',
  'Sanjay Puri Architects', 'SJK Architects', 'Somaya & Kalappa Consultants', 'Spasm Design Architects', 'Talati & Partners', 'Venkataramanan Associates']
const isArchitect = (n: string) => ARCHITECTS.some((a) => a.toLowerCase() === n.trim().toLowerCase())

const text = (v: ExcelJS.CellValue): string => {
  if (v == null) return ''
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('').trim()
    if ('result' in v) return text(v.result as ExcelJS.CellValue)
    if ('text' in v) return String(v.text).trim()
  }
  return String(v).trim()
}

type Row = { sheet: string; line: number; kind: 'account' | 'partner'; input: Record<string, unknown> }

async function readFile(): Promise<Row[]> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(file)
  const terms = await db.select({ id: masterItems.id, name: masterItems.name }).from(masterItems).where(eq(masterItems.kind, 'paymentTerm'))
  const termId = (v: string) => (v ? terms.find((t) => t.name.toLowerCase() === v.toLowerCase())?.id ?? `“${v}”` : null)
  const yes = (v: string) => /^(yes|y|true|1)$/i.test(v)
  const city = (v: string) => CITY_ALIASES[v.toLowerCase()] ?? v
  const out: Row[] = []
  const sheet = (name: string) => {
    const ws = wb.getWorksheet(name)
    if (!ws) throw new Error(`The file has no "${name}" sheet`)
    const head = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1).map((h) => text(h).replace(/\s*\*$/, '').toLowerCase())
    const rows: { line: number; get: (col: string) => string }[] = []
    ws.eachRow((r, line) => {
      if (line === 1) return
      const vals = (r.values as ExcelJS.CellValue[]).slice(1).map(text)
      if (!vals.some(Boolean)) return
      rows.push({ line, get: (col) => vals[head.findIndex((h) => h.startsWith(col))] ?? '' })
    })
    return rows
  }
  for (const r of sheet('Accounts')) {
    const name = r.get('account name')
    if (/delete this row/i.test(name)) continue
    const type = r.get('account type')
    out.push({ sheet: 'Accounts', line: r.line, kind: 'account', input: {
      name, accountType: type.toLowerCase() === 'consultant' && isArchitect(name) ? 'Architect' : type,
      coverage: r.get('coverage'), focusedSector: r.get('focused sector'), sapCustomerCode: r.get('sap customer code'),
      paymentTermId: termId(r.get('payment terms')), headOffice: city(r.get('head office')), regionalOffice: city(r.get('regional office')),
      turnoverCr: r.get('annual turnover').replace(/,/g, ''),
    } })
  }
  for (const r of sheet('Channel partners')) {
    const name = r.get('partner name')
    if (/delete this row/i.test(name)) continue
    out.push({ sheet: 'Channel partners', line: r.line, kind: 'partner', input: {
      name, sapCustomerCode: r.get('sap customer code'), isApplicator: yes(r.get('applicator')), isDistributor: yes(r.get('distributor')),
      paymentTermId: termId(r.get('payment terms')), turnoverCr: r.get('turnover').replace(/,/g, ''),
    } })
  }
  return out
}

class Rollback extends Error {}

async function main() {
  const [admin] = await db.select().from(users).where(and(eq(users.role, 'admin'), eq(users.active, true), notLike(users.email, '%@demo.test')))
    .orderBy(asc(users.id)).limit(1)
  if (!admin) throw new Error('No active admin to record as "added by"')
  const rows = await readFile()
  const existing = await db.select({ kind: companies.kind, name: companies.name }).from(companies)
  const have = new Set(existing.map((c) => `${c.kind}|${c.name.toLowerCase()}`))
  const errors: string[] = []
  const added = { account: 0, partner: 0 }
  const types: Record<string, number> = {}
  try {
    await db.transaction(async (tx) => {
      const t = tx as unknown as DB
      for (const r of rows) {
        const where = `${r.sheet} row ${r.line} (${r.input.name || 'no name'})`
        if (typeof r.input.paymentTermId === 'string') { errors.push(`${where}: payment terms ${r.input.paymentTermId} are not in the list`); continue }
        try {
          const c = await svc.createCompany(t, admin as PublicUser, r.kind, r.input, true)
          const key = `${r.kind}|${c.name.toLowerCase()}`
          if (have.has(key)) { errors.push(`${where}: “${c.name}” is already in the directory`); continue }
          have.add(key)
          added[r.kind]++
          if (r.kind === 'account') types[c.accountType || '(none)'] = (types[c.accountType || '(none)'] ?? 0) + 1
        } catch (e) {
          errors.push(`${where}: ${(e as Error).message}`)
        }
      }
      if (errors.length || !apply) throw new Rollback()
    })
  } catch (e) {
    if (!(e instanceof Rollback)) errors.push((e as Error).message)
  }
  console.log(`Rows read: ${rows.filter((r) => r.kind === 'account').length} accounts, ${rows.filter((r) => r.kind === 'partner').length} channel partners`)
  console.log('Account types:', types)
  if (errors.length) {
    console.log(`\n${errors.length} problem(s) — nothing was saved:`)
    for (const e of errors) console.log(' -', e)
  } else if (apply) console.log(`\nSaved: ${added.account} accounts and ${added.partner} channel partners (added by ${admin.name}).`)
  else console.log(`\nCheck passed: ${added.account} accounts and ${added.partner} channel partners would be added. Nothing was saved; run with --apply to save.`)
  await pool.end()
}

main().catch(async (e) => { console.error(e); await pool.end(); process.exit(1) })
