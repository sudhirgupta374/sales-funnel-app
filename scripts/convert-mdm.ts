// Converts scripts/data/material-mdm.txt (rows copied from "Material MDM for Sales funnel.pdf") into
// src/server/products.json, the catalogue seeded into the Products master.
// Usage: node scripts/convert-mdm.ts
//
// Each row is: name, unit, rate, Category 1, Category 2, Category 3, VAP/No, Focus/Star/Fighter Products.
// Category 3 is dropped. Category 2 has no delimiter in the source, so it is matched against the known values.
import { readFileSync, writeFileSync } from 'node:fs'

const FAMILIES = [
  'Waterproofing System', 'Admixtures & Surface Treatments', 'Grouts & Anchors', 'Industrial Flooring',
  'Repair & Restoration', 'Building Joints & Sealants',
]
const CATEGORY2 = [
  'Cementitious', 'Acrylic Based', 'Crystalline', 'Crystalline Based', 'Membranes', 'Others', 'Primers',
  'Integral Waterproofing', 'Liquid applied polyurethane membrane', 'Liquid Membrane', 'Water stops', 'External Coatings',
  'Heat Reducing Coating', 'Cementitious Grouts', 'Injection Grouts Epoxy', 'Epoxy Grouts', 'Anchors',
  'INJECTION GROUTS POLYURETHANE BASED', 'Epoxy Based Underlays', 'Epoxy Based Coatings', 'Anti dust coating',
  'Protective Coatings', 'FloArm Coat EGF', 'FloArm Coat MMA 100(Grey):-20Kgs', 'PU Based Wall Coating', 'PU',
  'PU Based Floor Coating', 'Car parking Epoxy based', 'PU based car parking', 'Repair mortars', 'Epoxy colour paste',
  'Primers-Epoxy based', 'Dry shake metallic floor hardener', 'Floor Hardeners', 'Epoxy Based Floor Toppings', 'PU filler',
  'Epoxy primer', 'Screeds', 'Primers-Solvent based', 'Primers-Water based', 'Floor Sealers', 'Conductive Floorings',
  'Epoxy based Insulator Floorings', 'Dissipative Floorings', 'Cementitious Underlays', 'Amine based hardener',
  'PU Based- Floor Toppings', 'Epoxy', 'ADHESIVES', 'Bonding Agents', 'Moisture insensitive', 'STRUCTURAL STRENGTHING',
  'Sacrificial Anode', 'Refurbish mortar', 'Micro Concrete', 'Surface Preparation', 'Instant Plugging Mortar',
  'Screed Modifier', 'Sealants', 'Expansion Tapes', 'Flexi Tapes', 'Waterbar',
].sort((a, b) => b.length - a.length) // longest first, so "Crystalline Based" wins over "Crystalline"

const UNITS: Record<string, string> = { Kg: 'Kg', 'Sq m': 'm²', m: 'm' }
const SPELLING: Record<string, string> = { STRENGTHING: 'Strengthening' }
const KEEP_UPPER = new Set(['PU', 'EGF', 'MMA'])

/** One style for Category 2: Title Case, acronyms kept, "Primers-Epoxy based" → "Primers - Epoxy Based". */
function tidy(value: string) {
  if (value.startsWith('FloArm')) return value // product-like text in two rows: loaded as it is
  return value.replace(/\s*-\s*/g, ' - ').replace(/ - (?=\S)/g, ' - ').split(/\s+/)
    .map((w) => SPELLING[w.toUpperCase()] ?? (KEEP_UPPER.has(w.toUpperCase()) ? w.toUpperCase() : w === '-' ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ').replace('PU Based - Floor', 'PU Based Floor')
}

const ROW = /^(.+?)\s?(Kg|Sq m|m) ([\d,]+\.\d{2}) (.+) (VAP|No) (Focus|Star|Fighter) Products$/
const out = []
for (const line of readFileSync('scripts/data/material-mdm.txt', 'utf8').split('\n').filter(Boolean)) {
  const m = ROW.exec(line.trim())
  if (!m) throw new Error(`Cannot read: ${line}`)
  const [, name, unit, rate, rest, vap, focus] = m
  const family = FAMILIES.find((f) => rest.startsWith(f + ' '))
  if (!family) throw new Error(`Unknown Category 1: ${line}`)
  const after = rest.slice(family.length + 1)
  const cat2 = CATEGORY2.find((c) => after === c || after.startsWith(c + ' '))
  if (!cat2) throw new Error(`Unknown Category 2: ${line}`)
  out.push({
    name: name.trim(), unit: UNITS[unit], rate: Number(rate.replace(/,/g, '')), family, category2: tidy(cat2),
    vap: vap === 'VAP', focus: `${focus} Products`,
  })
}
const names = new Set(out.map((p) => p.name))
if (names.size !== out.length) throw new Error('Duplicate product names')
writeFileSync('src/server/products.json', JSON.stringify(out, null, 1) + '\n')
console.log(`${out.length} products written to src/server/products.json`)
