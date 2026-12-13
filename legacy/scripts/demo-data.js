// Loads (or removes) sample data for trying the app out.
//   npm run demo:load     add demo team, accounts, partners, deals, orders
//   npm run demo:remove   delete everything owned by the demo team
// Demo users all have emails ending in @demo.test and the password "demo1234".
// Your own accounts and records are never touched.
const { openDb, tx } = require('../src/db');
const { hashPassword } = require('../src/auth');
const { clean } = require('../src/fields');
const { monthKey, addMonths } = require('../src/metrics');

const DOMAIN = '@demo.test';
const PASSWORD = 'demo1234';
const db = openDb();
const mode = process.argv[2];

const demoIds = () => db.prepare(`SELECT id FROM users WHERE email LIKE ?`).all(`%${DOMAIN}`).map((u) => u.id);

function remove() {
  const ids = demoIds();
  if (!ids.length) return console.log('No demo data found.');
  const list = ids.join(',');
  tx(db, () => {
    db.exec(`DELETE FROM deals WHERE owner_id IN (${list})`); // orders + activity cascade
    db.exec(`UPDATE deal_activity SET user_id = NULL WHERE user_id IN (${list})`);
    db.exec(`DELETE FROM accounts WHERE owner_id IN (${list})`);
    db.exec(`DELETE FROM channel_partners WHERE owner_id IN (${list})`);
    db.exec(`DELETE FROM sessions WHERE user_id IN (${list})`);
    db.exec(`DELETE FROM users WHERE id IN (${list})`);
  });
  console.log(`Removed the demo team (${ids.length} users) and all their records.`);
}

function load() {
  if (demoIds().length) {
    console.log('Demo data is already loaded. Run "npm run demo:remove" first to reload it.');
    return;
  }
  const now = monthKey(new Date());
  const m = (n) => addMonths(now, n);
  const hash = hashPassword(PASSWORD);

  tx(db, () => {
    // ---------- team ----------
    const users = {};
    const addUser = (key, name, role, territory) => {
      const r = db.prepare(`INSERT INTO users (name, email, password_hash, role, region, cluster, territory)
        VALUES (?, ?, ?, ?, 'WEST1', 'MUMBAI', ?)`).run(name, `${key}${DOMAIN}`, hash, role, territory);
      users[key] = Number(r.lastInsertRowid);
    };
    addUser('manager', 'Priya Nair (demo)', 'manager', '');
    addUser('satilal', 'Satilal Chavan (demo)', 'sales', 'CS_Navi Mumbai');
    addUser('vinayak', 'Vinayak Patil (demo)', 'sales', 'CS_Central Mumbai');
    addUser('aman', 'Aman Patel (demo)', 'sales', 'CS_North Mumbai');
    addUser('akshay', 'Akshay Chandorkar (demo)', 'sales', 'CS_Repair Mumbai');

    const insert = (table, owner, data) => {
      const row = { ...clean(table, data), owner_id: users[owner] };
      const keys = Object.keys(row);
      const r = db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
      return Number(r.lastInsertRowid);
    };

    // ---------- accounts ----------
    const acc = {};
    const accounts = [
      ['vinayak', { name: 'Lodha Group (Macrotech Developers)', account_type: 'DEVELOPER', coverage: 'NATIONAL', focused_sector: 'BUILDINGS', city: 'Mumbai', state: 'Maharashtra', ho_location: 'Mumbai', annual_turnover_cr: 13000, purchase_name: 'Rahul Mehta', purchase_phone: '9800000001', purchase_email: 'rahul.mehta@example.com', design_name: 'Neha Shah', design_phone: '9800000002' }],
      ['aman', { name: 'Kalpataru Limited', account_type: 'DEVELOPER', coverage: 'REGIONAL', focused_sector: 'BUILDINGS', city: 'Mumbai', state: 'Maharashtra', ho_location: 'Mumbai', annual_turnover_cr: 4000, contracts_name: 'Sanjay Kulkarni', contracts_phone: '9800000003' }],
      ['satilal', { name: 'L&T Constructions', account_type: 'EPC', coverage: 'NATIONAL', focused_sector: 'MIXED', city: 'Mumbai', state: 'Maharashtra', ho_location: 'Chennai', ro_location: 'Mumbai', annual_turnover_cr: 100000, purchase_name: 'K. Raman', purchase_phone: '9800000004' }],
      ['satilal', { name: 'Arwade Infra', account_type: 'EPC', coverage: 'NATIONAL', focused_sector: 'MIXED', city: 'Pune', state: 'Maharashtra', ho_location: 'Pune', annual_turnover_cr: 1000, purchase_name: 'Amit Khot', purchase_phone: '9800000005' }],
      ['vinayak', { name: 'K Raheja Corp', account_type: 'DEVELOPER', coverage: 'NATIONAL', focused_sector: 'BUILDINGS', city: 'Mumbai', state: 'Maharashtra', annual_turnover_cr: 3500 }],
      ['akshay', { name: 'MCGM', account_type: 'GOVT BODY', coverage: 'LOCAL', focused_sector: 'MIXED', city: 'Mumbai', state: 'Maharashtra', contracts_name: 'Executive Engineer (Bldg)', contracts_phone: '9800000006', remarks: 'Tenders published on the MCGM e-tender portal.' }],
    ];
    for (const [owner, a] of accounts) acc[a.name.split(' ')[0]] = insert('accounts', owner, a);

    // ---------- channel partners ----------
    const partners = [
      ['satilal', { name: 'Aqua Floor Solutions', partner_type: 'PBA', major_segment: 'FLOORING', city: 'Mumbai', ho_location: 'Mumbai', annual_turnover_l: 600, annual_potential_l: 120, ly_sales_l: 31, cy_plan_l: 40, ytd_sales_l: 23.9, contact1_name: 'Yogesh', contact1_phone: '9800000011' }],
      ['satilal', { name: 'Badri Coatings', partner_type: 'PA', major_segment: 'WATERPROOFING', city: 'Pune', ho_location: 'Pune', annual_potential_l: 60, ly_sales_l: 14, cy_plan_l: 20, ytd_sales_l: 6, contact1_name: 'Madhusudan', contact1_phone: '9800000012' }],
      ['aman', { name: 'Headway Waterproofing', partner_type: 'PA', major_segment: 'WATERPROOFING', city: 'Thane', annual_potential_l: 80, ly_sales_l: 22, cy_plan_l: 30, ytd_sales_l: 27.5, contact1_name: 'Harish', contact1_phone: '9800000013' }],
      ['vinayak', { name: 'Safe Enterprises', partner_type: 'PBA', major_segment: 'WATERPROOFING', city: 'Mumbai', annual_potential_l: 150, ly_sales_l: 48, cy_plan_l: 60, ytd_sales_l: 41, contact1_name: 'Imran', contact1_phone: '9800000014' }],
      ['akshay', { name: 'Erocare Engineers', partner_type: 'PA', major_segment: 'REPAIRS', city: 'Navi Mumbai', annual_potential_l: 50, ly_sales_l: 9, cy_plan_l: 15, ytd_sales_l: 4.2, contact1_name: 'Prakash', contact1_phone: '9800000015' }],
    ];
    for (const [owner, p] of partners) insert('channel_partners', owner, p);

    // ---------- deals ----------
    const B = 'BUILDINGS', I = 'INDUSTRY', N = 'INFRA', WP = 'WATERPROOFING', FL = 'FLOORING', RP = 'REPAIRS';
    const deals = [
      // Open funnel — Satilal (Navi Mumbai: data centres & industry)
      ['satilal', { project_name: 'STT DC 2, Navi Mumbai', client_name: 'STT', city: 'Navi Mumbai', business_segment: B, sub_segment: 'DATA CENTRE', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 650, project_status: 'CONSTRUCTION', spec_status: 'GENERIC', competitors: 'Cipy, Sika', consultant: 'Jacobs', pmc: 'JLL', epc_contractor: 'Bluestar', product_segment: FL, product_name: 'FLOARM TOP SL1-ST-1610 WHITE:-32KGS', area_of_application: 'IND FLOORING', qty: 15000, unit: 'SQM', material_value_l: 154.7, expected_conv: m(0), probability: 0.7, sales_status: 'NEGOTIATION', applicator: 'Aqua Floor Solutions', contact_person: 'Site PM', contact_number: '9800000101', must_win: 1, support_required: 'Pricing approval for 8% discount', remarks: 'Final negotiation with PMC; sample panel approved.' }],
      ['satilal', { project_name: 'Sify ESR DC', client_name: 'Sify', city: 'Navi Mumbai', business_segment: B, sub_segment: 'DATA CENTRE', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 550, project_status: 'CONSTRUCTION', spec_status: 'GENERIC', competitors: 'Sika', consultant: 'P G Patki', product_segment: WP, product_name: 'AQUAARM SPU SPL:-25KGS', area_of_application: 'TERRACE', qty: 3500, unit: 'SQM', material_value_l: 22.5, expected_conv: m(1), probability: 0.5, sales_status: 'QUOTED', account: 'Arwade', applicator: 'Badri Coatings' }],
      ['satilal', { project_name: 'Airport Operations Building', client_name: 'NMIAL', city: 'Navi Mumbai', business_segment: N, sub_segment: 'AIRPORTS', project_type: 'PRIVATE', project_category: 'ULTRA MEGA', project_cost_cr: 16000, project_status: 'CONSTRUCTION', spec_status: 'CLASS2', competitors: 'Fosroc, Sika', product_segment: RP, product_name: 'ARMGROUT M-65(E):-30KGS', area_of_application: 'OTHERS', material_value_l: 45, expected_conv: m(-1), probability: 0.4, sales_status: 'QUOTED', account: 'L&T', remarks: 'Was expected last month — follow up with L&T purchase.' }],
      ['satilal', { project_name: 'Veritas DC 2', client_name: 'Veritas', city: 'Navi Mumbai', business_segment: B, sub_segment: 'DATA CENTRE', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 400, project_status: 'TENDERING', spec_status: 'NOT APPROVED', product_segment: WP, product_name: 'AQUAARM SUPERFLEX:-35KGS', area_of_application: 'RAFT', qty: 8000, unit: 'SQM', material_value_l: 40, expected_conv: m(3), probability: 0.3, sales_status: 'IN-PROCESS', must_win: 1, support_required: 'Technical presentation to consultant' }],
      // Vinayak (Central Mumbai: residential towers)
      ['vinayak', { project_name: 'Lodha Worli Tower C', client_name: 'Lodha Group', city: 'Mumbai', business_segment: B, sub_segment: 'RESIDENTIAL', project_type: 'PRIVATE', project_category: 'MEGA', project_cost_cr: 3200, project_status: 'CONSTRUCTION', spec_status: 'CLASS1', competitors: 'Fosroc, Krishna Conchem, Sika', consultant: 'Vilas Desai & Associates', epc_contractor: 'L&T Constructions', product_segment: WP, product_name: 'AQUAARM TOP GUARD:-40KGS', area_of_application: 'PODIUM', qty: 22000, unit: 'SQM', material_value_l: 80, expected_conv: m(2), probability: 0.6, sales_status: 'NEGOTIATION', account: 'Lodha', distributor: 'Safe Enterprises', must_win: 1, support_required: 'Tri-party warranty' }],
      ['vinayak', { project_name: 'Raheja Commercial, Worli', client_name: 'K Raheja Corp', city: 'Mumbai', business_segment: B, sub_segment: 'COMMERCIAL', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 900, project_status: 'DESIGN', spec_status: 'NOT APPROVED', product_segment: WP, product_name: 'AQUAARM LATEX 45:-20LTR', area_of_application: 'WET AREAS', qty: 6000, unit: 'SQM', material_value_l: 18, expected_conv: m(6), probability: 0.3, sales_status: 'IN-PROCESS', account: 'K' }],
      ['vinayak', { project_name: 'Lodha Palava Phase 4', client_name: 'Lodha Group', city: 'Palava', business_segment: B, sub_segment: 'RESIDENTIAL', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 750, project_status: 'TENDERING', spec_status: 'GENERIC', product_segment: FL, product_name: 'FLOARM COAT EFG:-4KGS', area_of_application: 'COMM FLOORING', qty: 9000, unit: 'SQM', material_value_l: 27, expected_conv: m(1), probability: 0.4, sales_status: 'QUOTED', account: 'Lodha' }],
      // Aman (North Mumbai)
      ['aman', { project_name: 'Kalpataru Parkcity, Thane', client_name: 'Kalpataru Limited', city: 'Thane', business_segment: B, sub_segment: 'RESIDENTIAL', project_type: 'PRIVATE', project_category: 'MEGA', project_cost_cr: 2400, project_status: 'CONSTRUCTION', spec_status: 'CLASS2', product_segment: WP, product_name: 'AQUAARM SPU SPL:-25KGS', area_of_application: 'TERRACE', qty: 30000, unit: 'SQM', material_value_l: 95, expected_conv: m(0), probability: 0.8, sales_status: 'NEGOTIATION', account: 'Kalpataru', applicator: 'Headway Waterproofing' }],
      ['aman', { project_name: 'Hotel Sahar Extension', client_name: 'Private hotel group', city: 'Mumbai', business_segment: B, sub_segment: 'HOTEL', project_type: 'PRIVATE', project_category: 'MEDIUM', project_cost_cr: 120, project_status: 'DESIGN', spec_status: 'NOT APPROVED', product_segment: WP, product_name: 'AQUAARM PROOF IWP-10:-20LTR', area_of_application: 'BASEMENT', material_value_l: 8.5, expected_conv: m(4), probability: 0.2, sales_status: 'IN-PROCESS' }],
      ['aman', { project_name: 'Mira Road Residential', client_name: 'Local developer', city: 'Mira-Bhayandar', business_segment: B, sub_segment: 'RESIDENTIAL', project_type: 'PRIVATE', project_category: 'MEDIUM', project_cost_cr: 150, project_status: 'CONSTRUCTION', spec_status: 'GENERIC', product_segment: WP, product_name: 'AQUAARM SUPERFLEX:-35KGS', area_of_application: 'WET AREAS', material_value_l: 6, expected_conv: m(-2), probability: 0.3, sales_status: 'IN-PROCESS', remarks: 'Client not responding — check if still live.' }],
      // Akshay (Repairs & govt)
      ['akshay', { project_name: 'MCGM Hospital Repairs, Sion', client_name: 'MCGM', city: 'Mumbai', business_segment: B, sub_segment: 'HOSPITAL', project_type: 'GOVT', project_category: 'LARGE', project_cost_cr: 300, project_status: 'TENDERING', spec_status: 'APPROVED', product_segment: RP, product_name: 'REARM REPAIR MORTAR PB:-25KGS', area_of_application: 'REPAIRS', material_value_l: 60, expected_conv: m(2), probability: 0.5, sales_status: 'QUOTED', account: 'MCGM', applicator: 'Erocare Engineers', must_win: 1, support_required: 'Approved-vendor letter' }],
      ['akshay', { project_name: 'Coastal Road Bridge Repairs', client_name: 'MCGM', city: 'Mumbai', business_segment: N, sub_segment: 'ROAD & BRIDGES', project_type: 'GOVT', project_category: 'MEGA', project_cost_cr: 1500, project_status: 'CONSTRUCTION', spec_status: 'CLASS1', product_segment: RP, product_name: 'ARMGROUT INJECT EP-LV:-4.5KGS', area_of_application: 'REPAIRS', material_value_l: 35, expected_conv: m(1), probability: 0.6, sales_status: 'NEGOTIATION', account: 'MCGM' }],
      ['akshay', { project_name: 'Refinery Tank Pad Repairs', client_name: 'Refinery (Chembur)', city: 'Mumbai', business_segment: I, sub_segment: 'REFINERY', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 200, project_status: 'CONSTRUCTION', spec_status: 'NOT APPROVED', product_segment: RP, product_name: 'REARM COAT CT:-6.9KGS', area_of_application: 'OTHERS', material_value_l: 14, expected_conv: m(3), probability: 0.3, sales_status: 'IN-PROCESS' }],

      // Won deals (feed the order book)
      ['satilal', { project_name: 'CTRLS DC 6&7', client_name: 'CTRLS', city: 'Navi Mumbai', business_segment: B, sub_segment: 'DATA CENTRE', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 550, spec_status: 'CLASS1', product_segment: WP, product_name: 'AQUAARM SPU SPL:-25KGS', area_of_application: 'TERRACE', qty: 10000, unit: 'SQM', material_value_l: 37.8, sales_status: 'WON', outcome_month: m(-3), quotation_value_l: 40, our_position: 'L1', reason1: 'SUPERIOR PRODUCT', reason2: 'TECHNICAL SERVICES', account: 'Arwade',
        order: { product_name: 'AQUAARM SPU SPL:-25KGS', material_qty: 18000, material_unit: 'KGS', price_per_unit: 210, billed_qty: 10000, cy_proj_qty: 5000, next3_proj_qty: 4000 } }],
      ['vinayak', { project_name: 'Lodha Bellissimo', client_name: 'Lodha Group', city: 'Mumbai', business_segment: B, sub_segment: 'RESIDENTIAL', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 800, spec_status: 'CLASS1', product_segment: WP, product_name: 'AQUAARM TOP GUARD:-40KGS', material_value_l: 52, sales_status: 'WON', outcome_month: m(-5), quotation_value_l: 55, our_position: 'L1', reason1: 'KEY ACCOUNT MGMT', account: 'Lodha',
        order: { product_name: 'AQUAARM TOP GUARD:-40KGS', material_qty: 26000, material_unit: 'KGS', price_per_unit: 200, billed_qty: 26000, cy_proj_qty: 0 } }],
      ['aman', { project_name: 'Kalpataru Vista', client_name: 'Kalpataru Limited', city: 'Thane', business_segment: B, sub_segment: 'RESIDENTIAL', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 600, spec_status: 'GENERIC', product_segment: FL, product_name: 'FLOARM COAT EFG:-4KGS', material_value_l: 30, sales_status: 'WON', outcome_month: m(-1), our_position: 'L1', reason1: 'PAST EXPERIENCE', account: 'Kalpataru',
        order: { product_name: 'FLOARM COAT EFG:-4KGS', material_qty: 6000, material_unit: 'KGS', price_per_unit: 500, billed_qty: 1200, cy_proj_qty: 2000, next3_proj_qty: 2500 } }],
      ['akshay', { project_name: 'MCGM School Building Repairs', client_name: 'MCGM', city: 'Mumbai', business_segment: B, sub_segment: 'EDUCATION', project_type: 'GOVT', project_category: 'MEDIUM', project_cost_cr: 40, spec_status: 'APPROVED', product_segment: RP, product_name: 'REARM SBR 45:-20LTR', material_value_l: 12, sales_status: 'WON', outcome_month: m(-2), reason1: 'CREDENTIALS', account: 'MCGM',
        order: { product_name: 'REARM SBR 45:-20LTR', material_qty: 4000, material_unit: 'LTRS', price_per_unit: 300, billed_qty: 1500, cy_proj_qty: 2500, next3_proj_qty: 2500 } }],

      // Lost deals (feed loss analysis and win-loss)
      ['vinayak', { project_name: 'Godrej & Boyce Plant Flooring', client_name: 'Godrej and Boyce', city: 'Mumbai', business_segment: I, sub_segment: 'METAL PROCESSING', project_type: 'PRIVATE', project_category: 'MEGA', project_cost_cr: 5000, spec_status: 'CLASS1', product_segment: FL, product_name: 'FLOARM ESF 2(M):-34KGS', material_value_l: 230, sales_status: 'LOST', outcome_month: m(-2), quotation_value_l: 295, our_position: 'L2', won_lost_against: 'Sika', competitor_position: 'L1', reason1: 'PRICE FACTOR', reason2: 'PRODUCT COMPLIANCE', outcome_remarks: 'Sika came in ~12% lower.' }],
      ['satilal', { project_name: 'AMNS Hazira Flooring', client_name: 'AMNS', city: 'Navi Mumbai', business_segment: I, sub_segment: 'METAL PROCESSING', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 1300, spec_status: 'CLASS1', product_segment: FL, product_name: 'FLOARM TOP SL1-ST-1610 WHITE:-32KGS', material_value_l: 210, sales_status: 'LOST', outcome_month: m(-1), quotation_value_l: 250, our_position: 'L4', won_lost_against: 'Cipy', competitor_position: 'L3', reason1: 'SPECIFICATION', outcome_remarks: 'Spec was written around Cipy system.' }],
      ['aman', { project_name: 'Dream Apex 24 High', client_name: 'Dream Apex', city: 'Mumbai', business_segment: B, sub_segment: 'RESIDENTIAL', project_type: 'PRIVATE', project_category: 'LARGE', project_cost_cr: 300, spec_status: 'GENERIC', product_segment: FL, product_name: 'FLOARM COAT EFG:-4KGS', material_value_l: 70, sales_status: 'LOST', outcome_month: m(0), quotation_value_l: 120, our_position: 'L2', won_lost_against: 'Ardex', competitor_position: 'L1', reason1: 'PRICE FACTOR' }],
      ['akshay', { project_name: 'BMC Ward Office Repairs', client_name: 'MCGM', city: 'Mumbai', business_segment: B, sub_segment: 'OTHERS', project_type: 'GOVT', project_category: 'MEDIUM', project_cost_cr: 25, spec_status: 'NOT APPROVED', product_segment: RP, product_name: 'REARM REPAIR MORTAR PB:-25KGS', material_value_l: 9, sales_status: 'LOST', outcome_month: m(-4), won_lost_against: 'Fosroc', reason1: 'INHOUSE AGENCY', account: 'MCGM' }],
    ];

    const log = db.prepare('INSERT INTO deal_activity (deal_id, user_id, note) VALUES (?, ?, ?)');
    for (const [owner, d] of deals) {
      const { order, account, ...fields } = d;
      if (account) fields.account_id = acc[account];
      const id = insert('deals', owner, fields);
      log.run(id, users[owner], `Deal created (${fields.sales_status})`);
      if (fields.remarks) log.run(id, users[owner], fields.remarks);
      if (fields.must_win) log.run(id, users.manager, 'Added to must-win list');
      if (fields.sales_status === 'WON' || fields.sales_status === 'LOST') log.run(id, users[owner], `Status changed NEGOTIATION → ${fields.sales_status}`);
      if (order) {
        const o = { ...clean('orders', order), deal_id: id };
        const keys = Object.keys(o);
        db.prepare(`INSERT INTO orders (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => o[k]));
      }
    }
  });

  console.log(`Demo data loaded. Sign in with any of these (password: ${PASSWORD}):
  manager${DOMAIN}   Priya Nair      manager — sees the whole team
  satilal${DOMAIN}   Satilal Chavan  sales — CS_Navi Mumbai
  vinayak${DOMAIN}   Vinayak Patil   sales — CS_Central Mumbai
  aman${DOMAIN}      Aman Patel      sales — CS_North Mumbai
  akshay${DOMAIN}    Akshay Chandorkar sales — CS_Repair Mumbai
Your own admin login also sees all of it. Remove it all later with: npm run demo:remove`);
}

if (mode === 'remove') remove();
else if (mode === 'load') load();
else console.log('Usage: node scripts/demo-data.js load|remove');
