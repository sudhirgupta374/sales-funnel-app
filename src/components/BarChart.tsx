import { useEffect, useRef } from 'react'
import type { Chart } from 'chart.js'

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const lakhs = (v: number) => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(v)} L`

export interface Series { label?: string; data: number[]; color: number | number[] }

// Bar chart drawn on the client only (Chart.js needs the DOM). Colours come from the --chart-N CSS tokens.
export function BarChart({ title, labels, series, horizontal = false, legend = false, height = 260 }: {
  title: string; labels: string[]; series: Series[]; horizontal?: boolean; legend?: boolean; height?: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let chart: Chart | undefined
    let cancelled = false
    import('chart.js/auto').then(({ default: ChartJS }) => {
      if (cancelled || !canvas.current) return
      const palette = [1, 2, 3, 4, 5].map((i) => cssVar(`--chart-${i}`))
      const text = cssVar('--muted')
      const grid = cssVar('--border')
      const compact = (v: number | string) => `₹${new Intl.NumberFormat('en-IN', { notation: 'compact' }).format(Number(v))} L`
      const valueAxis = { beginAtZero: true, grid: { color: grid }, ticks: { color: text, callback: compact }, border: { display: false } }
      const catAxis = { grid: { display: false }, ticks: { color: text, autoSkip: !horizontal, maxRotation: 0 }, border: { color: grid } }
      chart = new ChartJS(canvas.current, {
        type: 'bar',
        data: {
          labels,
          datasets: series.map((s) => ({
            label: s.label, data: s.data, borderRadius: 4,
            backgroundColor: Array.isArray(s.color) ? s.color.map((c) => palette[c]) : palette[s.color],
          })),
        },
        options: {
          responsive: true, maintainAspectRatio: false, indexAxis: horizontal ? 'y' : 'x',
          plugins: {
            legend: { display: legend, labels: { color: text, boxWidth: 12 } },
            tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label ? ctx.dataset.label + ': ' : ''}${lakhs((horizontal ? ctx.parsed.x : ctx.parsed.y) ?? 0)}` } },
          },
          scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
        },
      })
    })
    return () => { cancelled = true; chart?.destroy() }
  }, [JSON.stringify({ labels, series, horizontal, legend })])
  return (
    <div className="chart-box" style={{ height }}>
      <canvas ref={canvas} role="img" aria-label={title} />
    </div>
  )
}
