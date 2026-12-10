/**
 * Categorias de atuação (PJ): árvore com multi-seleção, campos de cada categoria e listas dinâmicas
 * (frota de caminhões, destinos finais) com os documentos de cada item.
 * No portal o fornecedor edita; na análise e na ficha a equipe só vê (e confere os documentos dos itens).
 */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, Eye, Plus, Save, Trash2 } from 'lucide-react'
import type { DocumentDTO, ItemTypeDTO, RequirementDTO } from '@shared/contracts'
import {
  categoryByKey,
  childrenOf,
  itemKey,
  normalizeCategories,
  repeatersOf,
  rootCategories,
  type CategoryData,
  type CategoryRepeater,
  type RepeaterItem,
} from '@shared/domain/categories'
import { formatDocument } from '@shared/domain/document-number'
import { Alert, Badge, Button, Field, Input, Select } from '@/components/ui'
import { formatDate, formatDateTime } from '@/utils/format'
import { ExpiryBadge, ReviewBadge } from './badges'
import { DocumentList, UploadRow, type UploadValues } from './DocumentList'

interface Props {
  categories: string[]
  categoryData: Record<string, unknown>
  documents: DocumentDTO[]
  issues?: string[]
  fileUrl: (doc: DocumentDTO) => string
  /** Portal: salva seleção, campos e listas */
  onSave?: (categories: string[], data: CategoryData) => Promise<unknown>
  /** Portal: envia documento de item de lista */
  onUpload?: (v: UploadValues) => Promise<unknown>
  itemTypes?: ItemTypeDTO[]
  /** Ações por documento de item (conferência da equipe) */
  renderActions?: (doc: DocumentDTO) => ReactNode
  /** Portal: exigências das categorias (group = rótulo da categoria), anexadas dentro de cada categoria */
  requirements?: RequirementDTO[]
  onNotApplicable?: (documentTypeId: string, justification: string) => Promise<unknown>
}

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^\w-]/g, '').slice(0, 36)

function ItemDocs({ repeater, item, saved, documents, fileUrl, onUpload, itemTypes, renderActions }: { repeater: CategoryRepeater; item: RepeaterItem; saved: boolean } & Pick<Props, 'documents' | 'fileUrl' | 'onUpload' | 'itemTypes' | 'renderActions'>) {
  const key = itemKey(repeater.key, item.id)
  return (
    <div className="mt-3 space-y-3">
      {repeater.docs.map((name) => {
        const doc = [...documents].reverse().find((d) => !d.replaced && d.itemKey === key && d.documentTypeName === name)
        const type = itemTypes?.find((t) => t.name === name)
        return (
          <div key={name} className="rounded-control border border-border-soft p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{name}</span>
              <Badge tone="neutral">Obrigatório</Badge>
            </div>
            {doc ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <a href={fileUrl(doc)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                  <Eye className="size-4" aria-hidden /> {doc.fileName}
                </a>
                <span className="text-text-muted">enviado {formatDateTime(doc.createdAt)}</span>
                <ReviewBadge status={doc.reviewStatus} />
                <ExpiryBadge state={doc.expiry} />
                {doc.expiresAt && <span className="text-text-muted">validade {formatDate(doc.expiresAt)}</span>}
                {renderActions?.(doc)}
              </div>
            ) : (
              <p className="mt-2 text-sm text-text-muted">Nenhum arquivo enviado.</p>
            )}
            {doc?.reviewStatus === 'reprovado' && doc.reviewNote && <p className="mt-2 rounded-control bg-error-soft px-3 py-2 text-sm text-error">Motivo: {doc.reviewNote}</p>}
            {onUpload && type && (saved ? <UploadRow req={type} onUpload={onUpload} itemKey={key} /> : <p className="mt-2 text-xs text-text-muted">Salve as categorias para anexar o documento deste item.</p>)}
          </div>
        )
      })}
    </div>
  )
}

function fieldValue(repeater: CategoryRepeater, item: RepeaterItem, key: string) {
  const f = repeater.fields.find((x) => x.key === key)
  const v = item[key] ?? ''
  if (f?.kind === 'select' && f.options) return f.options[v] ?? v
  if (f?.kind === 'cnpj') return v ? formatDocument(v.replace(/\D/g, '')) : ''
  return v
}

export function CategoriesSection(props: Props) {
  const { documents, fileUrl, onSave, onUpload, itemTypes, renderActions, requirements = [], onNotApplicable, issues = [] } = props
  const editable = !!onSave
  const [sel, setSel] = useState<string[]>(() => normalizeCategories(props.categories))
  const [data, setData] = useState<CategoryData>(() => (props.categoryData ?? {}) as CategoryData)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedMsg, setSavedMsg] = useState(false)
  const savedItems = new Set(repeatersOf(props.categories).flatMap((r) => (((props.categoryData as CategoryData)[r.key] as RepeaterItem[] | undefined) ?? []).map((it) => itemKey(r.key, it.id))))

  // Marcar/desmarcar salva na hora, para os campos de anexo da categoria aparecerem logo
  const toggle = (key: string, on: boolean) => {
    const drop = new Set([key, ...childrenOf(key).map((c) => c.key)])
    const next = on ? normalizeCategories([...sel, key]) : sel.filter((k) => !drop.has(k))
    setSel(next)
    void save(next)
  }
  const setField = (k: string, v: unknown) => (setSavedMsg(false), setData((d) => ({ ...d, [k]: v })))
  const items = (r: CategoryRepeater) => ((data as Record<string, unknown>)[r.key] as RepeaterItem[] | undefined) ?? []
  const setItems = (r: CategoryRepeater, list: RepeaterItem[]) => setField(r.key, list)

  const save = async (categories = sel) => {
    if (!onSave) return
    setBusy(true)
    setError(null)
    try {
      await onSave(categories, data)
      setSavedMsg(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar.')
    } finally {
      setBusy(false)
    }
  }

  const shown = editable ? sel : normalizeCategories(props.categories)
  if (!editable && !shown.length) return <p className="text-sm text-text-muted">Nenhuma categoria de atuação informada.</p>

  return (
    <div className="space-y-6">
      {/* Árvore */}
      <fieldset disabled={!editable} className="space-y-2">
        <legend className="mb-2 text-sm font-semibold">Categorias de atuação</legend>
        {rootCategories()
          .filter((c) => editable || shown.includes(c.key))
          .map((c) => {
            const on = sel.includes(c.key) || shown.includes(c.key)
            const kids = childrenOf(c.key)
            return (
              <div key={c.key} className="rounded-control border border-border-soft p-3">
                <label className="flex items-start gap-2 text-sm font-medium">
                  <input type="checkbox" className="mt-0.5 accent-primary" checked={on} onChange={(e) => toggle(c.key, e.target.checked)} />
                  <span>
                    {c.label}
                    {c.description && on && <span className="block text-xs font-normal text-text-muted">{c.description}</span>}
                  </span>
                </label>
                {on && kids.length > 0 && (
                  <div className="mt-2 ml-6 grid gap-1.5 sm:grid-cols-2">
                    {kids
                      .filter((k) => editable || shown.includes(k.key))
                      .map((k) => (
                        <label key={k.key} className="flex items-start gap-2 text-sm">
                          <input type="checkbox" className="mt-0.5 accent-primary" checked={sel.includes(k.key) || shown.includes(k.key)} onChange={(e) => toggle(k.key, e.target.checked)} />
                          <span>
                            {k.label}
                            {k.description && <span className="block text-xs text-text-muted">{k.description}</span>}
                          </span>
                        </label>
                      ))}
                  </div>
                )}
              </div>
            )
          })}
      </fieldset>

      {/* Avisos, campos e listas das categorias marcadas */}
      {shown.map((k) => {
        const c = categoryByKey(k)!
        const reqs = requirements.filter((r) => r.group === c.label)
        if (!c.notice && !c.fields?.length && !c.repeaters?.length && !reqs.length) return null
        return (
          <section key={k} className="space-y-3">
            <h4 className="text-sm font-semibold">{c.label}</h4>
            {c.notice && (
              <Alert tone="warning">
                <span className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {c.notice}
                </span>
              </Alert>
            )}
            {c.fields?.map((f) =>
              f.kind === 'accept' ? (
                <label key={f.key} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 accent-primary" disabled={!editable} checked={(data as Record<string, unknown>)[f.key] === true} onChange={(e) => setField(f.key, e.target.checked)} />
                  <span>
                    {f.label}
                    {f.required && <span className="text-error"> *</span>}
                  </span>
                </label>
              ) : (
                <Field key={f.key} label={f.label} required={f.required} className="max-w-md">
                  <Input disabled={!editable} value={String((data as Record<string, unknown>)[f.key] ?? '')} onChange={(e) => setField(f.key, e.target.value)} />
                </Field>
              ),
            )}
            {reqs.length > 0 && <DocumentList requirements={reqs} documents={documents} fileUrl={fileUrl} onUpload={onUpload} onNotApplicable={onNotApplicable} />}
            {c.repeaters?.map((r) => (
              <div key={r.key} className="space-y-3">
                <p className="text-sm font-medium">{r.label}</p>
                {!items(r).length && <p className="text-sm text-text-muted">Nenhum item cadastrado.</p>}
                {items(r).map((it, i) => {
                  const update = (key: string, v: string) => setItems(r, items(r).map((x) => (x.id === it.id ? { ...x, [key]: v } : x)))
                  return (
                    <div key={it.id} className="rounded-control border border-border p-3">
                      <div className="flex flex-wrap items-end gap-3">
                        <span className="pb-2 text-xs font-semibold text-text-muted">nº {i + 1}</span>
                        {r.fields.map((f) =>
                          !editable ? (
                            <div key={f.key} className="text-sm">
                              <p className="text-xs text-text-muted">{f.label}</p>
                              <p className="font-medium">{fieldValue(r, it, f.key) || '—'}</p>
                            </div>
                          ) : f.kind === 'select' ? (
                            <Field key={f.key} label={f.label} required className="w-64">
                              <Select value={it[f.key] ?? ''} onChange={(e) => update(f.key, e.target.value)}>
                                <option value="">Escolha…</option>
                                {Object.entries(f.options ?? {}).map(([v, l]) => (
                                  <option key={v} value={v}>
                                    {l}
                                  </option>
                                ))}
                              </Select>
                            </Field>
                          ) : (
                            <Field key={f.key} label={f.label} required className={f.kind === 'cnpj' ? 'w-52' : 'w-56'}>
                              <Input value={it[f.key] ?? ''} inputMode={f.kind === 'cnpj' ? 'numeric' : undefined} onChange={(e) => update(f.key, e.target.value)} />
                            </Field>
                          ),
                        )}
                        {editable && (
                          <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => setItems(r, items(r).filter((x) => x.id !== it.id))}>
                            Remover
                          </Button>
                        )}
                      </div>
                      {r.key === 'destinos' && it.kind === 'att' && (
                        <Alert tone="warning" className="mt-3">
                          Caso utilize Área de Transbordo e Triagem (ATT), cadastre também todos os destinos finais subsequentes e suas respectivas LOs.
                        </Alert>
                      )}
                      <ItemDocs repeater={r} item={it} saved={savedItems.has(itemKey(r.key, it.id))} documents={documents} fileUrl={fileUrl} onUpload={onUpload} itemTypes={itemTypes} renderActions={renderActions} />
                    </div>
                  )
                })}
                {editable && (
                  <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setItems(r, [...items(r), { id: newId() }])}>
                    {r.addLabel}
                  </Button>
                )}
              </div>
            ))}
          </section>
        )
      })}

      {issues.length > 0 && (
        <Alert tone="warning" title="Pendências nas categorias">
          <ul className="list-disc pl-5">
            {issues.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Alert>
      )}
      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" icon={<Save className="size-4" />} loading={busy} onClick={() => save()}>
            Salvar categorias
          </Button>
          {savedMsg && !busy && <span className="text-sm text-success">Categorias salvas.</span>}
          {error && <span className="text-sm text-error">{error}</span>}
        </div>
      )}
    </div>
  )
}

