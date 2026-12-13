// Editable fields per entity, with light validation and type coercion.
const { LISTS, BUSINESS_SEGMENTS } = require('./lookups');

const t = (max = 200) => ({ type: 'text', max });
const n = () => ({ type: 'number' });
const e = (options) => ({ type: 'enum', options });
const month = () => ({ type: 'month' });

const ENTITIES = {
  deals: {
    client_name: t(), project_name: { ...t(), required: true }, state: t(80), city: t(80),
    account_id: { type: 'ref' },
    project_type: e(LISTS.projectTypes), project_cost_cr: n(), project_category: e(LISTS.projectCategories),
    business_segment: e(Object.keys(BUSINESS_SEGMENTS)), sub_segment: t(80),
    consultant: t(), pmc: t(), project_status: e(LISTS.projectStatuses), spec_status: e(LISTS.specStatuses),
    competitors: t(300), sales_status: e(LISTS.salesStatuses), epc_contractor: t(), applicator: t(), distributor: t(),
    product_segment: e(LISTS.productSegments), product_name: t(), area_of_application: e(LISTS.areasOfApplication),
    qty: n(), unit: e(LISTS.units), material_value_l: n(), expected_conv: month(), probability: n(),
    remarks: t(4000), contact_person: t(), contact_number: t(40),
    outcome_month: month(), quotation_value_l: n(), our_position: e(LISTS.positions), won_lost_against: t(),
    competitor_position: e(LISTS.positions), reason1: e(LISTS.winLossReasons), reason2: e(LISTS.winLossReasons),
    reason3: e(LISTS.winLossReasons), outcome_remarks: t(4000),
    must_win: { type: 'bool' }, support_required: t(500),
  },
  orders: {
    product_name: t(), material_qty: n(), material_unit: e(LISTS.units), price_per_unit: n(),
    billed_qty: n(), cy_proj_qty: n(), next3_proj_qty: n(), remarks: t(4000),
  },
  accounts: {
    name: { ...t(), required: true }, account_type: e(LISTS.accountTypes), coverage: e(LISTS.accountCoverage),
    state: t(80), city: t(80), ho_location: t(), ro_location: t(), focused_sector: e(LISTS.focusedSectors),
    annual_turnover_cr: n(), contracts_name: t(), contracts_phone: t(40), contracts_email: t(),
    purchase_name: t(), purchase_phone: t(40), purchase_email: t(), design_name: t(), design_phone: t(40),
    design_email: t(), remarks: t(4000),
  },
  channel_partners: {
    name: { ...t(), required: true }, partner_type: e(LISTS.channelTypes), state: t(80), city: t(80),
    ho_location: t(), major_segment: e(LISTS.productSegments), annual_turnover_l: n(), annual_potential_l: n(),
    ly_sales_l: n(), cy_plan_l: n(), ytd_sales_l: n(), contact1_name: t(), contact1_phone: t(40),
    contact2_name: t(), contact2_phone: t(40), remarks: t(4000),
  },
};

class ValidationError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

// Returns only known fields from `body`, coerced. With `partial`, missing fields are left out.
function clean(entity, body, { partial = false } = {}) {
  const defs = ENTITIES[entity];
  const out = {};
  for (const [key, def] of Object.entries(defs)) {
    if (!(key in (body || {}))) {
      if (!partial && def.required) throw new ValidationError(`${label(key)} is required`);
      continue;
    }
    let v = body[key];
    if (v === undefined) continue;
    switch (def.type) {
      case 'text':
        v = v == null ? '' : String(v).trim();
        if (v.length > def.max) throw new ValidationError(`${label(key)} is too long`);
        break;
      case 'number':
        if (v === '' || v == null) { v = null; break; }
        v = Number(v);
        if (!Number.isFinite(v)) throw new ValidationError(`${label(key)} must be a number`);
        if (v < 0) throw new ValidationError(`${label(key)} cannot be negative`);
        break;
      case 'enum':
        v = v == null ? '' : String(v).trim();
        if (v && !def.options.map(String).includes(v)) throw new ValidationError(`${label(key)} has an invalid value`);
        break;
      case 'month':
        v = v == null ? '' : String(v).trim();
        if (v && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new ValidationError(`${label(key)} must be a month (YYYY-MM)`);
        break;
      case 'bool':
        v = v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
        break;
      case 'ref':
        v = v === '' || v == null ? null : Number(v);
        if (v !== null && !Number.isInteger(v)) throw new ValidationError(`${label(key)} is invalid`);
        break;
    }
    if (def.required && (v === '' || v == null)) throw new ValidationError(`${label(key)} is required`);
    out[key] = v;
  }
  return out;
}

const label = (key) => key.replace(/_l$/, ' (lacs)').replace(/_cr$/, ' (crs)').replace(/_/g, ' ');

module.exports = { ENTITIES, clean, ValidationError };
