import { BAND_LABELS, scoreBand, type ScoreBand } from '@shared/domain/evaluation'
import { cn } from '@/utils/cn'
import { formatScore } from '@/utils/format'

/** Cor da faixa da nota: ruim (vermelho), regular (amarelo), bom (verde). */
export const BAND_TEXT: Record<ScoreBand, string> = { ruim: 'text-error', regular: 'text-warning', bom: 'text-success' }
export const BAND_CHIP: Record<ScoreBand, string> = {
  ruim: 'bg-error-soft text-error border-error/30',
  regular: 'bg-warning-soft text-warning border-warning/30',
  bom: 'bg-success-soft text-success border-success/30',
}
export const BAND_SOLID: Record<ScoreBand, string> = { ruim: 'bg-error text-white', regular: 'bg-warning text-white', bom: 'bg-success text-white' }

export const bandText = (v: number | null) => {
  const b = scoreBand(v)
  return b ? BAND_TEXT[b] : ''
}

/** Selo com a nota e a faixa (Ruim / Regular / Bom) na cor correspondente. */
export function ScoreChip({ value, className, showLabel = true }: { value: number | null; className?: string; showLabel?: boolean }) {
  const b = scoreBand(value)
  if (!b || value === null) return <span className={cn('text-sm text-ink-400', className)}>—</span>
  return (
    <span className={cn('tabular inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold', BAND_CHIP[b], className)}>
      {formatScore(value)}
      {showLabel && <span className="font-medium">· {BAND_LABELS[b]}</span>}
    </span>
  )
}
