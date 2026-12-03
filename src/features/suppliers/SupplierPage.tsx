import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import type { ModelDTO, SupplierFullDTO } from '@shared/contracts'
import { monthLabel, PERFORMANCE_ACTIONS, PERFORMANCE_LABELS, scoreBand } from '@shared/domain/evaluation'
import { MODULE_INFO, moduleOfKind } from '@shared/domain/modules'
import { PERMISSIONS } from '@shared/domain/roles'
import { SUPPLIER_STATUSES, type SupplierStatus } from '@shared/domain/supplier'
import { supplierStatusLabel } from '@shared/domain/terms'
import { useShowModule } from '@/app/module'
import { PATHS } from '@/app/navigation'
import { CompanyCard } from '@/components/domain/CompanyCard'
import { DocumentList } from '@/components/domain/DocumentList'
import { CategoriesSection } from '@/components/domain/CategoriesSection'
import { ProfileView } from '@/components/domain/ProfileView'
import { RequestStatusBadge, RiskBadge, SupplierStatusBadge } from '@/components/domain/badges'
import { EvaluationDialog } from '@/components/domain/EvaluationDialog'
import { SupplierResendAttachments } from '@/components/domain/ResendAttachments'
import { RiskPanel } from '@/components/domain/RiskPanel'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert, Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Kpi, Select, Skeleton, Tabs } from '@/components/ui'
import { api, errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatDate, formatDocument, formatScore } from '@/utils/format'
import { cn } from '@/utils/cn'
import { BAND_CHIP, BAND_TEXT, ScoreChip } from '@/components/domain/ScoreBand'

type Tab = 'profile' | 'docs' | 'categories' | 'risk' | 'evaluations' | 'requests' | 'company'

export default function SupplierPage() {
  const { id = '' } = useParams()
  const { can } = useAuth()
  const qc = useQueryClient()
  const [tab, setTab] = useState<Tab>('profile')
  const [evaluating, setEvaluating] = useState(false)
  const q = useQuery({ queryKey: ['supplier', id], queryFn: () => api<SupplierFullDTO>(`/suppliers/${id}`) })
  // Menu e "voltar" seguem o módulo do cadastro (CNPJ = PJ, CPF = PF)
  useShowModule(q.data ? moduleOfKind(q.data.supplier.personKind) : null)
  const models = useQuery({ queryKey: ['models'], queryFn: () => api<ModelDTO[]>('/models') })
  const set = (r: SupplierFullDTO) => {
    qc.setQueryData(['supplier', id], r)
    void qc.invalidateQueries({ queryKey: ['suppliers'] })
  }
  const risk = useMutation({ mutationFn: () => api<SupplierFullDTO>(`/suppliers/${id}/risk`, { method: 'POST' }), onSuccess: set })
  const resetPerf = useMutation({ mutationFn: () => api<SupplierFullDTO>(`/suppliers/${id}/performance/reset`, { method: 'POST' }), onSuccess: set })
  const update = useMutation({ mutationFn: (body: { status?: SupplierStatus; modelId?: string | null }) => api<SupplierFullDTO>(`/suppliers/${id}`, { method: 'PATCH', body }), onSuccess: set })

  if (q.isLoading) return <Skeleton className="h-96" />
  if (q.isError || !q.data) return <Alert tone="error">{errorMessage(q.error)}</Alert>
  const { supplier: s, documents, riskChecks, evaluations, criteria, scores, requests } = q.data
  const model = models.data?.find((m) => m.id === s.modelId)
  const manage = can(PERMISSIONS.supplierManage)
  // Pessoas Físicas/PF: sem avaliação e sem análise de risco
  const pf = s.personKind === 'PF'
  const criterionName = new Map(criteria.map((c) => [c.id, c.name]))

  return (
    <>
      <PageHeader
        eyebrow={pf ? MODULE_INFO.pf.label : 'Fornecedores'}
        backTo={pf ? PATHS.pfPeople : PATHS.suppliers}
        title={s.tradeName || s.legalName}
        meta={
          <>
            <SupplierStatusBadge status={s.status} module={pf ? 'pf' : 'pj'} />
            {!pf && <RiskBadge level={s.riskLevel} compact />}
            {!pf && s.performanceStatus !== 'normal' && <Badge tone={s.performanceStatus === 'notificado' ? 'warning' : 'error'}>{PERFORMANCE_LABELS[s.performanceStatus]}</Badge>}
            {s.source === 'uau' && <Badge tone="info">Importado do UAU</Badge>}
          </>
        }
        description={`${s.legalName} · ${formatDocument(s.document)}`}
        actions={
          !pf &&
          can(PERMISSIONS.evaluationCreate) && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEvaluating(true)}>
              Avaliar
            </Button>
          )
        }
      />
      {!pf && s.performanceStatus !== 'normal' && (
        <Alert tone={s.performanceStatus === 'notificado' ? 'warning' : 'error'} title={`Baixo desempenho: ${PERFORMANCE_LABELS[s.performanceStatus]} (${s.lowScoreCount} avaliação(ões) com nota abaixo de 5)`} className="mb-6">
          <p>{PERFORMANCE_ACTIONS[s.performanceStatus]}</p>
          {manage && (
            <Button size="sm" className="mt-3" loading={resetPerf.isPending} onClick={() => resetPerf.mutate()}>
              Encerrar tratativa e zerar ocorrências
            </Button>
          )}
          {resetPerf.isError && <p className="mt-2 text-sm text-error">{errorMessage(resetPerf.error)}</p>}
        </Alert>
      )}
      <div className="mb-6 empty:hidden">
        <SupplierResendAttachments data={q.data} onDone={set} />
      </div>
      <div className={pf ? 'mb-6 grid gap-4 sm:grid-cols-2' : 'mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5'}>
        {!pf && (
          <>
            <Kpi label="Média geral" value={scores.overall === null ? '—' : formatScore(scores.overall)} hint={`${scores.overallCount} avaliação(ões) no total`} />
            <Kpi
              label={`Média de ${monthLabel(scores.monthly[0]!.month)}`}
              value={scores.month === null ? '—' : formatScore(scores.month)}
              hint={`${scores.monthCount} avaliação(ões) no mês`}
            />
          </>
        )}
        <Kpi label="Código no UAU" value={s.uauCodPes ?? '—'} hint={s.uauSyncedAt ? `Sincronizado ${formatDate(s.uauSyncedAt)}` : 'Não gravado'} />
        <Kpi label="Documentos vencidos" value={documents.filter((d) => d.expiry === 'vencido').length} tone={documents.some((d) => d.expiry === 'vencido') ? 'error' : undefined} hint={`${documents.filter((d) => d.expiry === 'vencendo').length} vencendo`} />
        {!pf && <Kpi label="Última análise de risco" value={s.riskCheckedAt ? formatDate(s.riskCheckedAt) : '—'} />}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <Card>
          <div className="px-4 pt-2">
            <Tabs<Tab>
              value={tab}
              onChange={setTab}
              items={[
                { key: 'profile', label: 'Ficha' },
                { key: 'docs', label: 'Documentos', count: documents.length },
                ...(pf
                  ? []
                  : [
                      { key: 'categories' as Tab, label: 'Categorias', count: s.categories.length || undefined },
                      { key: 'risk' as Tab, label: 'Risco' },
                      { key: 'evaluations' as Tab, label: 'Avaliações', count: evaluations.length },
                    ]),
                { key: 'requests', label: 'Solicitações', count: requests.length },
                ...(s.receita ? [{ key: 'company' as Tab, label: 'Receita Federal' }] : []),
              ]}
            />
          </div>
          <CardBody className="py-5">
            {tab === 'profile' && <ProfileView profile={s.profile} />}
            {tab === 'docs' &&
              (model ? (
                <DocumentList requirements={model.requirements} documents={documents} fileUrl={(d) => `/api/documents/${d.id}/file`} extraDocuments />
              ) : (
                <DocumentList requirements={[]} documents={documents} fileUrl={(d) => `/api/documents/${d.id}/file`} extraDocuments />
              ))}
            {tab === 'categories' && <CategoriesSection categories={s.categories} categoryData={s.categoryData} documents={documents} fileUrl={(d) => `/api/documents/${d.id}/file`} />}
            {tab === 'risk' && (
              <>
                {risk.isError && <Alert tone="error" className="mb-4">{errorMessage(risk.error)}</Alert>}
                <RiskPanel check={riskChecks[0] ?? null} onRun={manage ? () => risk.mutate() : undefined} running={risk.isPending} />
              </>
            )}
            {tab === 'evaluations' &&
              (evaluations.length ? (
                <>
                <div className="mb-5">
                  <p className="mb-2 text-sm font-semibold">Média por mês (últimos 12)</p>
                  <ol className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {scores.monthly.map((m) => {
                      const band = scoreBand(m.average)
                      return (
                        <li key={m.month} className="rounded-control border border-border-soft px-2 py-1.5 text-center">
                          <p className="text-xs text-text-muted">{monthLabel(m.month)}</p>
                          <p className={cn('tabular text-sm font-semibold', band && BAND_TEXT[band], m.average === null && 'font-normal text-ink-400')}>
                            {m.average === null ? '—' : formatScore(m.average)}
                          </p>
                          <p className="text-[11px] text-text-muted">{m.count ? `${m.count} aval.` : 'sem aval.'}</p>
                        </li>
                      )
                    })}
                  </ol>
                </div>
                <ul className="divide-y divide-border-soft">
                  {evaluations.map((e) => (
                    <li key={e.id} className="py-4 first:pt-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-medium">
                          {e.workName}
                          {e.reference && <span className="text-text-muted"> · {e.reference}</span>}
                        </p>
                        <ScoreChip value={e.average} className="text-sm" />
                      </div>
                      <p className="text-xs text-text-muted">
                        {e.evaluatorName} · {formatDate(e.createdAt)}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {Object.entries(e.scores).map(([cid, v]) => (
                          <span key={cid} className={cn('rounded-full border px-2.5 py-0.5 text-xs', BAND_CHIP[scoreBand(v)!])}>
                            {criterionName.get(cid) ?? 'Critério'}: <b>{v}</b>
                          </span>
                        ))}
                      </div>
                      {e.comment && <p className="mt-2 text-sm text-ink-700">{e.comment}</p>}
                    </li>
                  ))}
                </ul>
                </>
              ) : (
                <EmptyState title="Sem avaliações" description="Avalie ao fim de cada fornecimento: prazo, qualidade, segurança…" />
              ))}
            {tab === 'requests' && (
              <ul className="divide-y divide-border-soft">
                {requests.map((r) => (
                  <li key={r.id} className="flex items-center justify-between py-3">
                    <Link to={PATHS.request(r.id)} className="font-medium hover:text-primary">
                      nº {r.number} · {formatDate(r.createdAt)}
                    </Link>
                    <RequestStatusBadge status={r.status} module={pf ? 'pf' : 'pj'} />
                  </li>
                ))}
              </ul>
            )}
            {tab === 'company' && s.receita && <CompanyCard company={s.receita} />}
          </CardBody>
        </Card>

        {manage && (
          <Card className="h-fit">
            <CardHeader title="Gestão" />
            <CardBody className="space-y-4">
              <Field label="Situação no app">
                <Select value={s.status} onChange={(e) => update.mutate({ status: e.target.value as SupplierStatus })}>
                  {SUPPLIER_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {supplierStatusLabel(st, pf ? 'pf' : 'pj')}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Modelo" hint="Define os documentos exigidos e o CNAE esperado.">
                <Select value={s.modelId ?? ''} onChange={(e) => update.mutate({ modelId: e.target.value || null })}>
                  <option value="">Sem modelo</option>
                  {models.data?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              </Field>
              {update.isError && <Alert tone="error">{errorMessage(update.error)}</Alert>}
              <Link to={`${PATHS.newRequest}`} className="block text-sm font-medium text-primary hover:underline">
                Abrir nova solicitação (renovar documentos)
              </Link>
            </CardBody>
          </Card>
        )}
      </div>
      {evaluating && <EvaluationDialog supplierId={s.id} supplierName={s.tradeName || s.legalName} onClose={() => setEvaluating(false)} />}
    </>
  )
}
