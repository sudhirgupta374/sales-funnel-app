import { createFileRoute } from '@tanstack/react-router'
import { csvForRequest } from '../../../server/csv.ts'
import { openLogForRequest, spaForRequest } from '../../../server/xlsx.ts'
import { spaFileName } from '../../../server/spa.ts'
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
          const name = spaFileName(res.data)
          return new Response(new Uint8Array(res.file), {
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
              'Cache-Control': 'no-store',
            },
          })
        }
        // Open opportunities in the old log layout (Excel), following the Projects page's Filters panel.
        if (params.what.replace(/\.xlsx$/, '') === 'open-log') {
          const q = Object.fromEntries(new URL(request.url).searchParams)
          const { t: _t, dropped, ...rest } = projectsSearch.parse(q)
          const filters = { ...rest, dropped: dropped ? true : undefined }
          const log = await openLogForRequest(filters)
          if (log == null) return new Response('Please sign in first', { status: 401 })
          return new Response(new Uint8Array(log.file), {
            headers: {
              'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              'Content-Disposition': `attachment; filename="${log.name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(log.name)}`,
              'Cache-Control': 'no-store',
            },
          })
        }
        const what = params.what.replace(/\.csv$/, '')
        // The CSV download is switched off for now (the Excel log replaces it); set CSV_EXPORT to true to bring it back.
        const CSV_EXPORT = false
        if (!CSV_EXPORT || what !== 'projects') return new Response('Unknown export', { status: 404 })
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
