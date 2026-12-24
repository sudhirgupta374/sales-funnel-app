# Sales log: specification (draft for sign-off)

Status: **draft, not built**. Dashboards, OIH (order in hand), the full Won/Lost flow, winning probability and the material-value formula beyond the interim rule are out of scope and will be designed later.

---

## 1. Structure

```
PROJECT                      one building / site, owned by one salesperson
└── OPPORTUNITY (1..n)       one package or tender on that project
    └── APPLICATION AREA (1..n)    e.g. Toilet, 10,000 m²
        └── PRODUCT LINE (1..n)    e.g. AquaArm 2C-P @ 2 kg/m² → 20,000 kg → ₹19.79 L
```

Values roll up: product line → application area → opportunity → project.

---

## 2. Project

| Field | Input | Rule |
|---|---|---|
| Project name | typed | required; duplicate check across **all** projects (see §7) |
| Owner | salesperson | required; defaults to the person creating it; managers/admins can reassign |
| Account | dropdown, Accounts master | required |
| Project type | dropdown, master | |
| Project cost (₹ Cr) | typed | required; must be ≥ ₹20 Cr (the lowest category's lower limit) |
| Project category | **automatic** | from the Project-category master ranges; recalculated whenever the ranges change |
| Business segment | dropdown, master | required |
| Business sub-segment | dropdown, master | filtered by the chosen segment |
| Consultant / Architect | dropdown, master | |
| PMC | dropdown, master | |
| EPC / Civil contractor | dropdown, master | |
| Project status | dropdown, master | |
| Key contact person | typed | one name |
| Contact number | typed | |
| Must-win | tick | see §6 |
| Remarks | typed | |

**Contacts link:** the project page has a "Contacts" link that opens every contact of every company on the project (account, consultant, PMC, EPC, and the applicators and distributors on its opportunities), grouped by company.

No start date or duration on the project (they move to OIH).

---

## 3. Opportunity (many per project)

| Field | Input | Rule |
|---|---|---|
| Opportunity name | typed | short label, e.g. "Basement waterproofing", "Tower A flooring" |
| Sales status | dropdown, Sales-status master | required; default IN-PROCESS; drives the flow (§5) |
| Expected conversion month | month | required while the status is Open; flagged "overdue" once past |
| Specification status | dropdown, master | |
| Competitors | multi-select, Competitor master | several per opportunity |
| PA / Applicator | dropdown, Applicators master | |
| PBA / Distributor | dropdown, Distributors master | |
| Remarks | typed | |
| Winning probability | — | later |

Owner and must-win come from the project.

---

## 4. Application areas and product lines

Entry screen (one opportunity at a time; option **b**: the area is typed once, products nest under it):

| # | Application area | Area qty | Area unit | Product | Product unit | Consumption | Product qty | Rate (₹/unit) | Value (₹ L) | Segment |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Toilet | 10,000 | m² | AquaArm 2C-P | Kg *(auto)* | 2 kg/m² *(unit auto)* | 20,000 *(auto)* | 98.96 *(auto, editable)* | 19.79 *(auto)* | WATERPROOFING *(auto)* |
| | | | | AquaArm Primer EPW-44 | Kg | 0.2 kg/m² | 2,000 | 274.10 | 5.48 | WATERPROOFING |
| | **+ Add product** | | | | | | | | | |
| **+ Add application area** | | | | | | | | | | |

Rules:
- Application area: dropdown (master); area qty > 0; area unit from the Units master (area units only).
- Product: dropdown (Product master, active products only, searchable).
- Product unit, product segment and rate come from the product master (segment via Category 1, see §7).
- **Consumption** is typed for every line (no standard consumption in the master). Wastage is included in it. Its unit is shown automatically as *product unit / area unit*.
- **Product qty** = area qty × consumption.
- **Rate** defaults to the master's average rate per unit and can be changed on the line (the master rate stays visible beside it).
- **Line value (₹ lakhs)** = product qty × rate ÷ 1,00,000. *Interim rule until the material-value discussion.*
- Area value = sum of its lines; opportunity value = sum of its areas; project value = sum of its opportunities (shown as total and open).

---

## 5. Sales status and what each status does

Statuses live in a master. Each belongs to a **stage**: Open, Won, Lost or Dropped.

| Status | Stage | Locked? | What happens |
|---|---|---|---|
| IN-PROCESS | Open | locked | default for a new opportunity |
| QUOTED | Open | editable, not deletable | none |
| NEGOTIATION | Open | editable, not deletable | none |
| WON | Won | locked | moves to the **Won list** (interim, until OIH is designed) |
| LOST | Lost | locked | asks for main reason (Lost-reasons master, required) and lost month; moves to the **Lost orders** list |
| DROPPED | Dropped | locked | project cancelled / on hold; remark required; leaves the funnel, not counted as a loss |

- Locked statuses can't be renamed or deleted. Admins can add new statuses (always Open stage) and rename them; nothing is ever deleted; every change is logged.
- Won, Lost and Dropped opportunities become read-only (areas locked; other details editable by managers only). The owner or a manager can change the status of a closed opportunity directly (e.g. WON → LOST, or back to Open) with a required reason, which is logged. *(Changed in round 2.)*

---

## 6. Must-win

- Set on the project.
- Maximum 10 must-win projects per cluster.
- Allowed only while the project has at least one Open opportunity; switched off automatically when none is left.

---

## 7. Masters

### Who maintains what

| Master | Who can add | Who can edit / deactivate | Notes |
|---|---|---|---|
| Accounts | sales, manager, admin | admin | duplicate check; contacts |
| Consultants / Architects | sales, manager, admin | admin | duplicate check; contacts |
| PMCs | sales, manager, admin | admin | duplicate check; contacts |
| EPC / Civil contractors | sales, manager, admin | admin | duplicate check; contacts |
| Applicators (PA) | sales, manager, admin | admin | duplicate check; contacts |
| Distributors (PBA) | sales, manager, admin | admin | duplicate check; contacts |
| Competitors | admin | admin | |
| Products | admin | admin | see below |
| Product segments (Category 1 → segment mapping), project types, project statuses, business segments & sub-segments, application areas, units, specification statuses, lost reasons | admin | admin | |
| Project categories | admin | admin | cost ranges |
| Sales statuses | admin | admin (not locked ones) | see §5 |

- Nothing referenced by a project is ever deleted; it is **deactivated** (hidden from dropdowns, kept in history).
- Every master change is recorded: who, when, old value, new value.

### Duplicate check (the six company masters, and project names)

Names are compared after normalising: lower-case, punctuation removed, and common suffixes ignored (Pvt, Private, Ltd, Limited, LLP, India, Co, & Associates…). If an existing name is ~90% similar, the user sees the matches and must either pick one or confirm "create anyway". For project names the match shows only the project name and its owner.

### Company masters (all six)

Name (required), city, remarks, active; plus **contacts**: name, designation, phone, email (designations will be standardised later). The Accounts master keeps its current extra fields (type, coverage, state, HO/RO location, focused sector, turnover).

### Product master

From *Material MDM for Sales funnel*:

| Field | Source |
|---|---|
| Product name | MDM |
| Unit (Kg, m, m²) | MDM |
| Avg rate per unit (₹) | MDM |
| Category 1 (product family) | MDM |
| Product segment | **automatic** from Category 1 (mapping below) |
| Category 2 | MDM |
| Value-added product (VAP / No) | MDM |
| Category (Focus / Star / Fighter) | MDM |
| Active | |

Price is kept **per product unit only** (₹/Kg, ₹/m, ₹/m²); no pack sizes or pack prices.

Category 3 from the MDM is not kept. Category 2 text is tidied to one consistent style (capitalisation and spelling); values are otherwise loaded exactly as in the MDM.

**Product segment mapping** (admin master; drives the segment on every line and, later, the dashboards):

| Category 1 (product family) | Product segment |
|---|---|
| Waterproofing System | WATERPROOFING |
| Building Joints & Sealants | WATERPROOFING |
| Admixtures & Surface Treatments | WATERPROOFING |
| Industrial Flooring | FLOORING |
| Repair & Restoration | REPAIRS |
| Grouts & Anchors | REPAIRS |

The MDM list **replaces** the current 288-product catalogue.

### Project categories

| Category | From (₹ Cr, inclusive) | To (₹ Cr, exclusive) |
|---|---|---|
| Mid-size | 20 | 100 |
| Large | 100 | 2,000 |
| Mega | 2,000 | 10,000 |
| Ultra Mega | 10,000 | — |

Projects under ₹20 Cr can't be created.

### Starting values for the other masters (from the current tracker; admin can change)

- Project types: PRIVATE, GOVT
- Project statuses: DESIGN, TENDERING, CONSTRUCTION, ON HOLD
- Business segments → sub-segments: BUILDINGS (Residential, Commercial, IT Park, Hospital, Data Centre, Hotel, Education, Others); INDUSTRY (Metal processing, Chemical processing, Refinery, Automobile, Pharma, F&B, Warehouse, Others); INFRA (Bullet train, Metro, Railway, Defence, Airports, Road & bridges, Ports, Others)
- Specification statuses: NOT APPROVED, GENERIC, CLASS1 ✓, CLASS2 ✓, APPROVED ✓, NA (✓ = counts as specified)
- Application areas: RAFT, BASEMENT, R WALL, PODIUM, TERRACE, WET AREAS, WATER BODIES, COMM FLOORING, IND FLOORING, REPAIRS, OTHERS
- Units: m², rmt, nos (area); Kg, m, m² (product). One master, each unit tagged area and/or product.
- Lost reasons: Price factor, Specification, Product compliance, Brand pull, Credentials, Spec break, Tri-party warranty, In-house agency, PA/PBA selection, Stakeholder influence, Sales ring-fencing, Others

---

## 8. Who sees what

| | Sales | Manager | Admin |
|---|---|---|---|
| Projects | own only | all | all |
| Create / edit projects | own | all | all |
| Reassign owner | — | yes | yes |
| Change status of a closed opportunity (with reason) | own | yes | yes |
| Masters | add company entries | add company entries | everything |

---

## 9. Screens

1. **Projects** (replaces Deals): search and filters (owner, account, business segment, product segment, category, status stage, conversion month); columns: project, account, owner, category, cost, open opportunities, open value (₹ L), nearest conversion month, must-win.
2. **New project**: the project form; after saving, opens the project page.
3. **Project page**: project details (editable), Contacts link, list of opportunities (status, conversion month, value) with "+ Add opportunity", activity log.
4. **Opportunity**: its fields plus the application-area / product grid (§4) with live totals.
5. **Won list** and **Lost orders** (interim): one row per opportunity with project, owner, value, month and, for Lost, the reason.
6. **Masters**: one page per master; company masters open to everyone, the rest to admins.
7. **Project contacts**: all contacts of the companies on a project.

Activity log on the project: notes plus automatic entries for status, owner, value and must-win changes, each tagged with its opportunity where relevant.

---

## 10. Changeover

- Current demo deals and orders are removed; a new demo in the project → opportunity → area → product shape is loaded. Your admin account stays.
- The current Dashboard, Funnel, Order book, Win/Loss and Must-win pages are built on the old deal model. Until dashboards are redesigned they are hidden, except Must-win, which is rebuilt on projects.
- Accounts move into the new Accounts master; channel partners are split into Applicators (PA) and Distributors (PBA).

## Round 2 change requests (19 Dec 2026, from first hands-on review)

Status: built on the test database (19 Dec 2026), awaiting your review.

1. Application areas need a proper master (details to be agreed).
2. Every dropdown gets a search box (type to filter).
3. A closed opportunity can move straight from WON to LOST (today it must be reopened to an open status first).
4. Breadcrumbs on every page below the lists (e.g. Projects › Project › Opportunity › Area).
5. Product segment is not shown in the product-entry grid (it wastes space); it stays in the data and reports.
6. After saving, the app returns to the previous screen.
7. Less information per screen: drill down Project → Opportunity → Application area; activity and notes hidden behind a button. Layout to be agreed.

### Round 2 decisions (19 Dec 2026)

- Projects list: filters move behind a "Filters" button (with a count of active filters).
- Activity opens in a side panel.
- Notes at two levels: project notes and opportunity notes. Opportunity notes also appear on the project. A floating "Note" button on project and opportunity pages pops up a quick note box for the page you're on.
- Status changes get their own "Change status" button and small form.
- Application areas are inline on the opportunity page (no separate area page). Saved areas are read-only until "Edit" is pressed, to prevent accidental changes.
- Application areas master gets a default unit (admin-editable); picking the area fills in its unit.
- Status of a closed opportunity can be changed directly (e.g. WON → LOST) by its owner or a manager/admin, with a required reason recorded in the activity log.
- After creating a project, the app opens that project's page, ready to add the first opportunity.

## Round 3 (19 Dec 2026)

Status: built on the test database, awaiting your review.

- **Tidy names.** Masters are kept in sentence case ("Wet areas", "In-process"); companies and competitors with each word capitalised ("Lodha Group (Macrotech Developers)"). Short forms stay in capitals (PMC, EPC, PA, PBA, IT, PU, MMA, NA, RCC, HDPE, PVC, MEP, MCGM, LLP, HO, RO, MMRDA, CIDCO), as do words with a digit, & or / (CLASS1, L&T, PA/PBA) and deliberately mixed-case words (AquaArm). Units and product names are left as typed. New entries are formatted automatically when saved.
- **Opportunity: "Handled by specifications"** (Yes / No), required, default No. Independent of the specification status.
- **Winning an opportunity asks for:** won month, duration (months), execution start month, tripartite warranty (Yes / No) and technical service (Yes / No; always Yes with a tripartite warranty). All required; editable later via Change status (with a reason, logged).
- **Partial award.** When marking Won, the awarded quantities, consumptions and rates can be changed. If any area quantity went down, or an area or product was dropped, the rest (at the original consumption and rate) must be:
  - kept open as a new opportunity "<name> – balance" (In-process, asks its expected conversion month), or
  - marked lost as a new opportunity "<name> – balance" with the reason "Partial award" (shows in Lost orders), or
  - discarded (only noted in the activity log).
  A lower rate alone leaves no balance. Increases are simply won. After a split the opportunities are independent.
- **Applicators per application area** (19 Dec 2026). Each area can name its own applicator; left empty, it uses the opportunity's applicator (the opportunity-level applicator is the default for its areas). Set on open opportunities as proposed, and confirmed when marking Won. To share one area between applicators, add the area again with each one's quantity. The opportunity shows the value handled by each applicator; the CSV has an "Area applicator" column. The distributor stays one per opportunity. Partial-award balance is compared per area type, so split rows add up.
- **Split** (19 Dec 2026): each area row has a Split button — pick another applicator and a quantity; a copy of the area with the same products, consumptions and rates is added for that applicator and the original row keeps the rest. "Undo split" gives the quantity back. The CSV "Applicator (PA)" column shows each row's own applicator.
- **Editing a won opportunity's scope** (19 Dec 2026): the owner or a manager can edit the application areas of a Won opportunity at any time (areas, quantities, products, consumptions, rates, applicators, Split). Saving requires "Why is the scope changing?", logged with the old and new value. Lost and Dropped stay locked. The **value at award** is fixed when the opportunity is won (the awarded value for a partial award) and shown beside the current value on the opportunity, the Won list and the CSV ("Won value at award"). Opportunities already won got their value at that time.

## Round 4 (20 Dec 2026)

Status: built on the test database, awaiting review.

- **Lists:** column headers sort (click; again to reverse) and filter (▾: tick-list of values, or a from–to range for values and months), on Projects, Won / Lost / Dropped, the directories and Products. The existing Filters panel stays; Won / Lost / Dropped also get a Filters button (salesperson, from / to month). Sort and column filters are kept in the address, so they survive opening a record and coming back.
- **Month fields** use a month grid (year with ‹ ›, twelve month buttons, "This month", "Clear") instead of the browser calendar.
- **Directories:** three lists.
  - **Accounts** (now including the former EPC / civil contractors, as account type EPC). The project's "EPC / Civil contractor" field lists only accounts of type EPC or Contractor.
  - **Consultants** (former consultants / architects and PMCs) with one or more **roles** from the admin master "Consultant roles" (Architect, Project management consultant, Cost consultant, Structural consultant). The project form has one field per role, listing consultants with that role.
  - **Channel partners** (former applicators and distributors), each ticked as Applicator (PA), Distributor (PBA) or both. PA fields list applicators; PBA fields list distributors.
  - Existing records were moved over; same-name entries in a directory are merged (contacts and links kept).
- **Products:** anyone can add a product (with the ~90% duplicate check); a salesperson's product waits for an admin's approval and can't be used until approved. Admins see a count next to Masters and approve or reject under Masters → Products. Only admins edit or deactivate products.
- **Competitors:** anyone can add one (with the duplicate check), from the opportunity form or Masters → Competitors; only admins rename or deactivate.
- **Win / loss reasons** (20 Dec 2026): the "Lost reasons" master is now "Win / loss reasons"; each reason is marked Win only, Loss only, or Win and loss (existing reasons: both; "Partial award": loss only). Marking an opportunity Won requires one main reason for the win (from Win / both); Lost lists only Loss / both reasons. Dropped keeps a remark only. Opportunities already won are asked for a win reason the next time their status is changed. The Won list has a "Win reason" column; the CSV column is "Win / loss reason".
- **Open-opportunity log export** (20 Dec 2026): Projects → "Export open (Excel)" downloads the old spreadsheet's 36 columns for open opportunities only, one row per product line, following the Filters panel (no filters = everything the user can see). Log month/year = when the opportunity was created; State/City from the project (new Location, City, State fields), else the account; PA per area; remarks + the last 3 typed notes; Winning probability blank until its logic is built. Typed notes are now marked separately from automatic log lines.
- **Win probability** (20 Dec 2026, hybrid): open opportunities start from their sales status's base % (In-process 10, Quoted 30, Negotiation 60) and add points for specification status (Approved +20, Class 1 +15, Class 2 +10, Not approved −15), handled by specifications (+10), number of competitors (0–1 +5, 2 0, 3+ −10), applicator assigned (+5) and an overdue conversion month (−10). The score is shown as one of three levels: under 20 → 10% Low, 20–under 50 → 30% Medium, 50+ → 70% High. Always calculated (no override). All numbers are an admin master (Masters → Win probability), with changes in the change history. Shown on the opportunity (with the breakdown in Details), the project's opportunity table, the Projects list (the project's level = its open opportunities' scores averaged by value) and the Excel export. Won / Lost / Dropped have none.
- **Won & lost sheet** (20 Dec 2026): the Excel download ("Export log (Excel)", file `sales-log-<date>.xlsx`) has a second sheet, "Won & lost", in the agreed 39-column layout: won and lost opportunities (not dropped), one row per product line with current values, following the Filters panel. New on opportunities: **Quotation value (₹ L)** (details form; shown only on the first row of each opportunity in the sheet). New when marking Won or Lost: **MYK position**, **Won / lost against** (a competitor, or Not known) and **Competitor position** (L1–L5 or Not known), all required; optional **second and third reasons** (must suit the outcome, not repeat the main reason; shown as NA when empty). Opportunities closed earlier are asked for these the next time their status changes.
- **Required on projects** (20 Dec 2026): Project type and Business sub-segment are required (new projects; older ones must fill them the next time they're edited).

## Products as SKUs, pack pricing and SPA (20 Dec 2026)

- **Product master = SKUs** from "Price product for app.pdf" (690 SKUs): SAP code (unique key), material description, pack type (BAG, PAC, ROL…), pack size and pack unit (Kg, Ltr, m, m²), Category 1 and 2 (Category 3 dropped), VAP (a filled "Value added products" cell), Focus / Star / Fighter, and the tentative **price per unit** (price per pack = price per unit × pack size). Descriptions shared by two SAP codes show as "Description (SAP code)". Admins maintain prices; salespeople can add SKUs for approval (with pack size).
- **Product lines**: entry is unchanged (area qty × consumption, in the pack unit); the quantity **rounds up to whole packs** and the value uses the rounded quantity. The salesperson sees pack, packs, price per unit (editable, defaults to the list price) and price per pack.
- **Existing lines** were moved to the matching SKU (the most common pack where several match, marked "check SKU"); the old products are deactivated.
- **SPA (Special Price Approval)**: "SPA" on the opportunity (owner or manager) produces the Excel sheet in the MYK Arment layout, starting from price per pack (ex-factory and discount left empty). The form asks customer segment, customer billed (account or channel partner) and its code, payment terms, valid from / till, tax / freight (one per SPA; default "Freight included, taxes extra"), ORC %, other products expected, remarks and optional competitor price lines. Region from the salesperson; state from the project (else the account) with the cluster. Each save is a numbered revision (SPA-1, SPA-2…) that can be downloaded again; any stage. New masters: Customer segments, Payment terms, Tax / freight terms. Companies have a SAP customer code (parent / child codes to follow).

## Order in hand (OIH) (20 Dec 2026)

- Every **won** opportunity is an order (menu: Order in hand). Quantities are per SKU in **packs** (ordered = the won scope's packs; price per pack from its lines).
- **Billing**: "Record billing" any number of times (one entry per PO / invoice): date, PO / invoice number, packs per product. Values = packs × price per pack (invoice differences are audited outside the app). Totals: **from award**, **this calendar year (Jan–today)** and **by month**. Billing above the ordered quantity is allowed. Entries can be removed by whoever made them or a manager.
- **Balance** = ordered − billed from award. **Projection** (monthly, by the owner; history kept): packs for the rest of this calendar year (≤ balance) and for the next 3 months (≤ this year's, except from October). The first projection is suggested from the execution start and duration (balance spread evenly). **Spill over** = balance − this year's projection.
- **Status**: Active, On hold and Short-closed (with a reason), Completed (automatically when everything is billed; back to Active if billing is removed).
- Orders without this month's projection are flagged **Due** (banner on the list, column filter) so managers can follow up.
- The Excel log ("Export log") has a third sheet, **OIH**, in the agreed layout, plus "Billed from award" quantity / value and "Order status" columns. Material quantities are packs × pack size (e.g. Kg).

## Round: OIH simplified, Projections menu (Dec 2026)
- Win/loss form: the main reason is not offered as the second or third reason; the second is not offered as the third.
- OIH shows only ordered, billed and balance (quantity and value, live). Billing entries stay on the order page, which links to Projections.
- New **Projections** menu: all Active and On-hold orders (not Short-closed / Completed) on one screen, per product, in packs with values.
- Monthly cycle: made 22–25 of each month for the next month. From the 22nd the coming month is projected; orders without a saved projection show **Due** (22–25) or **Late** (after the 25th, and before the next 22nd). Projections can be made any time.
- In a cycle: this year = cycle month to December; next 3 months = cycle month + 2; spill over = balance − this year. Next 3 months ≤ this year except in the Nov and Dec cycles; both ≤ balance.
- **Auto** projection: the balance spread evenly over the execution months still to come (from the cycle month or execution start, to start + duration − 1), whole packs adding up to the balance; if the duration is over, everything falls in the cycle month. No execution start/duration → entered by hand. Auto values update live with billing.
- Every row must be saved each cycle: typed (**Manual**) or the auto values **Confirmed** (then fixed for the cycle). "Confirm all auto", per-row Confirm, "Reset to auto", Save all. History kept per cycle.
- Excel OIH sheet: the original reporting columns only (the extra "billed from award" and "order status" columns removed). Projections = this cycle's saved values, else the live auto values with "Not confirmed" in Remarks; non-active status and reason also go in Remarks.

## Round: projections window, freeze and a cleaner grid (Dec 2026)
- Grid: frozen header row (the grid scrolls in its own box); columns Balance · **Next month** · Next 3 months · This year · Spill over, each naming its months; the three input columns tinted. Every cell shows packs and ₹ L (live while typing). Each order collapses to one summary line with its ₹ L totals; orders still to do start open. Status is a small icon (○ auto – click to confirm, ✓ confirmed, ✎ typed, ❄ auto fixed at the close, ● changed, ! no execution details); its menu shows who/when and Reset to auto.
- Execution start and duration can be set or changed from the grid (owner or manager, reason required, logged). Live auto values follow at once; confirmed, typed and frozen ones stay.
- Window: 22–25 everyone; 26th managers only; then frozen until the next 22nd (India time). Outside the window the grid is read-only. An admin can override: by the dates (default), open now, or closed now.
- At the close (from the 26th), every product nobody saved keeps its automatic values as on the 25th (marked "Not confirmed"), so the cycle always has scientifically worked-out numbers. Orders won after the close show live auto values ("Not confirmed") until the next cycle. Execution changes after the close don't move a frozen cycle.
- Next month ≤ next 3 months; the rest as before.

## Round: locations, quotation value, Won / Lost lists (Dec 2026)
- **States** (36 states and union territories) and **Cities** (each under its state; Maharashtra in detail, main cities elsewhere) are admin masters. State and city are searchable dropdowns on projects, accounts, consultants and channel partners; the city list follows the state; anyone can add a missing city (~90% duplicate check). Location stays typed.
- Each user has a default state and city (Team & settings); their new projects and directory entries start with them and can be changed. Typed names from before are matched to the lists.
- **Quotation value** is no longer on the opportunity's details: it is asked, and required, in the status form when it is marked Won or Lost.
- **Won / Lost lists**: the last edited first. Won: won month, owner, project, opportunity, account, applicator / distributor (one column), won value, current value. Lost: lost month, owner, project, opportunity, account, applicator / distributor, lost value, lost reason.
