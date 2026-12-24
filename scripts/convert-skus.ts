// Converts scripts/data/price-list.tsv (read from "Price product for app.pdf": one row per SKU) into
// src/server/products.json, the product catalogue loaded into the Products master.
// Usage: node scripts/convert-skus.ts
//
// Columns: SAP code, description, pack type (BAG, PAC…), pack size, pack unit (Kg, Ltr, Mtr, Sqm), Category 1,
// Category 2, VAP (Yes / No: a filled "Value added products" cell), Focus / Star / Fighter, price per unit, price per pack.
// Category 3 is dropped. The price per unit is the tentative list price; the price per pack is unit price × pack size.
import { readFileSync, writeFileSync } from 'node:fs'

const UNITS: Record<string, string> = { Kg: 'Kg', Ltr: 'Ltr', Mtr: 'm', Sqm: 'm²' }
const SPELLING: Record<string, string> = { STRENGTHING: 'Strengthening' }
const KEEP_UPPER = new Set(['PU', 'EGF', 'MMA', 'ESD'])

/** One style for Category 2: Title Case, acronyms kept, "Primers-Epoxy based" → "Primers - Epoxy Based". */
function tidy(value: string) {
  if (!value || value.startsWith('FloArm')) return value // product-like text in a few rows: loaded as it is
  return value.replace(/\s*-\s*/g, ' - ').split(/\s+/)
    .map((w) => SPELLING[w.toUpperCase()] ?? (KEEP_UPPER.has(w.toUpperCase()) ? w.toUpperCase() : w === '-' ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ').replace('PU Based - Floor', 'PU Based Floor')
}

const [head, ...rows] = readFileSync('scripts/data/price-list.tsv', 'utf8').split('\n').filter(Boolean)
if (!head.startsWith('SAP code')) throw new Error('Unexpected header')
const out = rows.map((line) => {
  const [sap, name, packType, packSize, packUnit, family, category2, vap, focus, pricePerUnit, pricePerPack] = line.split('\t')
  const unit = UNITS[packUnit]
  if (!unit) throw new Error(`Unknown pack unit: ${line}`)
  const size = Number(packSize), rate = Number(pricePerUnit)
  if (!(size > 0) || !(rate >= 0)) throw new Error(`Bad pack size or price: ${line}`)
  if (Math.abs(rate * size - Number(pricePerPack)) > 0.6) throw new Error(`Price per pack ≠ unit price × pack size: ${line}`)
  return { sap, name: name.trim(), packType, packSize: size, unit, rate, family, category2: tidy(category2), vap: vap === 'Yes', focus }
})
if (new Set(out.map((p) => p.sap)).size !== out.length) throw new Error('Duplicate SAP codes')
writeFileSync('src/server/products.json', JSON.stringify(out, null, 1) + '\n')
console.log(`${out.length} SKUs written to src/server/products.json`)
