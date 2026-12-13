# Sales Funnel

A team web app that replaces the `Sudhir Shubham Merged.xlsx` tracker. It keeps the same sheets and terms (FUNNEL, OIH, WIN-LOSS, MUST WIN, ACCOUNT, CHANNEL, DASH), but each salesperson signs in and updates their own deals, and the dashboard calculates itself. All values are in ₹ lakhs unless a field says crores.

## Run it

You need Node.js 22.13 or newer. It uses Node's built-in SQLite, so there is no separate database to install.

```bash
npm install
npm start            # http://localhost:3000
```

To try it with sample data, run `npm run demo:load` and follow [TESTING.md](TESTING.md). Run `npm run demo:remove` before real use.

On the first visit you create the admin account. After that, go to **Team & settings** and add your salespeople and managers with a temporary password each.

| Setting | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Interface to listen on |
| `DB_PATH` | `data/app.db` | SQLite database file. **Back this file up.** |

To give the team access, run it on a machine or server they can all reach. If it's exposed to the internet, put it behind HTTPS (for example a reverse proxy such as Caddy or nginx). Cookies are marked `Secure` automatically when the proxy sends `X-Forwarded-Proto: https`.

## Roles

- **Sales**: sees and edits only their own deals and orders. Can view all accounts and channel partners, but edits only the ones they own.
- **Manager**: sees and edits everyone's records, and can filter the dashboard by cluster or salesperson.
- **Admin**: everything a manager can do, plus managing team members, the workspace name, the financial-year start month and the product catalogue.

## How the numbers are worked out

| Dashboard block | Rule |
|---|---|
| Sales funnel | Deals with status IN-PROCESS, QUOTED or NEGOTIATION |
| This month / 3 months conv | Expected conversion month is this month / this month or the next two |
| Specified funnel | Spec status CLASS1, CLASS2 or APPROVED |
| Overdue | Open deals whose expected month has passed |
| Order book (OIH) | Order lines on WON deals. Value = qty × price ÷ 1,00,000. Balance = order − billed. Spill over = balance − current-year projection |
| Loss analysis | LOST deals since the start of the financial year (April by default). "On price" = PRICE FACTOR; "on specs" = SPECIFICATION, PRODUCT COMPLIANCE or SPEC BREAK; everything else = others |
| Must win | Up to 10 open deals per cluster. A deal leaves the list automatically when it is won or lost |

Other behaviour:
- Marking a deal LOST requires a main reason.
- Every deal keeps an activity log: status changes, owner changes and notes.
- Each list has an **Export CSV** button that opens in Excel.

## Development

```bash
npm run dev   # restarts on file changes
npm test      # API tests (node:test, in-memory DB)
```

- `server.js` starts the server.
- `src/` holds the API: `app.js` for routes, `db.js` for the schema, `metrics.js` for the dashboard maths, `fields.js` for validation and `lookups.js` for the dropdown lists.
- `public/` holds the browser app: plain ES modules plus Chart.js.
- To change a dropdown list, edit `src/lookups.js`.
- The product catalogue is seeded from the workbook's hidden *Focus-Star-Fighter* sheet (`src/products.json`). Admins can add products or hide them from suggestions.
