/**
 * Fornecedores: busca por CNPJ/CPF em tempo real, lista, ficha, análise de risco,
 * importação da base do UAU e avaliações.
 */
import { and, desc, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type {
  CertificationRowDTO,
  CertificationSituation,
  CompanyDTO,
  DocumentDTO,
  DocumentLookupDTO,
  EvaluableSupplierDTO,
  EvaluationDTO,
  evaluationSchema,
  ImportResultDTO,
  MyEvaluationDTO,
  RiskCheckDTO,
  SupplierFullDTO,
  SupplierListItemDTO,
  supplierUpdateSchema,
  UauSyncDTO,
  uauSyncSchema,
} from '../../../shared/contracts'
import { personKindOf } from '../../../shared/domain/document-number'
import { MODULE_INFO, moduleOfKind, type Module } from '../../../shared/domain/modules'
import { UAU_ROUTES } from '../../../shared/domain/uau-payload'
import { selectUauSuppliers, UAU_SYNC_MAX_CODE, UAU_SYNC_RANGE, UAU_SYNC_STOP_AFTER_EMPTY } from '../../../shared/domain/uau-suppliers'
import { documentChecklist, expiryState, type ReviewStatus } from '../../../shared/domain/documents'
import { LOW_SCORE, monthKey, PERFORMANCE_ACTIONS, PERFORMANCE_LABELS, performanceStatusFor, supplierScores, weightedAverage } from '../../../shared/domain/evaluation'
import { formatDocument } from '../../../shared/domain/document-number'
import { notifyAddresses, notifyPermission } from '../notifications'
import { CLOSED_STATUSES, type RequestStatus } from '../../../shared/domain/request/status'
import { evaluateRisk, type RiskFacts, type RiskLevel } from '../../../shared/domain/risk'
import { PERMISSIONS } from '../../../shared/domain/roles'
import type { SupplierStatus } from '../../../shared/domain/supplier'
import { schema } from '../../infrastructure/db/client'
import { AppError, can, IntegrationError, notFound, requireModule, requirePermission } from '../context'
import { toRiskCheck, toSupplierDetail } from '../mappers'
import type { UseCaseDeps } from '../ports'
import { loadDocuments, loadModel, notFromDroppedRequest, userNames } from '../shared'
import { loadQualification } from './qualification'
import { resolveWorkName } from './works'
import { listCriteria, loadRiskConfigs } from './settings'
import { checkUauPerson, findUauPerson } from './uau-people'

const { documents, documentTypes, evaluations, requests, riskChecks, supplierModels, suppliers, users } = schema

// ----------------------------------------------------------------------------- busca em tempo real

export async function lookupDocument(deps: UseCaseDeps, document: string): Promise<DocumentLookupDTO> {
  requirePermission(deps.ctx.actor, PERMISSIONS.requestCreate, PERMISSIONS.supplierManage)
  const kind = personKindOf(document)
  if (!kind) throw new AppError('INVALID_DOCUMENT', 'CNPJ ou CPF inválido.', 422)
  requireModule(deps.ctx.actor, moduleOfKind(kind))

  const companyP: Promise<{ company: CompanyDTO | null; error: string | null }> =
    kind === 'PJ'
      ? deps.company.find(document).then(
          (company) => ({ company, error: null }),
          (err) => ({ company: null, error: err instanceof IntegrationError ? err.message : 'Falha ao consultar a Receita.' }),
        )
      : Promise.resolve({ company: null, error: null })

  const existingP = deps.db
    .select({ id: suppliers.id, legalName: suppliers.legalName, status: suppliers.status, uauCodPes: suppliers.uauCodPes })
    .from(suppliers)
    .where(eq(suppliers.document, document))
    .then(async ([s]) => {
      if (!s) return null
      const [open] = await deps.db
        .select({ id: requests.id, number: requests.number })
        .from(requests)
        .where(and(eq(requests.supplierId, s.id), notInArray(requests.status, CLOSED_STATUSES)))
        .limit(1)
      return { id: s.id, legalName: s.legalName, status: s.status as SupplierStatus, uauCodPes: s.uauCodPes, openRequestId: open?.id ?? null, openRequestNumber: open?.number ?? null }
    })

  const [company, found, live] = await Promise.all([companyP, existingP, checkUauPerson(deps.uau, document)])
  const { uauCodPes, ...existing } = found ?? { uauCodPes: null }
  // Regra: quem está na base de Fornecedores (com código do UAU ou já fora de "Em cadastro") está no UAU,
  // mesmo que a consulta ao vivo não ache (ou falhe).
  const inUau = !!found && (uauCodPes != null || found.status !== 'em_cadastro')
  const uau = live.found || !inUau ? live : { found: true, codPes: uauCodPes, name: found!.legalName, error: null }
  return { document, personKind: kind, company: company.company, companyError: company.error, existing: found ? (existing as NonNullable<DocumentLookupDTO['existing']>) : null, uau }
}

// ----------------------------------------------------------------------------- lista e ficha

export async function listSuppliers(deps: UseCaseDeps, module: Module = 'pj'): Promise<SupplierListItemDTO[]> {
  requirePermission(deps.ctx.actor, PERMISSIONS.supplierRead)
  requireModule(deps.ctx.actor, module)
  const today = deps.ctx.now()
  const rows = await deps.db
    // Só as colunas da lista: a base importada do UAU tem milhares de linhas (sem ficha/Receita).
    .select({
      s: {
        id: suppliers.id,
        document: suppliers.document,
        personKind: suppliers.personKind,
        legalName: suppliers.legalName,
        tradeName: suppliers.tradeName,
        status: suppliers.status,
        riskLevel: suppliers.riskLevel,
        uauCodPes: suppliers.uauCodPes,
        source: suppliers.source,
        updatedAt: suppliers.updatedAt,
      },
      modelName: supplierModels.name,
    })
    .from(suppliers)
    .leftJoin(supplierModels, eq(supplierModels.id, suppliers.modelId))
    .where(eq(suppliers.personKind, MODULE_INFO[module].personKind))
    .orderBy(suppliers.legalName)

  const evals = await deps.db
    .select({
      supplierId: evaluations.supplierId,
      avg: sql<string>`avg(${evaluations.average})`,
      n: sql<number>`count(${evaluations.average})::int`,
      // média do mês corrente no horário de Brasília (mesma regra de supplierScores)
      monthAvg: sql<string | null>`avg(${evaluations.average}) filter (where to_char(${evaluations.createdAt} at time zone 'America/Sao_Paulo', 'YYYY-MM') = ${monthKey(today)})`,
      monthN: sql<number>`count(${evaluations.average}) filter (where to_char(${evaluations.createdAt} at time zone 'America/Sao_Paulo', 'YYYY-MM') = ${monthKey(today)})::int`,
    })
    .from(evaluations)
    .groupBy(evaluations.supplierId)
  const evalBy = new Map(evals.map((e) => [e.supplierId, e]))

  const docs = await deps.db
    .select({ supplierId: documents.supplierId, expiresAt: documents.expiresAt })
    .from(documents)
    .leftJoin(requests, eq(requests.id, documents.requestId))
    .where(and(isNull(documents.replacedAt), sql`${documents.expiresAt} is not null`, notFromDroppedRequest))
  const docBy = new Map<string, { expiring: number; expired: number }>()
  for (const d of docs) {
    const st = expiryState(d.expiresAt, today)
    const cur = docBy.get(d.supplierId) ?? { expiring: 0, expired: 0 }
    if (st === 'vencendo') cur.expiring++
    if (st === 'vencido') cur.expired++
    docBy.set(d.supplierId, cur)
  }

  return rows.map(({ s, modelName }) => {
    const e = evalBy.get(s.id)
    const d = docBy.get(s.id)
    return {
      id: s.id,
      document: s.document,
      personKind: s.personKind as 'PJ' | 'PF',
      legalName: s.legalName,
      tradeName: s.tradeName,
      status: s.status as SupplierStatus,
      riskLevel: s.riskLevel as RiskLevel,
      modelName,
      uauCodPes: s.uauCodPes,
      source: s.source as 'app' | 'uau',
      average: e?.avg != null ? Math.round(Number(e.avg) * 100) / 100 : null,
      evaluations: e?.n ?? 0,
      monthAverage: e?.monthAvg != null ? Math.round(Number(e.monthAvg) * 100) / 100 : null,
      monthEvaluations: e?.monthN ?? 0,
      docsExpiring: d?.expiring ?? 0,
      docsExpired: d?.expired ?? 0,
      updatedAt: s.updatedAt.toISOString(),
    }
  })
}

export async function loadRiskChecks(deps: Pick<UseCaseDeps, 'db'>, supplierId: string, limit = 5): Promise<RiskCheckDTO[]> {
  const rows = await deps.db.select().from(riskChecks).where(eq(riskChecks.supplierId, supplierId)).orderBy(desc(riskChecks.ranAt)).limit(limit)
  const names = await userNames(deps.db, rows.map((r) => r.ranBy))
  return rows.map((r) => toRiskCheck(r, r.ranBy ? (names.get(r.ranBy) ?? null) : 'Sistema'))
}

export async function loadEvaluations(deps: Pick<UseCaseDeps, 'db'>, supplierId: string): Promise<EvaluationDTO[]> {
  const rows = await deps.db
    .select({ e: evaluations, name: users.fullName })
    .from(evaluations)
    .innerJoin(users, eq(users.id, evaluations.evaluatorId))
    .where(eq(evaluations.supplierId, supplierId))
    .orderBy(desc(evaluations.createdAt))
  return rows.map(({ e, name }) => ({
    id: e.id,
    workName: e.workName,
    reference: e.reference,
    evaluatorName: name,
    scores: e.scores,
    average: e.average,
    comment: e.comment,
    createdAt: e.createdAt.toISOString(),
  }))
}

export async function getSupplier(deps: UseCaseDeps, id: string): Promise<SupplierFullDTO> {
  requirePermission(deps.ctx.actor, PERMISSIONS.supplierRead)
  const [row] = await deps.db
    .select({ s: suppliers, modelName: supplierModels.name })
    .from(suppliers)
    .leftJoin(supplierModels, eq(supplierModels.id, suppliers.modelId))
    .where(eq(suppliers.id, id))
  if (!row) throw notFound('Fornecedor')
  requireModule(deps.ctx.actor, moduleOfKind(row.s.personKind))
  const [docs, risk, evals, criteria, reqs] = await Promise.all([
    loadDocuments(deps.db, id),
    loadRiskChecks(deps, id),
    loadEvaluations(deps, id),
    listCriteria(deps),
    deps.db
      .select({ id: requests.id, number: requests.number, status: requests.status, createdAt: requests.createdAt })
      .from(requests)
      .where(eq(requests.supplierId, id))
      .orderBy(desc(requests.createdAt)),
  ])
  const scores = supplierScores(evals, deps.ctx.now())
  return {
    uauPending: await uauPendingFor(deps, id, docs),
    supplier: toSupplierDetail(row.s, row.modelName),
    documents: docs,
    riskChecks: risk,
    evaluations: evals,
    criteria,
    average: scores.overall,
    scores,
    requests: reqs.map((r) => ({ id: r.id, number: r.number, status: r.status as RequestStatus, createdAt: r.createdAt.toISOString() })),
  }
}

/** Documentos aprovados e formulários de qualificação que ainda não foram anexados no UAU. */
async function uauPendingFor(deps: UseCaseDeps, supplierId: string, docs: DocumentDTO[]): Promise<SupplierFullDTO['uauPending']> {
  const inUau = await deps.db
    .select({ id: requests.id, number: requests.number, qualificationUauAt: requests.qualificationUauAt })
    .from(requests)
    .where(and(eq(requests.supplierId, supplierId), eq(requests.status, 'gravado_uau'), eq(requests.uauSimulated, false)))
  const forms: SupplierFullDTO['uauPending']['forms'] = []
  for (const r of inUau) {
    if (r.qualificationUauAt) continue
    if ((await loadQualification(deps.db, r)).complete) forms.push({ requestId: r.id, number: r.number })
  }
  return {
    hasUauRequest: inUau.length > 0,
    documents: docs.filter((d) => d.reviewStatus === 'aprovado' && !d.notApplicable && !d.replaced && !d.uauAttachedAt).map((d) => ({ id: d.id, label: `${d.documentTypeName} · ${d.fileName}` })),
    forms,
  }
}

/** Gestões separadas: confere se o usuário tem o módulo (PJ/PF) do cadastro. */
export async function requireSupplierModule(deps: UseCaseDeps, supplierId: string) {
  const [s] = await deps.db.select({ kind: suppliers.personKind }).from(suppliers).where(eq(suppliers.id, supplierId))
  if (!s) throw notFound('Fornecedor')
  requireModule(deps.ctx.actor, moduleOfKind(s.kind))
}

export async function updateSupplier(deps: UseCaseDeps, id: string, input: z.infer<typeof supplierUpdateSchema>) {
  requirePermission(deps.ctx.actor, PERMISSIONS.supplierManage)
  await requireSupplierModule(deps, id)
  const [row] = await deps.db
    .update(suppliers)
    .set({ ...input, updatedAt: deps.ctx.now() })
    .where(eq(suppliers.id, id))
    .returning({ id: suppliers.id })
  if (!row) throw notFound('Fornecedor')
  return getSupplier(deps, id)
}

// ----------------------------------------------------------------------------- Receita + risco

/** Atualiza os dados da Receita do fornecedor (só PJ). */
export async function refreshCompanyData(deps: UseCaseDeps, supplierId: string): Promise<CompanyDTO | null> {
  const [s] = await deps.db.select().from(suppliers).where(eq(suppliers.id, supplierId))
  if (!s) throw notFound('Fornecedor')
  if (s.personKind !== 'PJ') return null
  const company = await deps.company.find(s.document)
  if (company) {
    await deps.db
      .update(suppliers)
      .set({ receita: company as unknown as Record<string, unknown>, receitaCheckedAt: deps.ctx.now(), updatedAt: deps.ctx.now() })
      .where(eq(suppliers.id, supplierId))
  }
  return company
}

export async function runRiskCheck(deps: UseCaseDeps, supplierId: string, requestId: string | null): Promise<RiskCheckDTO> {
  requirePermission(deps.ctx.actor, PERMISSIONS.supplierManage, PERMISSIONS.requestAnalyze)
  const [s] = await deps.db.select().from(suppliers).where(eq(suppliers.id, supplierId))
  if (!s) throw notFound('Fornecedor')
  requireModule(deps.ctx.actor, moduleOfKind(s.personKind))
  if (s.personKind === 'PF') throw new AppError('NO_RISK_PF', 'Pessoas físicas não têm análise de risco.', 422)
  const now = deps.ctx.now()
  const sources: Record<string, unknown> = {}

  let company: CompanyDTO | null = (s.receita as CompanyDTO | null) ?? null
  if (s.personKind === 'PJ') {
    try {
      company = await refreshCompanyData(deps, supplierId)
      sources.receita = company ? { ok: true, fonte: company.fonte } : { ok: false, message: 'CNPJ não encontrado na Receita.' }
    } catch (err) {
      sources.receita = { ok: false, message: err instanceof Error ? err.message : 'Falha na consulta.', usandoUltimaConsulta: !!company }
    }
  } else {
    sources.receita = { ok: false, message: 'Pessoa física: sem consulta à Receita.' }
  }

  const [ceis, cnep] = await Promise.all([deps.sanctions.ceis(s.document), deps.sanctions.cnep(s.document)])
  sources.transparencia = deps.sanctions.configured
    ? { ok: ceis !== null && cnep !== null, ceis: ceis?.items ?? null, cnep: cnep?.items ?? null }
    : { ok: false, message: 'Chave do Portal da Transparência não configurada.' }

  let expectedCnaePrefixes: string[] = []
  let expiredRequiredDocuments = 0
  if (s.modelId) {
    const model = await loadModel(deps.db, s.modelId, s.personKind === 'PJ' ? s.categories : [])
    expectedCnaePrefixes = model.expectedCnaePrefixes
    const docs = await loadDocuments(deps.db, supplierId)
    expiredRequiredDocuments = documentChecklist(model.requirements, docs.filter((d) => !d.itemKey), now).expired.length
  }

  const facts: RiskFacts = {
    situacaoCadastral: company?.situacaoCadastral ?? null,
    dataAbertura: company?.dataAbertura ?? null,
    capitalSocial: company?.capitalSocial ?? null,
    mei: company?.mei ?? null,
    cnaes: company ? [company.cnaePrincipal?.codigo, ...company.cnaesSecundarios.map((c) => c.codigo)].filter((c): c is string => !!c) : [],
    ceis: ceis ? { count: ceis.count } : null,
    cnep: cnep ? { count: cnep.count } : null,
    expectedCnaePrefixes,
    expiredRequiredDocuments,
  }
  const result = evaluateRisk(await loadRiskConfigs(deps.db), facts, now)
  const [row] = await deps.db
    .insert(riskChecks)
    .values({
      supplierId,
      requestId,
      ranBy: deps.ctx.actor.id,
      level: result.level,
      blocked: result.blocked,
      findings: result.findings,
      facts: facts as unknown as Record<string, unknown>,
      sources,
    })
    .returning()
  await deps.db.update(suppliers).set({ riskLevel: result.level, riskCheckedAt: now, updatedAt: now }).where(eq(suppliers.id, supplierId))
  return toRiskCheck(row!, deps.ctx.actor.fullName)
}

// ----------------------------------------------------------------------------- importação da base do UAU

export async function importFromUau(deps: UseCaseDeps, list: string[]): Promise<ImportResultDTO> {
  requirePermission(deps.ctx.actor, PERMISSIONS.supplierManage)
  requireModule(deps.ctx.actor, 'pj')
  const unique = [...new Set(list)]
  const existing = new Map(
    (await deps.db.select({ id: suppliers.id, document: suppliers.document }).from(suppliers).where(inArray(suppliers.document, unique))).map((r) => [
      r.document,
      r.id,
    ]),
  )
  const results: ImportResultDTO['results'] = []
  for (const document of unique) {
    if (existing.has(document)) {
      results.push({ document, outcome: 'ja_existe', message: 'Já está no app.', supplierId: existing.get(document)! })
      continue
    }
    try {
      const person = await findUauPerson(deps.uau, document)
      if (!person) {
        results.push({ document, outcome: 'nao_encontrado', message: 'Não existe no UAU.', supplierId: null })
        continue
      }
      const [s] = await deps.db
        .insert(suppliers)
        .values({
          document,
          personKind: personKindOf(document)!,
          legalName: person.name ?? 'Sem nome no UAU',
          tradeName: person.tradeName,
          email: person.email,
          status: person.active === false ? 'inativo' : 'homologado',
          uauCodPes: person.codPes,
          uauSyncedAt: deps.ctx.now(),
          source: 'uau',
        })
        .returning({ id: suppliers.id })
      results.push({ document, outcome: 'importado', message: `Código UAU ${person.codPes}.`, supplierId: s!.id })
    } catch (err) {
      results.push({ document, outcome: 'erro', message: err instanceof Error ? err.message : 'Falha.', supplierId: null })
    }
  }
  return { results }
}

/** Tempo de cada etapa da importação completa: curto para a barra andar, e longe do limite da Vercel. */
const SYNC_STEP_MS = 8_000

/**
 * Importa a base inteira do UAU em etapas: lê faixas de cod_pes por até ~8 s e devolve
 * de onde continuar. Fornecedor = pessoa jurídica ativa (ver shared/domain/uau-suppliers).
 *  - CNPJ novo → entra como homologado, origem UAU.
 *  - Já importado do UAU → atualiza nome, fantasia, e-mail e código (fica o código mais recente).
 *  - Cadastrado pelo app → só preenche o código do UAU se estiver vazio; nada mais muda.
 */
export async function syncFromUau(deps: UseCaseDeps, input: z.infer<typeof uauSyncSchema>): Promise<UauSyncDTO> {
  requirePermission(deps.ctx.actor, PERMISSIONS.supplierManage)
  // Cada módulo importa o seu tipo de pessoa: PJ = jurídicas ativas; PF = físicas ativas
  const module = deps.ctx.module ?? 'pj'
  requireModule(deps.ctx.actor, module)
  const kind = MODULE_INFO[module].personKind
  const started = Date.now()
  const out: UauSyncDTO = { from: input.from, emptyStreak: input.emptyStreak, done: false, read: 0, created: 0, updated: 0, skipped: { outro_tipo: 0, inativa: 0, invalida: 0, duplicada: 0 } }

  while (Date.now() - started < SYNC_STEP_MS) {
    if (out.emptyStreak >= UAU_SYNC_STOP_AFTER_EMPTY || out.from >= UAU_SYNC_MAX_CODE) {
      out.done = true
      break
    }
    const to = out.from + UAU_SYNC_RANGE
    const res = await deps.uau.call(UAU_ROUTES.findByCondition, { condicaoConsultarPessoa: `cod_pes > ${out.from} and cod_pes <= ${to}` })
    if (!res.ok) throw new IntegrationError(`O UAU respondeu HTTP ${res.status} ao ler as pessoas ${out.from + 1}–${to}. Tente de novo: a importação continua de onde parou.`)
    const rows = (Array.isArray(res.data) ? res.data : []).filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    out.read += rows.length
    out.emptyStreak = rows.length ? 0 : out.emptyStreak + UAU_SYNC_RANGE

    const batch = selectUauSuppliers(rows, kind)
    for (const k of Object.keys(batch.skipped) as (keyof UauSyncDTO['skipped'])[]) out.skipped[k] += batch.skipped[k]
    if (batch.suppliers.length) {
      const now = deps.ctx.now()
      const fromUau = sql`${suppliers.source} = 'uau'`
      const saved = await deps.db
        .insert(suppliers)
        .values(
          batch.suppliers.map((s) => ({
            document: s.document,
            personKind: kind,
            legalName: s.legalName,
            tradeName: s.tradeName,
            email: s.email,
            status: 'homologado',
            uauCodPes: s.codPes,
            uauSyncedAt: now,
            source: 'uau',
          })),
        )
        .onConflictDoUpdate({
          target: suppliers.document,
          set: {
            legalName: sql`case when ${fromUau} then excluded.legal_name else ${suppliers.legalName} end`,
            tradeName: sql`case when ${fromUau} then excluded.trade_name else ${suppliers.tradeName} end`,
            email: sql`case when ${fromUau} then coalesce(excluded.email, ${suppliers.email}) else ${suppliers.email} end`,
            uauCodPes: sql`case when ${fromUau} then excluded.uau_cod_pes else coalesce(${suppliers.uauCodPes}, excluded.uau_cod_pes) end`,
            uauSyncedAt: now,
            updatedAt: now,
          },
          // CNPJ repetido no UAU em lotes diferentes: fica o código mais recente
          setWhere: sql`${suppliers.uauCodPes} is null or excluded.uau_cod_pes >= ${suppliers.uauCodPes}`,
        })
        .returning({ inserted: sql<boolean>`(xmax = 0)` })
      for (const r of saved) r.inserted ? out.created++ : out.updated++
    }
    out.from = to
  }
  return out
}

// ----------------------------------------------------------------------------- avaliações

/**
 * Busca da tela "Avaliar" (Obra): só homologados, só nome e CNPJ. Exige ao menos 2 letras
 * ou 3 dígitos para não devolver a base inteira.
 */
export async function searchEvaluableSuppliers(deps: UseCaseDeps, q: string): Promise<EvaluableSupplierDTO[]> {
  requirePermission(deps.ctx.actor, PERMISSIONS.evaluationCreate)
  const term = q.trim().slice(0, 80)
  const digits = term.replace(/\D/g, '')
  if (term.length < 2) return []
  // % e _ digitados valem como texto, não como curinga do ilike
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  const match = sql`(${suppliers.legalName} ilike ${like} or ${suppliers.tradeName} ilike ${like}${digits.length >= 3 ? sql` or ${suppliers.document} like ${digits + '%'}` : sql``})`
  return deps.db
    .select({ id: suppliers.id, legalName: suppliers.legalName, tradeName: suppliers.tradeName, document: suppliers.document })
    .from(suppliers)
    // avaliação é só do módulo Fornecedores/PJ
    .where(and(inArray(suppliers.status, ['homologado', 'pendente_atualizacao']), eq(suppliers.personKind, 'PJ'), match))
    .orderBy(suppliers.legalName)
    .limit(20)
}

/** Avaliações feitas pelo próprio usuário, mais recentes primeiro. */
export async function myEvaluations(deps: UseCaseDeps): Promise<MyEvaluationDTO[]> {
  requirePermission(deps.ctx.actor, PERMISSIONS.evaluationCreate)
  const rows = await deps.db
    .select({ e: evaluations, legalName: suppliers.legalName, tradeName: suppliers.tradeName })
    .from(evaluations)
    .innerJoin(suppliers, eq(suppliers.id, evaluations.supplierId))
    .where(eq(evaluations.evaluatorId, deps.ctx.actor.id))
    .orderBy(desc(evaluations.createdAt))
    .limit(100)
  return rows.map(({ e, legalName, tradeName }) => ({
    id: e.id,
    supplierId: e.supplierId,
    supplierName: tradeName || legalName,
    workName: e.workName,
    reference: e.reference,
    average: e.average,
    createdAt: e.createdAt.toISOString(),
  }))
}

export async function createEvaluation(deps: UseCaseDeps, input: z.infer<typeof evaluationSchema>): Promise<EvaluationDTO> {
  requirePermission(deps.ctx.actor, PERMISSIONS.evaluationCreate)
  const [s] = await deps.db
    .select({ id: suppliers.id, status: suppliers.status, personKind: suppliers.personKind, lowScoreCount: suppliers.lowScoreCount, legalName: suppliers.legalName, document: suppliers.document, email: suppliers.email })
    .from(suppliers)
    .where(eq(suppliers.id, input.supplierId))
  if (!s) throw notFound('Fornecedor')
  if (s.personKind !== 'PJ') throw new AppError('NO_EVALUATION_PF', 'Pessoas físicas não são avaliadas.', 422)
  // Quem não gere fornecedores (ex.: Obra) só avalia homologados
  if (s.status !== 'homologado' && s.status !== 'pendente_atualizacao' && !can(deps.ctx.actor, PERMISSIONS.supplierManage)) {
    throw new AppError('NOT_HOMOLOGATED', 'Só fornecedores homologados podem ser avaliados.', 422)
  }
  const criteria = (await listCriteria(deps)).filter((c) => c.active)
  const scores = Object.fromEntries(Object.entries(input.scores).filter(([k]) => criteria.some((c) => c.id === k)))
  const missing = criteria.filter((c) => scores[c.id] === undefined)
  if (missing.length) throw new AppError('SCORES_MISSING', `Dê nota para: ${missing.map((c) => c.name).join(', ')}.`, 422)
  const average = weightedAverage(criteria, scores)
  const [e] = await deps.db
    .insert(evaluations)
    .values({
      supplierId: input.supplierId,
      evaluatorId: deps.ctx.actor.id,
      workName: await resolveWorkName(deps.db, input.workName),
      reference: input.reference ?? null,
      scores,
      average,
      comment: input.comment ?? null,
    })
    .returning()
  if (average !== null && average < LOW_SCORE) await escalateLowScore(deps, s, average, e!.workName)
  return {
    id: e!.id,
    workName: e!.workName,
    reference: e!.reference,
    evaluatorName: deps.ctx.actor.fullName,
    scores: e!.scores,
    average: e!.average,
    comment: e!.comment,
    createdAt: e!.createdAt.toISOString(),
  }
}

/**
 * Escalonamento por baixo desempenho (nota final < 5): 1ª ocorrência → Notificado; 2ª → Em reunião de
 * tratativa; 3ª em diante → Bloqueado (o fornecedor também passa a "bloqueado"). Avisa Suprimentos e o fornecedor.
 */
async function escalateLowScore(
  deps: UseCaseDeps,
  s: { id: string; status: string; lowScoreCount: number; legalName: string; document: string; email: string | null },
  average: number,
  workName: string,
) {
  const count = s.lowScoreCount + 1
  const perf = performanceStatusFor(count)
  await deps.db
    .update(suppliers)
    .set({ lowScoreCount: count, performanceStatus: perf, ...(perf === 'bloqueado' ? { status: 'bloqueado' } : {}), updatedAt: deps.ctx.now() })
    .where(eq(suppliers.id, s.id))
  if (perf === 'normal') return
  const lines = [
    `${s.legalName} (${formatDocument(s.document)}) recebeu nota final ${average.toFixed(2).replace('.', ',')} na obra ${workName} — ${count}ª ocorrência abaixo de ${LOW_SCORE}.`,
    `Situação: ${PERFORMANCE_LABELS[perf]}. ${PERFORMANCE_ACTIONS[perf]}`,
  ]
  await notifyPermission(deps.db, deps.mailer, PERMISSIONS.supplierManage, { title: `Baixo desempenho — ${s.legalName}`, lines, path: `/fornecedores/${s.id}`, requestId: null }, 'pj')
  if (s.email) {
    await notifyAddresses(deps.mailer, [s.email], {
      title: 'Avaliação de desempenho',
      lines: [`Sua empresa recebeu nota final ${average.toFixed(2).replace('.', ',')} em avaliação de fornecimento da Unità (${count}ª ocorrência abaixo de ${LOW_SCORE}).`, PERFORMANCE_ACTIONS[perf]],
      path: null,
      requestId: null,
      module: 'pj',
    })
  }
}

/** Encerra a tratativa: zera as ocorrências. Se estava bloqueado pelo desempenho, volta a homologado. */
export async function resetPerformance(deps: UseCaseDeps, supplierId: string) {
  requirePermission(deps.ctx.actor, PERMISSIONS.supplierManage)
  const [s] = await deps.db.select({ status: suppliers.status, perf: suppliers.performanceStatus }).from(suppliers).where(eq(suppliers.id, supplierId))
  if (!s) throw notFound('Fornecedor')
  await deps.db
    .update(suppliers)
    .set({ lowScoreCount: 0, performanceStatus: 'normal', ...(s.perf === 'bloqueado' && s.status === 'bloqueado' ? { status: 'homologado' } : {}), updatedAt: deps.ctx.now() })
    .where(eq(suppliers.id, supplierId))
  return getSupplier(deps, supplierId)
}

/** Tipos de documento do fornecedor (para upload pela equipe quando ele não tem modelo). */
export async function activeDocumentTypeIds(deps: UseCaseDeps) {
  return (await deps.db.select({ id: documentTypes.id }).from(documentTypes).where(eq(documentTypes.active, true))).map((r) => r.id)
}

// ----------------------------------------------------------------------------- certificação

/**
 * Painel de certificação: fornecedores PJ com documentos de certificação ou cujo modelo os exige,
 * com a situação de validade de cada documento e o que falta.
 */
export async function listCertifications(deps: UseCaseDeps): Promise<CertificationRowDTO[]> {
  requirePermission(deps.ctx.actor, PERMISSIONS.supplierRead)
  requireModule(deps.ctx.actor, 'pj')
  const today = deps.ctx.now()
  const { modelRequirements } = schema

  const certTypes = await deps.db
    .select({ id: documentTypes.id, name: documentTypes.name })
    .from(documentTypes)
    .where(and(eq(documentTypes.category, 'certificacao'), eq(documentTypes.module, 'pj')))
  if (!certTypes.length) return []
  const certIds = certTypes.map((t) => t.id)
  const typeName = new Map(certTypes.map((t) => [t.id, t.name]))

  const reqs = await deps.db
    .select({ modelId: modelRequirements.modelId, typeId: modelRequirements.documentTypeId, required: modelRequirements.required, altOf: modelRequirements.alternativeOfTypeId })
    .from(modelRequirements)
    .where(inArray(modelRequirements.documentTypeId, certIds))
  const reqsByModel = new Map<string, typeof reqs>()
  for (const r of reqs) reqsByModel.set(r.modelId, [...(reqsByModel.get(r.modelId) ?? []), r])

  const docs = await deps.db
    .select({
      id: documents.id,
      supplierId: documents.supplierId,
      typeId: documents.documentTypeId,
      issuedAt: documents.issuedAt,
      expiresAt: documents.expiresAt,
      reviewStatus: documents.reviewStatus,
      notApplicable: documents.notApplicable,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .leftJoin(requests, eq(requests.id, documents.requestId))
    .where(and(isNull(documents.replacedAt), inArray(documents.documentTypeId, certIds), notFromDroppedRequest, sql`${documents.reviewStatus} <> 'reprovado'`))
  const docsBy = new Map<string, typeof docs>()
  for (const d of docs) docsBy.set(d.supplierId, [...(docsBy.get(d.supplierId) ?? []), d])

  const modelIds = [...reqsByModel.keys()]
  const supplierIds = [...docsBy.keys()]
  const conds = [...(modelIds.length ? [inArray(suppliers.modelId, modelIds)] : []), ...(supplierIds.length ? [inArray(suppliers.id, supplierIds)] : [])]
  if (!conds.length) return []
  const rows = await deps.db
    .select({
      id: suppliers.id,
      document: suppliers.document,
      legalName: suppliers.legalName,
      tradeName: suppliers.tradeName,
      status: suppliers.status,
      riskLevel: suppliers.riskLevel,
      modelId: suppliers.modelId,
      modelName: supplierModels.name,
    })
    .from(suppliers)
    .leftJoin(supplierModels, eq(supplierModels.id, suppliers.modelId))
    .where(and(eq(suppliers.personKind, 'PJ'), or(...conds)))

  const evals = rows.length
    ? await deps.db
        .select({ supplierId: evaluations.supplierId, avg: sql<string>`avg(${evaluations.average})` })
        .from(evaluations)
        .where(inArray(evaluations.supplierId, rows.map((r) => r.id)))
        .groupBy(evaluations.supplierId)
    : []
  const avgBy = new Map(evals.map((e) => [e.supplierId, e.avg]))

  const RANK: Record<CertificationSituation, number> = { vencido: 0, vencendo: 1, pendente: 2, alternativa: 3, valido: 4, nao_aplica: 5 }
  return rows
    .map((s): CertificationRowDTO => {
      const modelReqs = (s.modelId && reqsByModel.get(s.modelId)) || []
      const altTypes = new Set(modelReqs.filter((r) => r.altOf).map((r) => r.typeId))
      const sdocs = (docsBy.get(s.id) ?? []).map((d) => ({
        id: d.id,
        documentTypeId: d.typeId,
        typeName: typeName.get(d.typeId) ?? 'Documento',
        alternative: altTypes.has(d.typeId),
        issuedAt: d.issuedAt,
        expiresAt: d.expiresAt,
        expiry: expiryState(d.expiresAt, today),
        reviewStatus: d.reviewStatus as ReviewStatus,
        notApplicable: d.notApplicable,
        createdAt: d.createdAt.toISOString(),
      }))
      const has = new Set(sdocs.map((d) => d.documentTypeId))
      const missing = modelReqs
        .filter((r) => !r.altOf && r.required && !has.has(r.typeId) && !modelReqs.some((a) => a.altOf === r.typeId && has.has(a.typeId)))
        .map((r) => typeName.get(r.typeId) ?? 'Documento')

      const live = sdocs.filter((d) => !d.notApplicable)
      let situation: CertificationSituation
      if (live.some((d) => d.expiry === 'vencido')) situation = 'vencido'
      else if (live.some((d) => d.expiry === 'vencendo')) situation = 'vencendo'
      else if (missing.length || !sdocs.length) situation = 'pendente'
      else if (!live.length) situation = 'nao_aplica'
      else if (live.every((d) => d.alternative)) situation = 'alternativa'
      else situation = 'valido'

      const dates = live.map((d) => d.expiresAt).filter((x): x is string => !!x).sort()
      const avg = avgBy.get(s.id)
      return {
        supplierId: s.id,
        document: s.document,
        legalName: s.legalName,
        tradeName: s.tradeName,
        status: s.status as SupplierStatus,
        riskLevel: s.riskLevel as RiskLevel,
        modelName: s.modelName,
        average: avg != null ? Math.round(Number(avg) * 100) / 100 : null,
        situation,
        nextExpiry: dates[0] ?? null,
        docs: sdocs.sort((a, b) => a.typeName.localeCompare(b.typeName, 'pt-BR')),
        missing,
      }
    })
    .sort((a, b) => RANK[a.situation] - RANK[b.situation] || a.legalName.localeCompare(b.legalName, 'pt-BR'))
}
