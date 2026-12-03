/**
 * Lista de documentos por exigência do modelo: o que foi enviado, situação, validade e ações.
 * Usada na análise (com conferência), na ficha do fornecedor e no portal.
 * Separa documentos de cadastro e de certificação, mostra a descrição no ícone "i",
 * aceita "Não se aplica" (onde o modelo permite) e o pacote alternativo de quem não tem o documento.
 */
import { useRef, useState, type ReactNode } from 'react'
import { Ban, Eye, FileText, Info, Upload } from 'lucide-react'
import type { DocumentDTO, RequirementDTO } from '@shared/contracts'
import { ACCEPTED_MIME, alternativesOf, DOCUMENT_CATEGORY_LABELS, MAX_FILE_BYTES, usesAlternative } from '@shared/domain/documents'
import { Badge, Button, Field, Input, Textarea } from '@/components/ui'
import { formatBytes, formatDate, formatDateTime } from '@/utils/format'
import { cn } from '@/utils/cn'
import { terms } from '@shared/domain/terms'
import { useModule } from '@/app/module'
import { ExpiryBadge, ReviewBadge } from './badges'

export interface UploadValues {
  file: File
  documentTypeId: string
  issuedAt: string | null
  expiresAt: string | null
  /** Documento de um item de lista das categorias (ex.: "frota:<id>") */
  itemKey?: string | null
}

interface Props {
  requirements: RequirementDTO[]
  documents: DocumentDTO[]
  /** URL para abrir o arquivo */
  fileUrl: (doc: DocumentDTO) => string
  onUpload?: (v: UploadValues) => Promise<unknown>
  /** Ações extras por documento (ex.: aprovar/reprovar) */
  renderActions?: (doc: DocumentDTO, req: RequirementDTO) => ReactNode
  /** Mostra documentos que não pertencem ao modelo (ficha do fornecedor) */
  extraDocuments?: boolean
  /** Marca "Não se aplica" com justificativa (só nos itens em que o modelo permite) */
  onNotApplicable?: (documentTypeId: string, justification: string) => Promise<unknown>
}

/** Ícone "i": mostra a descrição do tipo de documento. */
function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label="O que é este documento?"
        aria-expanded={open}
        title={text}
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
        className="inline-flex size-5 items-center justify-center rounded-full text-ink-400 hover:text-primary focus-visible:text-primary"
      >
        <Info className="size-4" />
      </button>
      {open && (
        <span role="tooltip" className="absolute left-0 top-6 z-20 w-72 max-w-[80vw] rounded-control border border-border bg-white p-3 text-xs font-normal text-ink-700 shadow-lg">
          {text}
        </span>
      )}
    </span>
  )
}

function NotApplicableRow({ req, onSave }: { req: RequirementDTO; onSave: NonNullable<Props['onNotApplicable']> }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!open)
    return (
      <Button size="sm" variant="ghost" icon={<Ban className="size-4" />} onClick={() => setOpen(true)} className="mt-2">
        Não se aplica
      </Button>
    )
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await onSave(req.documentTypeId, text.trim())
      setOpen(false)
      setText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-3 rounded-control border border-dashed border-border bg-ink-50 p-3">
      <Field label="Por que este documento não se aplica?" required>
        <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} />
      </Field>
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="primary" loading={busy} disabled={text.trim().length < 5} onClick={save}>
          Confirmar “Não se aplica”
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancelar
        </Button>
      </div>
      {error && <p className="mt-2 text-xs text-error">{error}</p>}
    </div>
  )
}

export function UploadRow({ req, onUpload, itemKey = null }: { req: Pick<RequirementDTO, 'documentTypeId' | 'name' | 'hasExpiry' | 'defaultValidityDays' | 'multiple'>; onUpload: (v: UploadValues) => Promise<unknown>; itemKey?: string | null }) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [issuedAt, setIssuedAt] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pick = (f: File | null) => {
    setError(null)
    if (!f) return setFile(null)
    if (!(ACCEPTED_MIME as readonly string[]).includes(f.type)) return setError('Envie PDF, PNG ou JPG.')
    if (f.size > MAX_FILE_BYTES) return setError(`Arquivo acima de ${formatBytes(MAX_FILE_BYTES)}.`)
    setFile(f)
  }

  const send = async () => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      await onUpload({ file, documentTypeId: req.documentTypeId, issuedAt: issuedAt || null, expiresAt: expiresAt || null, itemKey })
      setFile(null)
      setIssuedAt('')
      setExpiresAt('')
      if (input.current) input.current.value = ''
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha no envio.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 rounded-control border border-dashed border-border bg-ink-50 p-3">
      <div className="flex flex-wrap items-end gap-3">
        <input ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg" className="sr-only" onChange={(e) => pick(e.target.files?.[0] ?? null)} aria-label={`Arquivo: ${req.name}`} />
        <Button size="sm" icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>
          {file ? 'Trocar arquivo' : 'Escolher arquivo'}
        </Button>
        {file && <span className="min-w-0 truncate text-sm text-ink-700">{file.name}</span>}
        {file && req.hasExpiry && (
          <>
            <Field label="Emissão" className="w-40">
              <Input type="date" value={issuedAt} onChange={(e) => setIssuedAt(e.target.value)} className="h-8" />
            </Field>
            <Field label="Validade" className="w-40" hint={!expiresAt && req.defaultValidityDays ? `Padrão: ${req.defaultValidityDays} dias` : undefined}>
              <Input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} className="h-8" />
            </Field>
          </>
        )}
        {file && (
          <Button size="sm" variant="primary" loading={busy} onClick={send}>
            Enviar
          </Button>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-error">{error}</p>}
      <p className="mt-2 text-xs text-text-muted">
        PDF, PNG ou JPG até {formatBytes(MAX_FILE_BYTES)}.{req.multiple && ' Aceita vários arquivos: cada envio soma aos anteriores.'}
      </p>
    </div>
  )
}

export function DocumentList({ requirements, documents, fileUrl, onUpload, renderActions, extraDocuments, onNotApplicable }: Props) {
  const module = useModule()
  // Documentos de itens de lista (frota, destinos) aparecem na seção das categorias
  const current = documents.filter((d) => !d.replaced && !d.itemKey)
  const latest = new Map<string, DocumentDTO>()
  for (const d of current) latest.set(d.documentTypeId, d)
  const extras = extraDocuments ? current.filter((d) => !requirements.some((r) => r.documentTypeId === d.documentTypeId)) : []
  // Escolha do fornecedor entre o documento principal e o pacote alternativo (padrão: o que já foi enviado)
  const [choice, setChoice] = useState<Record<string, 'main' | 'alt'>>({})
  const mode = (id: string) => choice[id] ?? (usesAlternative(requirements, current, id) ? 'alt' : 'main')

  const item = (req: RequirementDTO, nested = false) => {
    const doc = latest.get(req.documentTypeId)
    const others = req.multiple ? current.filter((d) => d.documentTypeId === req.documentTypeId && d !== doc && !d.notApplicable) : []
    return (
      <div className={nested ? 'rounded-control border border-border-soft p-3' : ''}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <FileText className={cn('size-4 shrink-0', doc ? 'text-primary' : 'text-ink-400')} aria-hidden />
              <p className="font-medium text-text">{req.name}</p>
              {req.description && <InfoTip text={req.description} />}
              {req.required ? <Badge tone="neutral">Obrigatório</Badge> : <Badge tone="info">Opcional</Badge>}
              {req.group && <Badge tone="primary">{req.group}</Badge>}
            </div>
            {req.instructions && <p className="mt-0.5 text-sm text-text-muted">{req.instructions}</p>}
            {doc?.notApplicable ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <Badge tone="neutral">Não se aplica</Badge>
                <span className="text-text-muted">
                  “{doc.naJustification}” · {formatDateTime(doc.createdAt)}
                </span>
                <ReviewBadge status={doc.reviewStatus} />
              </div>
            ) : doc ? (
              <>
              {others.map((o) => (
                <div key={o.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <a href={fileUrl(o)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                    <Eye className="size-4" aria-hidden /> {o.fileName}
                  </a>
                  <span className="text-text-muted">enviado {formatDateTime(o.createdAt)}</span>
                  <ReviewBadge status={o.reviewStatus} />
                  <ExpiryBadge state={o.expiry} />
                  {renderActions && renderActions(o, req)}
                </div>
              ))}
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <a href={fileUrl(doc)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                  <Eye className="size-4" aria-hidden /> {doc.fileName}
                </a>
                <span className="text-text-muted">
                  {formatBytes(doc.size)} · enviado {formatDateTime(doc.createdAt)} {doc.uploadedBy === 'supplier' ? terms(module).byPerson : 'pela equipe'}
                </span>
                <ReviewBadge status={doc.reviewStatus} />
                <ExpiryBadge state={doc.expiry} />
                {doc.expiresAt && <span className="text-text-muted">validade {formatDate(doc.expiresAt)}</span>}
                {doc.uauAttachedAt && <Badge tone="success">Anexado no UAU</Badge>}
              </div>
              </>
            ) : (
              <p className="mt-2 text-sm text-text-muted">Nenhum arquivo enviado.</p>
            )}
            {doc?.reviewStatus === 'reprovado' && doc.reviewNote && (
              <p className="mt-2 rounded-control bg-error-soft px-3 py-2 text-sm text-error">Motivo: {doc.reviewNote}</p>
            )}
          </div>
          {doc && renderActions && <div className="flex shrink-0 flex-wrap gap-2">{renderActions(doc, req)}</div>}
        </div>
        {onUpload && <UploadRow req={req} onUpload={onUpload} />}
        {onNotApplicable && req.allowNa && !doc?.notApplicable && <NotApplicableRow req={req} onSave={onNotApplicable} />}
      </div>
    )
  }

  const mains = requirements.filter((r) => !r.alternativeOfTypeId)
  const hasCert = mains.some((r) => r.category === 'certificacao')
  const groups = hasCert
    ? (['cadastro', 'certificacao'] as const).map((c) => ({ c, list: mains.filter((r) => r.category === c) })).filter((g) => g.list.length)
    : [{ c: null, list: mains }]

  return (
    <ul className="divide-y divide-border-soft">
      {groups.map(({ c, list }) => [
        c && (
          <li key={`h-${c}`} className="pb-2 pt-4 text-xs font-semibold uppercase tracking-wide text-text-muted first:pt-0">
            {c === 'cadastro' ? 'Documentos de cadastro' : DOCUMENT_CATEGORY_LABELS[c]}
          </li>
        ),
        ...list.map((req) => {
          const alts = alternativesOf(requirements, req.documentTypeId)
          const m = mode(req.documentTypeId)
          // No portal o fornecedor escolhe; na análise aparecem o principal e as alternativas enviadas
          const showMain = !onUpload || !alts.length || m === 'main'
          const shownAlts = !onUpload ? alts.filter((a) => latest.has(a.documentTypeId) || m === 'alt') : m === 'alt' ? alts : []
          return (
            <li key={req.documentTypeId} className="py-4 first:pt-0 last:pb-0">
              {alts.length > 0 && onUpload && (
                <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-control bg-ink-50 px-3 py-2 text-sm" role="radiogroup" aria-label={req.name}>
                  <span className="flex items-center gap-1.5 font-medium">
                    {req.name}
                    {req.description && <InfoTip text={req.description} />}
                  </span>
                  <label className="flex items-center gap-1.5">
                    <input type="radio" className="accent-primary" checked={m === 'main'} onChange={() => setChoice((x) => ({ ...x, [req.documentTypeId]: 'main' }))} />
                    Tenho este documento
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="radio" className="accent-primary" checked={m === 'alt'} onChange={() => setChoice((x) => ({ ...x, [req.documentTypeId]: 'alt' }))} />
                    Não tenho — vou enviar a alternativa
                  </label>
                </div>
              )}
              {showMain && item(req)}
              {shownAlts.length > 0 && (
                <div className={cn('space-y-2', showMain && 'mt-3 border-l-2 border-border pl-3')}>
                  <p className="text-xs font-medium text-text-muted">{onUpload ? `No lugar de “${req.name}”, envie:` : `Alternativa a “${req.name}”:`}</p>
                  {shownAlts.map((a) => (
                    <div key={a.documentTypeId}>{item(a, true)}</div>
                  ))}
                </div>
              )}
            </li>
          )
        }),
      ])}
      {extras.map((doc) => (
        <li key={doc.id} className="py-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <FileText className="size-4 text-ink-400" aria-hidden />
            <span className="font-medium">{doc.documentTypeName}</span>
            {doc.notApplicable ? (
              <span className="text-text-muted">Não se aplica</span>
            ) : (
              <a href={fileUrl(doc)} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                {doc.fileName}
              </a>
            )}
            <ReviewBadge status={doc.reviewStatus} />
            <ExpiryBadge state={doc.expiry} />
          </div>
        </li>
      ))}
    </ul>
  )
}
