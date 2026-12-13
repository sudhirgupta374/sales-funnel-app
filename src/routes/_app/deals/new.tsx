import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { DealForm } from '../../../components/DealForm.tsx'
import { PageHead } from '../../../components/PageHead.tsx'
import { Loading } from '../../../components/ui.tsx'
import { listAccountsFn, listPartnersFn } from '../../../lib/api.ts'
import { newDealSearch } from '../../../lib/schemas.ts'

export const Route = createFileRoute('/_app/deals/new')({
  // Data-only SSR: the loader still runs on the server (auth + data in the first response), but this form-heavy,
  // interactive screen renders in the browser; the server HTML shows the pending placeholder.
  ssr: 'data-only',
  pendingComponent: () => <Loading />,
  validateSearch: newDealSearch,
  loader: async () => {
    const [accounts, partners] = await Promise.all([listAccountsFn(), listPartnersFn()])
    return { accounts, partners }
  },
  head: () => ({ meta: [{ title: 'New deal · Sales Funnel' }] }),
  component: NewDeal,
})

function NewDeal() {
  const { accounts, partners } = Route.useLoaderData()
  const { account } = Route.useSearch()
  const navigate = useNavigate()
  const linked = accounts.find((a) => a.id === account)
  return (
    <div>
      <PageHead title="New deal" />
      <DealForm accounts={accounts} partners={partners}
        deal={{ salesStatus: 'IN-PROCESS', accountId: linked?.id ?? null, clientName: linked?.name ?? '', city: linked?.city ?? '' }}
        onCancel={() => navigate({ to: '/deals' })}
        onSaved={(d) => navigate({ to: '/deals/$id', params: { id: d.id } })} />
    </div>
  )
}
