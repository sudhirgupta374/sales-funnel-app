import { createFileRoute } from '@tanstack/react-router'
import { csvForRequest } from '../../../server/csv.ts'
import { openLogForRequest, spaForRequest } from '../../../server/xlsx.ts'
import { projectsSearch } from '../../../lib/schemas.ts'

const thisMonth = () => new Date().toISOString().slice(0, 7)

// CSV download for the Export button: /api/export/projects (one row per product line)
export const Route = createFileRoute('/api/export/$what')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        // One SPA revision: /api/export/spa-<id>.xlsx
        const spa = /^spa-(\d+)(\.xlsx)?$/.exec(params.what)
        if (spa) {
          const res = await spaForRequest(Number(spa[1]))
          if (res === null) return new Response('Please sign in first', { status: 401 })
          if (!res) return new Response('SPA not found', { status: 404 })
          const safe = res.data.opportunity.replace(/[^\w\- ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'opportunity'
          return new Response(new Uint8Array(res.file), {
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="SPA-${res.data.revision} ${safe}.xlsx"`,
              'Cache-Control': 'no-store',
            },
          })
        }
        // Open opportunities in the old log layout (Excel), following the Projects page's Filters panel.
        if (params.what.replace(/\.xlsx$/, '') === 'open-log') {
          const q = Object.fromEntries(new URL(request.url).searchParams)
          const { t: _t, ...filters } = projectsSearch.parse(q)
          const file = await openLogForRequest(filters)
          if (file == null) return new Response('Please sign in first', { status: 401 })
          return new Response(new Uint8Array(file), {
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="sales-log-${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}.xlsx"`,
              'Cache-Control': 'no-store',
            },
          })
        }
        const what = params.what.replace(/\.csv$/, '')
        if (what !== 'projects') return new Response('Unknown export', { status: 404 })
        const csv = await csvForRequest()
        if (csv == null) return new Response('Please sign in first', { status: 401 })
        return new Response(csv, {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="sales-log-${thisMonth()}.csv"`,
            'Cache-Control': 'no-store',
          },
        })
      },
    },
  },
})
