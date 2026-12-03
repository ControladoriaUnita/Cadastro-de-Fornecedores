/**
 * Rotina diária de vencimentos (cron da Vercel → GET /api/cron/expiry):
 *  1. Documento que vence em até 30 dias → e-mail ao fornecedor e a Suprimentos (uma vez por documento)
 *     Documento que venceu (até 30 dias atrás) → novo e-mail, também uma vez por documento
 *     Fornecedor sem e-mail → Suprimentos é avisado de que ele não recebeu
 *  2. Fornecedor homologado com documento vencido → "Pendente de atualização"
 *  3. "Pendente de atualização" sem documento vencido (renovou) → volta a homologado
 */
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, notInArray, type SQL } from 'drizzle-orm'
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

/** Vencidos há mais que isto não geram e-mail (evita disparar o acúmulo antigo de uma vez). */
export const EXPIRED_NOTICE_MAX_DAYS = 30

type Deps = Omit<PortalDeps, 'storage' | 'uau' | 'company' | 'sanctions'>

const TEXTS = {
  vencendo: {
    title: 'Documentos a vencer',
    intro: 'Os documentos abaixo do seu cadastro na Unità vencem nos próximos 30 dias. Envie as versões atualizadas a Suprimentos para manter o cadastro regular.',
    item: 'vence em',
  },
  vencido: {
    title: 'Documentos vencidos',
    intro: 'Os documentos abaixo do seu cadastro na Unità estão vencidos. Envie as versões atualizadas a Suprimentos o quanto antes: enquanto isso, seu cadastro fica pendente de atualização.',
    item: 'venceu em',
  },
} as const

/**
 * Agrupa por fornecedor os documentos que atendem ao filtro, avisa o fornecedor (e-mail do cadastro) e
 * Suprimentos, e marca os documentos como avisados. Fornecedor sem e-mail: Suprimentos é avisado disso.
 */
async function notifyDocuments(deps: Deps, kind: keyof typeof TEXTS, filter: SQL) {
  const t = TEXTS[kind]
  const rows = await deps.db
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
    .where(and(current(), filter, inArray(suppliers.status, ['homologado', 'pendente_atualizacao'])))

  const bySupplier = new Map<string, typeof rows>()
  for (const d of rows) bySupplier.set(d.supplierId, [...(bySupplier.get(d.supplierId) ?? []), d])
  let withoutEmail = 0
  for (const [supplierId, docs] of bySupplier) {
    const s = docs[0]!
    const module = moduleOfKind(s.personKind)
    const list = docs.map((d) => `• ${d.typeName}: ${t.item} ${brDateLabel(d.expiresAt!)}`)
    const email = s.email?.trim()
    if (email) {
      await notifyAddresses(deps.mailer, [email], { title: t.title, lines: [t.intro, ...list], path: null, requestId: null, module })
    } else withoutEmail++
    await notifyPermission(
      deps.db,
      deps.mailer,
      PERMISSIONS.supplierManage,
      {
        title: `${email ? '' : 'SEM E-MAIL — '}${t.title} — ${s.legalName}`,
        lines: [
          `${s.legalName} (${formatDocument(s.document)}):`,
          ...list,
          email
            ? `Aviso enviado ao fornecedor em ${email}.`
            : 'ATENÇÃO: o fornecedor não tem e-mail cadastrado e NÃO recebeu este aviso. Entre em contato com ele e cadastre um e-mail.',
        ],
        path: `/fornecedores/${supplierId}`,
        requestId: null,
      },
      module,
    )
    await deps.db
      .update(documents)
      .set(kind === 'vencendo' ? { expiryNotifiedAt: deps.now() } : { expiredNotifiedAt: deps.now() })
      .where(inArray(documents.id, docs.map((d) => d.id)))
  }
  return { suppliers: bySupplier.size, documents: rows.length, withoutEmail }
}

export async function runExpiryRoutine(deps: Deps) {
  const now = deps.now()
  const today = brDate(now)
  const limit = brDate(now, EXPIRY_WARNING_DAYS)

  // 1. Avisos: a vencer (até 30 dias) e já vencido (uma vez por documento cada)
  const due = await notifyDocuments(deps, 'vencendo', and(gte(documents.expiresAt, today), lte(documents.expiresAt, limit), isNull(documents.expiryNotifiedAt))!)
  const overdue = await notifyDocuments(
    deps,
    'vencido',
    and(lt(documents.expiresAt, today), gte(documents.expiresAt, brDate(now, -EXPIRED_NOTICE_MAX_DAYS)), isNull(documents.expiredNotifiedAt))!,
  )
  // Vencidos há mais tempo que isso (acúmulo antigo) só ficam marcados, sem e-mail
  await deps.db
    .update(documents)
    .set({ expiredNotifiedAt: now })
    .where(and(isNull(documents.replacedAt), isNull(documents.expiredNotifiedAt), lt(documents.expiresAt, brDate(now, -EXPIRED_NOTICE_MAX_DAYS))))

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

  return {
    warnedSuppliers: due.suppliers,
    warnedDocuments: due.documents,
    expiredSuppliers: overdue.suppliers,
    expiredDocuments: overdue.documents,
    withoutEmail: due.withoutEmail + overdue.withoutEmail,
    pendingUpdate: pending.length,
    restored: restored.length,
  }
}
