# Testing the app

## 1. Use a test branch, not production

```bash
neon checkout testing --create --env .env.local   # a copy of the database (expires automatically, see neon.ts)
npm run db:migrate
npm run dev
```

Open http://localhost:3000 and create an admin account (the first visit on an empty database runs setup).

## 2. Load the sample data

```bash
npm run demo:load
```

This adds 5 demo users, 17 companies (accounts, consultants, PMCs, EPCs, applicators, distributors) with contacts, 5 competitors and 7 projects with 12 opportunities (some won, lost and dropped). Every demo user has the password **demo1234**:

| Email | Role | Sees |
|---|---|---|
| manager@demo.test | manager | everything |
| satilal@demo.test, vinayak@demo.test, aman@demo.test, akshay@demo.test | sales | only their own projects |

`npm run demo:remove` deletes the demo users, their projects, the companies they added and the "(demo)" competitors. Your own admin account and anything you created yourself stay. Projects you create yourself that use a demo company keep working; that field just becomes empty.

## 3. Things to try

- **New project:** type a name like "Lodha World Towers" and see the similar-project warning (it shows the owner). Try a cost under ₹20 Cr; watch the category appear as you type the cost. Use **+ New** next to Account to add one without leaving the form; type a name close to an existing one to see the duplicate warning.
- **Opportunity:** add one from the project page, then add application areas and products. Check product qty = area qty × consumption and value = qty × rate ÷ 1,00,000. Change a rate and see the master rate shown beside it. Save, and check the activity log on the project.
- **Close it:** use **Change status**. LOST asks for a reason, DROPPED for a remark, WON records the month. Closed opportunities lock their areas; the owner can still change the status (e.g. WON → LOST) after giving a reason.
- **Win part of it:** Change status → Won asks for duration, execution start, tripartite warranty and technical service, and shows the awarded scope. Lower an area quantity and you're asked whether the rest stays open (as “… – balance”), is lost (Partial award) or is discarded.
- **Change a won order:** on a won opportunity, **Edit** the areas, change anything, and give a reason. The won value stays fixed; the current value changes.
- **Several applicators:** each area has a PA dropdown (empty = the opportunity's applicator). To share an area, click **Split** on it, pick the applicator and quantity (products are copied); **Undo split** puts it back.
- **Lists:** click a column header to sort; use its ▾ to filter by values or a range.
- **Products & competitors:** sign in as a salesperson, open Masters → Products → + Add product; it waits for an admin, who approves it under Masters → Products.
- **Notes:** the floating **📝 Note** button adds a note to the page you're on; **Activity** opens the side panel. Opportunity notes also show on the project.
- **Areas:** saved areas are read-only; press **Edit** to change them. Picking an area fills in its default unit (set in Masters → Application areas).
- **Won / Lost orders / Dropped** lists, and **Must win** (needs an open opportunity; max 10 per cluster; drops off automatically).
- **Directories:** add contacts to a company; open a project's **Contacts** page.
- **Masters (admin):** edit category ranges and see project categories change; add a sales status (always Open); try to edit WON (blocked); deactivate a product and see it disappear from new lines; check **Change history**.
- **Roles:** sign in as a salesperson and confirm you only see your own projects. Opening another person's project URL shows "This project doesn't exist, or you don't have access to it."
- **Export CSV** on the Projects page: one row per product line.
- **Phone:** narrow the window; the menu button opens the sidebar.

## 4. Automated tests

```bash
npm test          # business rules on in-memory Postgres (no Neon needed)
npm run typecheck
```

## 5. Finish

```bash
npm run demo:remove                          # if you loaded demo data somewhere you keep
neon checkout production --env .env.local    # point the app back at production
```
