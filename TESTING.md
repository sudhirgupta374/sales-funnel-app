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

This adds 5 demo users, 6 accounts, 5 channel partners, 21 deals and 4 order lines. Every demo user has the password **demo1234**:

| Email | Role | Sees |
|---|---|---|
| manager@demo.test | manager | everything |
| satilal@demo.test, vinayak@demo.test, aman@demo.test, akshay@demo.test | sales | only their own deals and orders |

`npm run demo:remove` deletes the demo users and everything they own. Your own admin account and anything you created yourself stay.

## 3. Things to try

- **Dashboard:** filter by cluster or salesperson (the URL updates and can be shared). Check the totals against the funnel list.
- **Funnel:** search and filter, open a deal, edit it, add an activity note. Mark a deal **LOST** without a reason: you should get "Give the main reason for the loss".
- **Win a deal**, then add order lines under its *Order book* tab. Billed quantity can't exceed the quantity ordered.
- **Must win:** add up to 10 open deals per cluster. Closing a deal removes it from the list.
- **Accounts / channel:** create and edit records. Link a deal to an account from the deal form.
- **Roles:** sign in as a salesperson and confirm you only see your own deals. Opening another person's deal URL shows "This deal doesn't exist, or you don't have access to it."
- **Bad links:** `/deals?owner=abc` quietly drops the bad filter.
- **Export CSV** on the funnel, order book, accounts and channel pages.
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
