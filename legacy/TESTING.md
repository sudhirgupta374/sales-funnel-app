# Testing with demo data

Load the demo data with `npm run demo:load`, then open http://localhost:3000. It adds a demo team, 6 accounts, 5 channel partners, 21 deals (13 open, 4 won, 4 lost), order lines and activity notes. Your own admin login is not changed.

When you've finished testing, run `npm run demo:remove` to delete all of it.

| Login | Password | Role |
|---|---|---|
| your own admin email | your password | admin, sees everything |
| manager@demo.test | demo1234 | manager, sees the whole team |
| satilal@demo.test | demo1234 | sales, CS_Navi Mumbai |
| vinayak@demo.test | demo1234 | sales, CS_Central Mumbai |
| aman@demo.test | demo1234 | sales, CS_North Mumbai |
| akshay@demo.test | demo1234 | sales, CS_Repair Mumbai |

Tip: use a private or incognito window for a second login, so you can be the manager and a salesperson at the same time.

## Things to try

**1. Dashboard (as the manager)**
- [ ] Open funnel shows 13 deals worth ₹605.7 L.
- [ ] Overdue shows 2 deals: Airport Ops Building and Mira Road Residential.
- [ ] Filter by salesperson. The tables and charts change to match.

**2. A salesperson sees only their own deals**
- [ ] Sign in as satilal@demo.test. Funnel shows only Satilal's 4 open deals, and the dashboard has one row.
- [ ] Accounts and Channel still list everyone's records. Opening one that belongs to someone else shows it read-only.

**3. Move a deal through the funnel (as Satilal)**
- [ ] Open *Sify ESR DC* and change the status QUOTED → NEGOTIATION. Save, then check the Activity tab: the change is logged.
- [ ] Change it to LOST without a reason. You should get an error asking for the main reason.
- [ ] Choose reason PRICE FACTOR and against "Sika", then save. Check that Win / Loss and the dashboard's Loss analysis (On price) both update.

**4. Win a deal and record the order**
- [ ] Open *STT DC 2, Navi Mumbai* and mark it WON. It leaves the Must-win list automatically.
- [ ] On its Order book tab, click + Add order line and enter qty 6500 KGS, price ₹2380, billed 1800, CY projection 4000.
- [ ] Expected values: total ₹154.7 L, balance ₹111.86 L, spill over ₹16.66 L. These match the sample row in the old OIH sheet.

**5. Must win**
- [ ] The list shows 4 of 10 projects for MUMBAI.
- [ ] Add one more with "+ Add project". Remove one with "Remove".

**6. Create new records**
- [ ] Add a new deal. Picking a business segment changes the sub-segment list, and picking a product segment filters the product suggestions.
- [ ] Link the deal to an account. The deal then appears on that account's page.
- [ ] Add a channel partner with a CY plan and YTD sales. A progress bar shows sales against plan.

**7. Admin (your own login)**
- [ ] In Team & settings, add a team member, then sign in as them.
- [ ] Make a user inactive. They can no longer sign in.
- [ ] Change the financial-year start month. "Lost this year" recalculates.

**8. Export**
- [ ] On the Funnel page, click Export CSV and open the file in Excel.
- [ ] As a salesperson, the export contains only their own deals.

**9. Phone**
- [ ] Open the app on your phone, using your computer's IP address and port 3000 on the same Wi-Fi. The menu (☰) opens the navigation.
