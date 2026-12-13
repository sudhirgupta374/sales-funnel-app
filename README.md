# Sales Funnel

A web app that replaces the *Sudhir Shubham Merged.xlsx* tracker for the sales team. It covers the dashboard, the funnel, the order book (OIH), win/loss, must-win, key accounts and channel partners. All values are in ₹ lakhs.

**Stack:** TanStack Start (React 19, file-based TanStack Router), Drizzle ORM and Neon Postgres. It is built with Vite and Nitro and deploys to Vercel. The previous Express/SQLite version is in `legacy/` for reference only.

## Run locally

You need Node 24 or later. `.env.local` must contain `DATABASE_URL`; `neon init` / `neon checkout` write it for you.

```bash
npm install
npm run db:migrate     # create/upgrade tables and seed the product catalogue (safe to re-run)
npm run dev            # http://localhost:3000
```

On first visit with an empty database you create the admin account. After that, add the team under **Team & settings**.

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` / `npm start` | Production build (`.output/`) and run it |
| `npm test` | Service tests on in-memory Postgres (PGlite) — no database needed |
| `npm run typecheck` | TypeScript check |
| `npm run db:generate` | New migration after editing `src/server/schema.ts` |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` |
| `npm run demo:load` / `demo:remove` | Add / remove sample data (see TESTING.md) |

**Use a Neon branch for experiments:** `neon checkout my-test --create --env .env.local` gives you a copy of the database, and `neon checkout production --env .env.local` switches back.

## How the app is built

```
src/routes/        file-based routes: page = route file (loader, search schema, SSR mode, component)
src/lib/api.ts     typed server functions: the only browser → server entry points
src/lib/schemas.ts zod schemas for search params, path params and server-function inputs
src/server/        server-only code: database, auth, sessions, business rules (services.ts)
src/components/    shared UI
```

### Server boundary
- Everything in `src/server/` begins with `import '@tanstack/react-start/server-only'`. TanStack Start's import protection fails the build if client code imports any of it. The client bundle contains no database driver, no password hashing and no cookie code.
- `src/lib/api.ts` declares each server function with a method (GET for reads, POST for changes), a zod validator and a short handler that delegates to `src/server/*`. Those handler bodies are compiled out of the client bundle.
- Every server function checks the session cookie. A salesperson only ever receives their own deals and orders. Unexpected errors are logged on the server and shown to users as a generic message.
- CSV downloads are a server route: `src/routes/api/export/$what.ts`.

### Routing, loaders and validation
- Search params are validated with zod (`validateSearch`). A bad value such as `?owner=abc` is dropped, and the server redirects to the clean URL. It never produces an error page.
- `/deals/$id` and `/accounts/$id` parse `id` to a number. A missing record, or one the user may not see, shows the route's 404.
- Loaders fetch through server functions. Dependencies come from `loaderDeps`, so changing a filter reloads only the data it affects.

### SSR mode per route
| Route | `ssr` | Why |
|---|---|---|
| `/login`, `/_app` layout, dashboard, funnel, orders, win/loss, must-win, accounts, channel, deal & account pages | `true` | The data is the page. It arrives in the first HTML, and the session check and redirect happen on the server. |
| `/deals/new`, `/me`, `/admin` | `'data-only'` | Interactive forms. The loader (and its auth check) still runs on the server, but the form renders in the browser. |

Charts load Chart.js in the browser only.

### Streaming
The whole document is server-rendered and streamed. On the **deal page** the loader waits for the deal itself; the account and partner pick-lists stream in later, so only the edit form waits for them (`<Await>`). On the **account page** the profile is awaited and the linked deals stream in behind it. Search engines and other bots get the complete HTML in one response.

## Deploy to Vercel

The same app runs on Vercel unchanged. Nitro detects Vercel and builds `.vercel/output` with one Node function that supports response streaming. The Node version follows `engines` in `package.json`. The function region is pinned to Singapore (`sin1`) in `vite.config.ts`, so it runs next to the Neon database (`aws-ap-southeast-1`).

Vercel's free Hobby plan is for personal, non-commercial use, which suits a trial. Move to Pro, or to another host, before the team uses it for real work.

1. Push the project to a Git repo and **import it in Vercel** (framework preset: *Other*/auto; build command `npm run build`).
2. In **Project → Settings → Environment Variables**, set `DATABASE_URL` to the Neon **pooled** connection string. Neon's Vercel integration can do this for you, and can also give each preview deployment its own branch.
3. Run `npm run db:migrate` against that database before the first deploy, and again whenever `drizzle/` changes.
4. Deploy, open the site, and create the admin account.

Data lives only in Neon. Vercel stores nothing.
