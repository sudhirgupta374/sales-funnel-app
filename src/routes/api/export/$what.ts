import { createFileRoute } from '@tanstack/react-router'
import { csvForRequest } from '../../../server/csv.ts'

const thisMonth = () => new Date().toISOString().slice(0, 7)

// CSV downloads for the Export buttons: /api/export/deals | orders | accounts | channel
export const Route = createFileRoute('/api/export/$what')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const what = params.what.replace(/\.csv$/, '')
        if (!['deals', 'orders', 'accounts', 'channel'].includes(what)) return new Response('Unknown export', { status: 404 })
        const csv = await csvForRequest(what)
        if (csv == null) return new Response('Please sign in first', { status: 401 })
        return new Response(csv, {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${what}-${thisMonth()}.csv"`,
            'Cache-Control': 'no-store',
          },
        })
      },
    },
  },
})
