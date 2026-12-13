// Dropdown lists, mirroring the "Linkage" sheet and FUNNEL columns of the original tracker.
// Shared by the server (validation) and the browser (forms).

export const BUSINESS_SEGMENTS: Record<string, string[]> = {
  BUILDINGS: ['RESIDENTIAL', 'COMMERCIAL', 'IT PARK', 'HOSPITAL', 'DATA CENTRE', 'HOTEL', 'EDUCATION', 'OTHERS'],
  INDUSTRY: ['METAL PROCESSING', 'CHEMICAL PROCESSING', 'REFINERY', 'AUTOMOBILE', 'PHARMA', 'F&B', 'WAREHOUSE', 'OTHERS'],
  INFRA: ['BULLET TRAIN', 'METRO', 'RAILWAY', 'DEFENCE', 'AIRPORTS', 'ROAD & BRIDGES', 'PORTS', 'OTHERS'],
}

export const PRODUCT_SEGMENTS = ['WATERPROOFING', 'FLOORING', 'REPAIRS']

// Product family (catalogue) -> product segment used on the dashboard.
export const FAMILY_SEGMENT: Record<string, string> = {
  'Waterproofing System': 'WATERPROOFING',
  'Underground Constructions': 'WATERPROOFING',
  'Building Joints & Sealants': 'WATERPROOFING',
  'Industrial Flooring': 'FLOORING',
  'Repair & Restoration': 'REPAIRS',
  'Grouts & Anchors': 'REPAIRS',
  'Admixtures & Surface Treatments': 'REPAIRS',
  'Specialty Chemicals': 'REPAIRS',
}

export const SALES_STATUSES = ['IN-PROCESS', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST', 'NA']
export const OPEN_STATUSES = ['IN-PROCESS', 'QUOTED', 'NEGOTIATION']
export const SPECIFIED_STATUSES = ['CLASS1', 'CLASS2', 'APPROVED']

export const WIN_LOSS_REASONS = [
  'PRICE FACTOR', 'SPECIFICATION', 'PRODUCT COMPLIANCE', 'BRAND PULL', 'CREDENTIALS', 'SPEC BREAK',
  'TRI-PARTY WARRANTY', 'INHOUSE AGENCY', 'PA/PBA SELECTION', 'STAKEHOLDER INFLUENCE', 'SALES RINGFENCING',
  'SUPERIOR PRODUCT', 'BETTER SAMPLING', 'TECHNICAL SERVICES', 'PAST EXPERIENCE', 'KEY ACCOUNT MGMT', 'NA',
]
// Loss analysis buckets on the dashboard ("ON PRICE" / "ON SPECS" / "OTHERS").
export const PRICE_REASONS = ['PRICE FACTOR']
export const SPEC_REASONS = ['SPECIFICATION', 'PRODUCT COMPLIANCE', 'SPEC BREAK']

export const ROLES = ['sales', 'manager', 'admin'] as const
export type Role = (typeof ROLES)[number]

export const LISTS = {
  projectTypes: ['PRIVATE', 'GOVT'],
  projectCategories: ['MEDIUM', 'LARGE', 'MEGA', 'ULTRA MEGA'],
  projectStatuses: ['DESIGN', 'TENDERING', 'CONSTRUCTION', 'ON HOLD'],
  specStatuses: ['NOT APPROVED', 'GENERIC', 'CLASS1', 'CLASS2', 'APPROVED', 'NA'],
  salesStatuses: SALES_STATUSES,
  productSegments: PRODUCT_SEGMENTS,
  areasOfApplication: ['RAFT', 'BASEMENT', 'R WALL', 'PODIUM', 'TERRACE', 'WET AREAS', 'WATER BODIES',
    'COMM FLOORING', 'IND FLOORING', 'REPAIRS', 'OTHERS'],
  units: ['SQM', 'RMT', 'KGS', 'LTRS', 'MT', 'NOS'],
  probabilities: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
  positions: ['L1', 'L2', 'L3', 'L4', 'L5'],
  winLossReasons: WIN_LOSS_REASONS,
  accountTypes: ['DEVELOPER', 'EPC', 'CONTRACTOR', 'CONSULTANT', 'PMC', 'GOVT BODY', 'INDUSTRIAL', 'OTHERS'],
  accountCoverage: ['NATIONAL', 'REGIONAL', 'LOCAL'],
  focusedSectors: ['BUILDINGS', 'INDUSTRY', 'INFRA', 'MIXED'],
  channelTypes: ['PBA', 'PA', 'DISTRIBUTOR', 'DEALER'],
  productCategories: ['FOCUS PRODUCTS', 'STAR PRODUCTS', 'FIGHTER PRODUCTS'],
}

export const MUST_WIN_LIMIT = 10
