/**
 * Consultas e operações reaproveitadas por vários casos de uso.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { DocumentDTO, ItemTypeDTO, ModelDTO, RequirementDTO } from '../../shared/contracts'
import { categoryDocs, REPEATER_DOC_TYPES } from '../../shared/domain/categories'
import { ACCEPTED_MIME, MAX_FILE_BYTES } from '../../shared/domain/documents'
import type { RequestStatus } from '../../shared/domain/request/status'
import { COMMERCIAL_REFERENCES_DOC } from '../../shared/domain/supplier'
import type { Db } from '../infrastructure/db/client'
import { schema } from '../infrastructure/db/client'
import { sha256 } from '../infrastructure/security'
import { AppError, notFound } from './context'
import { toDocument, toModel } from './mappers'
import type { FileStorage } from './ports'

const { documents, documentTypes, modelRequirements, requestEvents, requests, supplierModels, users } = schema

/**
 * Vencimentos: documento de solicitação cancelada ou recusada não precisa de renovação.
 * Usar com LEFT JOIN em requests por documents.request_id (documento sem solicitação continua valendo).
 */
export const notFromDroppedRequest = sql`(${requests.status} is null or ${requests.status} not in ('cancelado', 'recusado'))`

/**
 * Modelo com as exigências. Com categorias de atuação, soma os documentos de cada categoria marcada
 * (sem repetir tipo; os itens do modelo vêm primeiro).
 */
export async function loadModel(db: Db, modelId: string, categories: string[] = []): Promise<ModelDTO> {
  const [m] = await db.select().from(supplierModels).where(eq(supplierModels.id, modelId))
  if (!m) throw notFound('Modelo')
  const reqs = await db
    .select({ req: modelRequirements, type: documentTypes })
    .from(modelRequirements)
    .innerJoin(documentTypes, eq(documentTypes.id, modelRequirements.documentTypeId))
    .where(eq(modelRequirements.modelId, modelId))
  const model = toModel(m, reqs)
  if (m.commercialReferences) {
    // Imagem gerada no portal com as respostas: entra como documento obrigatório (conferência e envio ao UAU)
    const [t] = await db
      .select()
      .from(documentTypes)
      .where(and(eq(documentTypes.module, m.personKind === 'PF' ? 'pf' : 'pj'), eq(documentTypes.name, COMMERCIAL_REFERENCES_DOC), eq(documentTypes.active, true)))
    if (t && !model.requirements.some((q) => q.documentTypeId === t.id)) {
      model.requirements.push({
        documentTypeId: t.id,
        name: t.name,
        description: t.description,
        hasExpiry: false,
        defaultValidityDays: null,
        required: true,
        instructions: null,
        category: t.category,
        allowNa: false,
        alternativeOfTypeId: null,
        multiple: false,
        group: null,
      })
    }
  }
  if (categories.length) model.requirements.push(...(await categoryRequirements(db, categories)).filter((r) => !model.requirements.some((q) => q.documentTypeId === r.documentTypeId)))
  return model
}

/** Tipos de documento PJ por nome (os das categorias). */
export async function pjTypesByName(db: Db, names: string[]) {
  if (!names.length) return new Map<string, typeof documentTypes.$inferSelect>()
  const rows = await db.select().from(documentTypes).where(and(eq(documentTypes.module, 'pj'), inArray(documentTypes.name, names)))
  return new Map(rows.map((t) => [t.name, t]))
}

/** Tipos de documento dos itens de lista (frota, destinos). */
export async function itemTypes(db: Db): Promise<ItemTypeDTO[]> {
  const types = await pjTypesByName(db, REPEATER_DOC_TYPES)
  return [...types.values()]
    .filter((t) => t.active)
    .map((t) => ({ documentTypeId: t.id, name: t.name, description: t.description, hasExpiry: t.hasExpiry, defaultValidityDays: t.defaultValidityDays, multiple: false }))
}

/** Exigências das categorias marcadas, no formato do modelo. Tipo inexistente ou inativo é ignorado. */
export async function categoryRequirements(db: Db, categories: string[]): Promise<RequirementDTO[]> {
  const docs = categoryDocs(categories)
  const types = await pjTypesByName(db, [...new Set(docs.flatMap((d) => [d.type, ...(d.alternativeOf ? [d.alternativeOf] : [])]))])
  const out: RequirementDTO[] = []
  for (const d of docs) {
    const t = types.get(d.type)
    if (!t || !t.active) continue
    out.push({
      documentTypeId: t.id,
      name: t.name,
      description: t.description,
      hasExpiry: t.hasExpiry,
      defaultValidityDays: t.defaultValidityDays,
      required: d.required,
      instructions: d.instructions ?? null,
      category: t.category,
      allowNa: !!d.allowNa,
      alternativeOfTypeId: d.alternativeOf ? (types.get(d.alternativeOf)?.id ?? null) : null,
      multiple: !!d.multiple,
      group: d.category,
    })
  }
  return out
}

/** Documentos do fornecedor, do mais antigo ao mais novo (os substituídos ficam marcados). */
export async function loadDocuments(db: Db, supplierId: string, opts: { includeReplaced?: boolean } = {}): Promise<DocumentDTO[]> {
  const rows = await db
    .select({ doc: documents, typeName: documentTypes.name, reviewer: users.fullName })
    .from(documents)
    .innerJoin(documentTypes, eq(documentTypes.id, documents.documentTypeId))
    .leftJoin(users, eq(users.id, documents.reviewedBy))
    .where(and(eq(documents.supplierId, supplierId), opts.includeReplaced ? undefined : isNull(documents.replacedAt)))
    .orderBy(asc(documents.createdAt))
  return rows.map((r) => toDocument(r.doc, r.typeName, r.reviewer))
}

export async function recordEvent(
  db: Db,
  e: {
    requestId: string
    actorId: string | null
    actorLabel: string
    kind: string
    fromStatus?: RequestStatus | null
    toStatus?: RequestStatus | null
    comment?: string | null
    payload?: Record<string, unknown> | null
  },
) {
  await db.insert(requestEvents).values({
    requestId: e.requestId,
    actorId: e.actorId,
    actorLabel: e.actorLabel,
    kind: e.kind,
    fromStatus: e.fromStatus ?? null,
    toStatus: e.toStatus ?? null,
    comment: e.comment ?? null,
    payload: e.payload ?? null,
  })
}

/** Confere o tipo real do arquivo pelos primeiros bytes (não confia na extensão nem no navegador). */
function sniffMime(buf: Buffer): (typeof ACCEPTED_MIME)[number] | null {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf'
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  return null
}

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' }

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export interface UploadInput {
  supplierId: string
  requestId: string | null
  documentTypeId: string
  file: File
  issuedAt: string | null
  expiresAt: string | null
  uploadedBy: 'supplier' | 'user'
  userId: string | null
  /** Tipos permitidos (os do modelo); null = qualquer tipo ativo */
  allowedTypeIds: string[] | null
  /** Item de lista das categorias (ex.: "frota:<id>") */
  itemKey?: string | null
  /** Soma ao envio anterior do mesmo tipo em vez de substituí-lo */
  keepPrevious?: boolean
}

/** Valida, guarda o arquivo e registra o documento (substituindo o envio anterior do mesmo tipo). */
export async function saveDocument(db: Db, storage: FileStorage, input: UploadInput, now: Date) {
  if (input.allowedTypeIds && !input.allowedTypeIds.includes(input.documentTypeId)) {
    throw new AppError('DOCUMENT_TYPE_NOT_ALLOWED', 'Este documento não faz parte do modelo deste cadastro.', 422)
  }
  const [type] = await db.select().from(documentTypes).where(eq(documentTypes.id, input.documentTypeId))
  if (!type || !type.active) throw notFound('Tipo de documento')
  if (input.file.size === 0) throw new AppError('EMPTY_FILE', 'Arquivo vazio.', 422)
  if (input.file.size > MAX_FILE_BYTES) throw new AppError('FILE_TOO_LARGE', 'Arquivo acima de 4 MB. Reduza o tamanho (ex.: PDF compactado).', 413)
  const data = Buffer.from(await input.file.arrayBuffer())
  const mime = sniffMime(data)
  if (!mime) throw new AppError('FILE_TYPE', 'Envie PDF, PNG ou JPG.', 415)

  // Validade: a informada; senão a padrão do tipo a partir da emissão (ou de hoje)
  let expiresAt = input.expiresAt
  if (type.hasExpiry && !expiresAt && type.defaultValidityDays) {
    expiresAt = addDays(input.issuedAt ?? now.toISOString().slice(0, 10), type.defaultValidityDays)
  }

  const hash = sha256(data)
  // Tira os acentos antes (Certidão → Certidao); o que sobrar fora de [letras, números, . - espaço] vira _
  const safeName =
    input.file.name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\w.\- ]+/g, '_')
      .slice(-120) || `documento.${EXT[mime]}`
  const key = `suppliers/${input.supplierId}/${now.getTime()}-${hash.slice(0, 12)}.${EXT[mime]}`
  await storage.put(key, data, mime)

  const itemKey = input.itemKey ?? null
  if (!input.keepPrevious) {
    await db
      .update(documents)
      .set({ replacedAt: now })
      .where(
        and(
          eq(documents.supplierId, input.supplierId),
          eq(documents.documentTypeId, input.documentTypeId),
          isNull(documents.replacedAt),
          itemKey ? eq(documents.itemKey, itemKey) : isNull(documents.itemKey),
        ),
      )
  } else {
    // Vários arquivos: um "Não se aplica" anterior deixa de valer
    await db
      .update(documents)
      .set({ replacedAt: now })
      .where(and(eq(documents.supplierId, input.supplierId), eq(documents.documentTypeId, input.documentTypeId), isNull(documents.replacedAt), eq(documents.notApplicable, true)))
  }
  const [doc] = await db
    .insert(documents)
    .values({
      supplierId: input.supplierId,
      requestId: input.requestId,
      documentTypeId: input.documentTypeId,
      itemKey,
      fileName: safeName,
      mime,
      size: data.length,
      storageKey: key,
      sha256: hash,
      uploadedBy: input.uploadedBy,
      uploadedByUserId: input.userId,
      issuedAt: input.issuedAt,
      expiresAt: type.hasExpiry ? expiresAt : null,
    })
    .returning()
  return toDocument(doc!, type.name, null, now)
}

/** "Não se aplica": registro sem arquivo, com justificativa, que passa pela mesma conferência. */
export async function saveNotApplicable(
  db: Db,
  input: { supplierId: string; requestId: string | null; documentTypeId: string; justification: string; uploadedBy: 'supplier' | 'user'; userId: string | null; allowedTypeIds: string[] },
  now: Date,
) {
  if (!input.allowedTypeIds.includes(input.documentTypeId)) {
    throw new AppError('NA_NOT_ALLOWED', 'Este documento não aceita "Não se aplica" neste cadastro.', 422)
  }
  const [type] = await db.select().from(documentTypes).where(eq(documentTypes.id, input.documentTypeId))
  if (!type || !type.active) throw notFound('Tipo de documento')
  await db
    .update(documents)
    .set({ replacedAt: now })
    .where(and(eq(documents.supplierId, input.supplierId), eq(documents.documentTypeId, input.documentTypeId), isNull(documents.replacedAt), isNull(documents.itemKey)))
  const [doc] = await db
    .insert(documents)
    .values({
      supplierId: input.supplierId,
      requestId: input.requestId,
      documentTypeId: input.documentTypeId,
      fileName: 'Não se aplica',
      mime: '',
      size: 0,
      storageKey: '',
      sha256: '',
      uploadedBy: input.uploadedBy,
      uploadedByUserId: input.userId,
      notApplicable: true,
      naJustification: input.justification,
    })
    .returning()
  return toDocument(doc!, type.name, null, now)
}

export async function readDocumentFile(db: Db, storage: FileStorage, documentId: string, supplierId?: string) {
  const [doc] = await db.select().from(documents).where(eq(documents.id, documentId))
  if (!doc || (supplierId && doc.supplierId !== supplierId) || doc.notApplicable) throw notFound('Documento')
  return { doc, data: await storage.get(doc.storageKey) }
}

export async function userNames(db: Db, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))]
  if (!unique.length) return new Map<string, string>()
  const rows = await db.select({ id: users.id, name: users.fullName }).from(users).where(inArray(users.id, unique))
  return new Map(rows.map((r) => [r.id, r.name]))
}
