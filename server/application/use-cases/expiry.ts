/**
 * Rotina diária de vencimentos (cron da Vercel → GET /api/cron/expiry):
 *  1. Documento com validade que vence em até 30 dias → e-mail ao fornecedor e a Suprimentos (uma vez por documento)
 *  2. Fornecedor homologado com documento vencido → "Pendente de atualização"
 *  3. "Pendente de atualização" sem documento vencido (renovou) → volta a homologado
 */
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, notInArray } from 'drizzle-orm'
import { formatDocument } from '../../../shared/domain/document-number'
import { EXPIRY_WARNING_DAYS } from '../../../shared/domain/documents'
import { moduleOfKind } from '../../../shared/domain/modules'
import { PERMISSIONS } from '../../../shared/domain/roles'
import { schema } from '../../infrastructure/db/client'
import { notifyAddresses, notifyPermission } from '../notifications'
import type { PortalDeps } from '../ports'
import { notFromDroppedRequest } from '../shared'

const { documents, documentTypes, requests, suppliers } = schema

/** Data de hoje em Brasília (AAAA-MM-DD), somando dias. */
function brDate(now: Date, plusDays = 0) {
  const d = new Date(now.getTime() + plusDays * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d)
}

const brDateLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

/** Documentos válidos (não substituídos, com arquivo, fora de solicitação cancelada/recusada). */
const current = () => and(isNull(documents.replacedAt), eq(documents.notApplicable, false), isNotNull(documents.expiresAt), notFromDroppedRequest)

export async function runExpiryRoutine(deps: Omit<PortalDeps, 'storage' | 'uau' | 'company' | 'sanctions'>) {
  const now = deps.now()
  const today = brDate(now)
  const limit = brDate(now, EXPIRY_WARNING_DAYS)

  // 1. Avisos de vencimento próximo
  const due = await deps.db
    .select({
      id: documents.id,
      expiresAt: documents.expiresAt,
      typeName: documentTypes.name,
      supplierId: suppliers.id,
      legalName: suppliers.legalName,
      document: suppliers.document,
      email: suppliers.email,
      personKind: suppliers.personKind,
    })
    .from(documents)
    .innerJoin(documentTypes, eq(documentTypes.id, documents.documentTypeId))
    .innerJoin(suppliers, eq(suppliers.id, documents.supplierId))
    .leftJoin(requests, eq(requests.id, documents.requestId))
    .where(and(current(), gte(documents.expiresAt, today), lte(documents.expiresAt, limit), isNull(documents.expiryNotifiedAt), inArray(suppliers.status, ['homologado', 'pendente_atualizacao'])))

  const bySupplier = new Map<string, typeof due>()
  for (const d of due) bySupplier.set(d.supplierId, [...(bySupplier.get(d.supplierId) ?? []), d])
  for (const [supplierId, docs] of bySupplier) {
    const s = docs[0]!
    const module = moduleOfKind(s.personKind)
    const list = docs.map((d) => `• ${d.typeName}: vence em ${brDateLabel(d.expiresAt!)}`)
    if (s.email) {
      await notifyAddresses(deps.mailer, [s.email], {
        title: 'Documentos a vencer',
        lines: ['Os documentos abaixo do seu cadastro na Unità vencem nos próximos 30 dias. Envie as versões atualizadas a Suprimentos para manter o cadastro regular.', ...list],
        path: null,
        requestId: null,
        module,
      })
    }
    await notifyPermission(
      deps.db,
      deps.mailer,
      PERMISSIONS.supplierManage,
      { title: `Documentos a vencer — ${s.legalName}`, lines: [`${s.legalName} (${formatDocument(s.document)}):`, ...list], path: `/fornecedores/${supplierId}`, requestId: null },
      module,
    )
    await deps.db.update(documents).set({ expiryNotifiedAt: now }).where(inArray(documents.id, docs.map((d) => d.id)))
  }

  // 2 e 3. Situação "Pendente de atualização"
  const expired = await deps.db
    .selectDistinct({ supplierId: documents.supplierId })
    .from(documents)
    .leftJoin(requests, eq(requests.id, documents.requestId))
    .where(and(current(), lt(documents.expiresAt, today)))
  const expiredIds = expired.map((e) => e.supplierId)

  const pending = expiredIds.length
    ? await deps.db
        .update(suppliers)
        .set({ status: 'pendente_atualizacao', updatedAt: now })
        .where(and(eq(suppliers.status, 'homologado'), inArray(suppliers.id, expiredIds)))
        .returning({ id: suppliers.id })
    : []
  const restored = await deps.db
    .update(suppliers)
    .set({ status: 'homologado', updatedAt: now })
    .where(and(eq(suppliers.status, 'pendente_atualizacao'), expiredIds.length ? notInArray(suppliers.id, expiredIds) : undefined))
    .returning({ id: suppliers.id })

  return { warnedSuppliers: bySupplier.size, warnedDocuments: due.length, pendingUpdate: pending.length, restored: restored.length }
}
