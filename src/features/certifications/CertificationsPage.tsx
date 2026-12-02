/**
 * Certificação: fornecedores com documentos de certificação (ou cujo modelo os exige),
 * com busca, filtros por situação/tipo e alerta de vencidos e a vencer.
 */
import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Search } from 'lucide-react'
import type { CertificationRowDTO, CertificationSituation } from '@shared/contracts'
import { onlyDigits } from '@shared/domain/document-number'
import { PATHS } from '@/app/navigation'
import { ExpiryBadge, ReviewBadge, RiskBadge, SupplierStatusBadge } from '@/components/domain/badges'
import { ScoreChip } from '@/components/domain/ScoreBand'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert, Badge, Card, EmptyState, Input, Kpi, Select, Skeleton } from '@/components/ui'
import type { Tone } from '@/components/ui/Badge'
import { api, errorMessage } from '@/lib/api'
import { formatDate, formatDocument } from '@/utils/format'
import { cn } from '@/utils/cn'

const SITUATION: Record<CertificationSituation, { label: string; tone: Tone }> = {
  vencido: { label: 'Vencido', tone: 'error' },
  vencendo: { label: 'A vencer (30 dias)', tone: 'warning' },
  pendente: { label: 'Pendente', tone: 'info' },
  alternativa: { label: 'Por alternativa', tone: 'primary' },
  valido: { label: 'Em dia', tone: 'success' },
  nao_aplica: { label: 'Não se aplica', tone: 'neutral' },
}
const ORDER = Object.keys(SITUATION) as CertificationSituation[]

function daysUntil(iso: string) {
  const end = new Date(`${iso.slice(0, 10)}T23:59:59`)
  return Math.floor((end.getTime() - Date.now()) / 86_400_000)
}

function ExpiryCell({ iso }: { iso: string | null }) {
  if (!iso) return <span className="text-text-muted">—</span>
  const d = daysUntil(iso)
  return (
    <>
      <span className="tabular">{formatDate(iso)}</span>
      <p className={cn('text-xs', d < 0 ? 'text-error' : d <= 30 ? 'text-warning' : 'text-text-muted')}>
        {d < 0 ? `venceu há ${-d} dia(s)` : d === 0 ? 'vence hoje' : `em ${d} dia(s)`}
      </p>
    </>
  )
}

export default function CertificationsPage() {
  const q = useQuery({ queryKey: ['certifications'], queryFn: () => api<CertificationRowDTO[]>('/certifications') })
  const [search, setSearch] = useState('')
  const [situation, setSituation] = useState<CertificationSituation | ''>('')
  const [type, setType] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())

  const all = q.data ?? []
  const types = useMemo(() => [...new Set(all.flatMap((r) => [...r.docs.map((d) => d.typeName), ...r.missing]))].sort(), [all])
  const counts = useMemo(() => {
    const c = Object.fromEntries(ORDER.map((s) => [s, 0])) as Record<CertificationSituation, number>
    for (const r of all) c[r.situation]++
    return c
  }, [all])

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    const digits = onlyDigits(term)
    return all.filter(
      (r) =>
        (!situation || r.situation === situation) &&
        (!type || r.docs.some((d) => d.typeName === type) || r.missing.includes(type)) &&
        (!term ||
          r.legalName.toLowerCase().includes(term) ||
          r.tradeName?.toLowerCase().includes(term) ||
          r.modelName?.toLowerCase().includes(term) ||
          (digits.length >= 3 && r.document.includes(digits))),
    )
  }, [all, search, situation, type])

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const kpi = (s: CertificationSituation, label: string, tone?: Tone) => (
    <button type="button" onClick={() => setSituation(situation === s ? '' : s)} className={cn('text-left', situation === s && 'rounded-card ring-2 ring-primary')} aria-pressed={situation === s}>
      <Kpi label={label} value={counts[s]} tone={tone} hint={tone ? SITUATION[s].label : undefined} />
    </button>
  )

  return (
    <>
      <PageHeader eyebrow="Fornecedores" title="Certificação" description="Certificados, auditorias e ensaios dos fornecedores: o que está em dia, a vencer, vencido ou faltando." />
      {q.isError && <Alert tone="error">{errorMessage(q.error)}</Alert>}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Kpi label="Fornecedores acompanhados" value={all.length} emphasis />
        {kpi('vencido', 'Com documento vencido', 'error')}
        {kpi('vencendo', 'Vencendo em 30 dias', 'warning')}
        {kpi('pendente', 'Sem certificação enviada', 'info')}
        {kpi('valido', 'Em dia', 'success')}
      </div>

      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nome, CNPJ ou modelo" className="pl-9" aria-label="Buscar" />
        </div>
        <Select value={situation} onChange={(e) => setSituation(e.target.value as CertificationSituation | '')} className="w-52" aria-label="Situação">
          <option value="">Todas as situações</option>
          {ORDER.map((s) => (
            <option key={s} value={s}>
              {SITUATION[s].label} ({counts[s]})
            </option>
          ))}
        </Select>
        <Select value={type} onChange={(e) => setType(e.target.value)} className="w-64" aria-label="Tipo de documento">
          <option value="">Todos os documentos</option>
          {types.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Select>
      </div>

      <Card className="overflow-hidden">
        {q.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs font-semibold text-text-muted">
                <tr>
                  <th className="w-8 px-2 py-3" />
                  <th className="px-4 py-3">Fornecedor</th>
                  <th className="px-4 py-3">Certificação</th>
                  <th className="px-4 py-3">Próximo vencimento</th>
                  <th className="px-4 py-3">Documentos</th>
                  <th className="px-4 py-3">Situação cadastral</th>
                  <th className="px-4 py-3">Risco</th>
                  <th className="px-4 py-3">Nota</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-soft">
                {rows.map((r) => {
                  const isOpen = open.has(r.supplierId)
                  return (
                    <Fragment key={r.supplierId}>
                      <tr className="cursor-pointer hover:bg-ink-50" onClick={() => toggle(r.supplierId)}>
                        <td className="px-2 py-3 text-text-muted">
                          <button type="button" aria-label={isOpen ? 'Recolher' : 'Ver documentos'} aria-expanded={isOpen}>
                            {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <Link to={PATHS.supplier(r.supplierId)} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-primary">
                            {r.tradeName || r.legalName}
                          </Link>
                          <p className="tabular text-xs text-text-muted">
                            {formatDocument(r.document)}
                            {r.modelName ? ` · ${r.modelName}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={SITUATION[r.situation].tone}>{SITUATION[r.situation].label}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <ExpiryCell iso={r.nextExpiry} />
                        </td>
                        <td className="px-4 py-3 text-text-muted">
                          {r.docs.length} enviado(s)
                          {r.missing.length > 0 && <p className="text-xs text-info">{r.missing.length} faltando</p>}
                        </td>
                        <td className="px-4 py-3">
                          <SupplierStatusBadge status={r.status} />
                        </td>
                        <td className="px-4 py-3">
                          <RiskBadge level={r.riskLevel} compact />
                        </td>
                        <td className="px-4 py-3">{r.average !== null ? <ScoreChip value={r.average} showLabel={false} /> : <span className="text-text-muted">—</span>}</td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-ink-50/60">
                          <td />
                          <td colSpan={7} className="px-4 py-3">
                            {r.docs.length ? (
                              <ul className="divide-y divide-border-soft rounded-control border border-border-soft bg-surface">
                                {r.docs.map((d) => (
                                  <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                                    <span className="min-w-48 flex-1 font-medium">
                                      {d.typeName}
                                      {d.alternative && <span className="ml-2 text-xs font-normal text-text-muted">(alternativa)</span>}
                                    </span>
                                    {d.notApplicable ? (
                                      <Badge>Não se aplica</Badge>
                                    ) : (
                                      <>
                                        <span className="tabular text-xs text-text-muted">
                                          Emissão {formatDate(d.issuedAt)} · Validade {formatDate(d.expiresAt)}
                                        </span>
                                        <ExpiryBadge state={d.expiry} />
                                      </>
                                    )}
                                    <ReviewBadge status={d.reviewStatus} />
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-sm text-text-muted">Nenhum documento de certificação enviado.</p>
                            )}
                            {r.missing.length > 0 && (
                              <p className="mt-2 text-sm text-info">Faltando (exigido pelo modelo): {r.missing.join(', ')}</p>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="Nenhum fornecedor encontrado"
            description={all.length ? 'Ajuste a busca ou os filtros.' : 'Aparecem aqui os fornecedores com documentos de certificação ou cujo modelo exige certificação.'}
          />
        )}
      </Card>
    </>
  )
}
