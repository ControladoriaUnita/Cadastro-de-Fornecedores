/**
 * Documentos do fornecedor: situação da conferência e vencimento.
 */

export const REVIEW_STATUSES = ['pendente', 'aprovado', 'reprovado'] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

export const REVIEW_LABELS: Record<ReviewStatus, string> = {
  pendente: 'A conferir',
  aprovado: 'Aprovado',
  reprovado: 'Reprovado',
}

/** Dias antes do vencimento em que o documento passa a "vencendo". */
export const EXPIRY_WARNING_DAYS = 30

export type ExpiryState = 'sem_validade' | 'valido' | 'vencendo' | 'vencido'

export function expiryState(expiresAt: string | null, today = new Date()): ExpiryState {
  if (!expiresAt) return 'sem_validade'
  const end = new Date(`${expiresAt.slice(0, 10)}T23:59:59`)
  const days = Math.floor((end.getTime() - today.getTime()) / 86_400_000)
  if (days < 0) return 'vencido'
  if (days <= EXPIRY_WARNING_DAYS) return 'vencendo'
  return 'valido'
}

export const EXPIRY_LABELS: Record<ExpiryState, string> = {
  sem_validade: 'Sem validade',
  valido: 'Válido',
  vencendo: 'Vencendo',
  vencido: 'Vencido',
}

/** Tipos aceitos no envio (PDF e imagens). */
export const ACCEPTED_MIME = ['application/pdf', 'image/png', 'image/jpeg'] as const
/** 4 MB: as funções da Vercel aceitam no máximo 4,5 MB por requisição. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024

/** Segmentação dos tipos de documento. */
export const DOCUMENT_CATEGORIES = ['cadastro', 'certificacao'] as const
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number]
export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = { cadastro: 'Cadastro', certificacao: 'Certificação' }

export interface RequirementLike {
  documentTypeId: string
  required: boolean
  /** Tipo do documento principal que este item substitui (pacote alternativo); null = item normal */
  alternativeOfTypeId?: string | null
}
export interface DocumentLike {
  documentTypeId: string
  reviewStatus: ReviewStatus
  expiresAt: string | null
}

type ItemState = 'ok' | 'missing' | 'pendingReview' | 'rejected' | 'expired'

function itemState(d: DocumentLike | undefined, today: Date): ItemState {
  if (!d) return 'missing'
  if (d.reviewStatus === 'reprovado') return 'rejected'
  if (d.reviewStatus === 'pendente') return 'pendingReview'
  if (expiryState(d.expiresAt, today) === 'vencido') return 'expired'
  return 'ok'
}

/** Alternativas cadastradas para um documento principal. */
export function alternativesOf<R extends RequirementLike>(requirements: R[], mainTypeId: string): R[] {
  return requirements.filter((r) => r.alternativeOfTypeId === mainTypeId)
}

/**
 * O fornecedor seguiu pelo pacote alternativo: não há envio do principal e há envio de alguma alternativa.
 */
export function usesAlternative(requirements: RequirementLike[], documents: DocumentLike[], mainTypeId: string): boolean {
  const alts = alternativesOf(requirements, mainTypeId)
  if (!alts.length) return false
  const sent = new Set(documents.map((d) => d.documentTypeId))
  return !sent.has(mainTypeId) && alts.some((a) => sent.has(a.documentTypeId))
}

/**
 * Situação do conjunto de documentos frente ao modelo:
 *  - missing: obrigatórios sem nenhum arquivo enviado (nem "Não se aplica")
 *  - pendingReview: obrigatórios ainda não conferidos
 *  - rejected: obrigatórios cujo último envio foi reprovado
 *  - expired: obrigatórios vencidos
 * Documento principal com alternativas (ex.: certificação × relatório de auditoria) é cumprido
 * pelo próprio documento ou pelos itens obrigatórios do pacote alternativo.
 */
export function documentChecklist(requirements: RequirementLike[], documents: DocumentLike[], today = new Date()) {
  const latest = new Map<string, DocumentLike>()
  for (const d of documents) latest.set(d.documentTypeId, d) // documentos chegam ordenados do mais antigo ao mais novo
  const result = { missing: [] as string[], pendingReview: [] as string[], rejected: [] as string[], expired: [] as string[] }
  const push = (id: string, st: ItemState) => {
    if (st !== 'ok') result[st].push(id)
  }
  for (const r of requirements.filter((x) => x.required && !x.alternativeOfTypeId)) {
    const main = itemState(latest.get(r.documentTypeId), today)
    if (main !== 'ok' && usesAlternative(requirements, documents, r.documentTypeId)) {
      for (const a of alternativesOf(requirements, r.documentTypeId).filter((x) => x.required)) push(a.documentTypeId, itemState(latest.get(a.documentTypeId), today))
    } else push(r.documentTypeId, main)
  }
  const complete = !result.missing.length && !result.pendingReview.length && !result.rejected.length && !result.expired.length
  return { ...result, complete }
}
