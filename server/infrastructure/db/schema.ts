/**
 * Schema do banco (Neon / PostgreSQL). Alterou aqui? Rode `npm run db:generate` e depois `npm run db:migrate`.
 */
import { sql } from 'drizzle-orm'
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

const id = () => uuid('id').primaryKey().defaultRandom()
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()

// ----------------------------------------------------------------------------- equipe

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  roles: text('roles').array().notNull().default(sql`'{}'::text[]`),
  active: boolean('active').notNull().default(true),
  /** Object ID do Microsoft Entra (preenchido no primeiro login) */
  entraOid: text('entra_oid').unique(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** Trilhas de apresentação já vistas (chaves de shared/domain/tours.ts) */
  toursSeen: text('tours_seen').array().notNull().default(sql`'{}'::text[]`),
  createdAt: createdAt(),
})

/** Cargos: conjuntos de permissões editáveis no Painel dev (users.roles guarda as chaves). */
export const roles = pgTable('roles', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  permissions: text('permissions').array().notNull().default(sql`'{}'::text[]`),
  /**
   * Módulo do cargo: pj (Fornecedores/PJ) ou pf (Pessoas Físicas/PF). Cada módulo tem cargos,
   * usuários e Painel dev próprios. null = Dev geral (acesso total aos dois módulos).
   */
  module: text('module'),
  /** Cargo de sistema (dev): não pode ser apagado nem perder permissões */
  system: boolean('system').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ----------------------------------------------------------------------------- configuração (perfil dev)

export const documentTypes = pgTable('document_types', {
  id: id(),
  name: text('name').notNull(),
  description: text('description'),
  hasExpiry: boolean('has_expiry').notNull().default(false),
  /** Validade padrão quando o documento não traz data (ex.: certidões de 30/90/180 dias) */
  defaultValidityDays: integer('default_validity_days'),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
  /** Módulo dono do tipo (cada módulo tem a sua lista no Painel dev) */
  module: text('module').notNull().default('pj'),
  /** Segmentação: documento de cadastro ou de certificação */
  category: text('category').$type<'cadastro' | 'certificacao'>().notNull().default('cadastro'),
  createdAt: createdAt(),
})

export const supplierModels = pgTable('supplier_models', {
  id: id(),
  name: text('name').notNull(),
  description: text('description'),
  /** PJ, PF ou ambos */
  personKind: text('person_kind').notNull().default('PJ'),
  /** Prefixos de CNAE esperados (vazio = sem restrição) */
  expectedCnaePrefixes: text('expected_cnae_prefixes').array().notNull().default(sql`'{}'::text[]`),
  /** O fornecedor preenche as referências comerciais na ficha */
  commercialReferences: boolean('commercial_references').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const modelRequirements = pgTable(
  'model_requirements',
  {
    id: id(),
    modelId: uuid('model_id').notNull().references(() => supplierModels.id, { onDelete: 'cascade' }),
    documentTypeId: uuid('document_type_id').notNull().references(() => documentTypes.id),
    required: boolean('required').notNull().default(true),
    instructions: text('instructions'),
    sort: integer('sort').notNull().default(0),
    /** O fornecedor pode marcar "Não se aplica" (com justificativa) em vez de anexar */
    allowNa: boolean('allow_na').notNull().default(false),
    /**
     * Alternativa: este documento substitui o documento principal (tipo informado aqui) para quem
     * não o possui (ex.: relatório de auditoria no lugar da certificação). Em alternativas,
     * "required" diz se o item é obrigatório dentro do pacote alternativo.
     */
    alternativeOfTypeId: uuid('alternative_of_type_id').references(() => documentTypes.id),
  },
  (t) => [uniqueIndex('model_requirements_unique').on(t.modelId, t.documentTypeId)],
)

export const evaluationCriteria = pgTable('evaluation_criteria', {
  id: id(),
  name: text('name').notNull(),
  description: text('description'),
  weight: integer('weight').notNull().default(1),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
  createdAt: createdAt(),
})

/** Obras da Unità (lista suspensa nos campos "Obra"); cadastro inicial veio da ferramenta de Planejamento. */
export const works = pgTable('works', {
  id: id(),
  name: text('name').notNull().unique(),
  /** Código da obra no UAU */
  uauCode: text('uau_code'),
  client: text('client'),
  city: text('city'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
})

/** Perguntas do formulário de qualificação (editáveis no Painel dev; respondidas por Suprimentos). */
export const qualificationQuestions = pgTable('qualification_questions', {
  id: id(),
  text: text('text').notNull(),
  /** Mostra a opção "Não se aplica" além de Sim/Não */
  allowNa: boolean('allow_na').notNull().default(false),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
  createdAt: createdAt(),
})

export const riskRuleConfigs = pgTable('risk_rule_configs', {
  key: text('key').primaryKey(),
  severity: text('severity').notNull(),
  param: numeric('param', { mode: 'number' }),
  updatedAt: updatedAt(),
  updatedBy: uuid('updated_by').references(() => users.id),
})

// ----------------------------------------------------------------------------- fornecedores

export const suppliers = pgTable(
  'suppliers',
  {
    id: id(),
    /** CNPJ ou CPF, só dígitos */
    document: text('document').notNull().unique(),
    personKind: text('person_kind').notNull(),
    legalName: text('legal_name').notNull(),
    tradeName: text('trade_name'),
    email: text('email'),
    status: text('status').notNull().default('em_cadastro'),
    modelId: uuid('model_id').references(() => supplierModels.id),
    /** Ficha preenchida (SupplierProfile; pode estar incompleta enquanto em cadastro) */
    profile: jsonb('profile').$type<Record<string, unknown>>().notNull().default({}),
    /** Última consulta à Receita (resposta normalizada) */
    receita: jsonb('receita').$type<Record<string, unknown>>(),
    receitaCheckedAt: timestamp('receita_checked_at', { withTimezone: true }),
    riskLevel: text('risk_level').notNull().default('nao_avaliado'),
    riskCheckedAt: timestamp('risk_checked_at', { withTimezone: true }),
    uauCodPes: integer('uau_cod_pes'),
    uauSyncedAt: timestamp('uau_synced_at', { withTimezone: true }),
    /** app = cadastrado por aqui · uau = importado da base existente */
    source: text('source').notNull().default('app'),
    /** Categorias de atuação marcadas (chaves de shared/domain/categories.ts) */
    categories: text('categories').array().notNull().default(sql`'{}'::text[]`),
    /** Campos e listas das categorias (processo ANM, declaração DOF, frota, destinos finais) */
    categoryData: jsonb('category_data').$type<Record<string, unknown>>().notNull().default({}),
    /** Escalonamento por nota baixa: normal · notificado · reuniao · bloqueado */
    performanceStatus: text('performance_status').notNull().default('normal'),
    /** Quantas avaliações com nota final abaixo de 5 */
    lowScoreCount: integer('low_score_count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('suppliers_status_idx').on(t.status)],
)

export const requests = pgTable(
  'requests',
  {
    id: id(),
    number: serial('number').notNull().unique(),
    supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
    /** null = pré-cadastro sem modelo; Suprimentos define ao enviar o formulário */
    modelId: uuid('model_id').references(() => supplierModels.id),
    requesterId: uuid('requester_id').notNull().references(() => users.id),
    analystId: uuid('analyst_id').references(() => users.id),
    status: text('status').notNull().default('solicitado'),
    urgency: text('urgency').notNull().default('normal'),
    /** Obra / centro de custo que precisa do fornecedor */
    workName: text('work_name'),
    justification: text('justification'),
    /** E-mail para onde vai o convite */
    contactEmail: text('contact_email').notNull(),
    contactName: text('contact_name'),
    supplierSubmittedAt: timestamp('supplier_submitted_at', { withTimezone: true }),
    /** Resultado da gravação no UAU (rotas chamadas, respostas, simulação) */
    uauResult: jsonb('uau_result').$type<Record<string, unknown>>(),
    uauSimulated: boolean('uau_simulated'),
    /** Quando o PDF do formulário de qualificação foi anexado no UAU */
    qualificationUauAt: timestamp('qualification_uau_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [index('requests_status_idx').on(t.status), index('requests_supplier_idx').on(t.supplierId)],
)

/** Histórico append-only de cada solicitação. */
export const requestEvents = pgTable(
  'request_events',
  {
    id: id(),
    requestId: uuid('request_id').notNull().references(() => requests.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorId: uuid('actor_id').references(() => users.id),
    actorLabel: text('actor_label').notNull(),
    kind: text('kind').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    comment: text('comment'),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
  },
  (t) => [index('request_events_request_idx').on(t.requestId)],
)

/** Link do fornecedor: token (só o hash fica no banco) + código por e-mail. */
export const invites = pgTable(
  'invites',
  {
    id: id(),
    requestId: uuid('request_id').notNull().references(() => requests.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    codeHash: text('code_hash'),
    codeExpiresAt: timestamp('code_expires_at', { withTimezone: true }),
    codeAttempts: integer('code_attempts').notNull().default(0),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    lastAccessAt: timestamp('last_access_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('invites_request_idx').on(t.requestId)],
)

export const documents = pgTable(
  'documents',
  {
    id: id(),
    supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
    requestId: uuid('request_id').references(() => requests.id),
    documentTypeId: uuid('document_type_id').notNull().references(() => documentTypes.id),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256').notNull(),
    uploadedBy: text('uploaded_by').notNull(),
    uploadedByUserId: uuid('uploaded_by_user_id').references(() => users.id),
    issuedAt: date('issued_at'),
    expiresAt: date('expires_at'),
    reviewStatus: text('review_status').notNull().default('pendente'),
    reviewNote: text('review_note'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    /** Substituído por um envio mais novo do mesmo tipo */
    replacedAt: timestamp('replaced_at', { withTimezone: true }),
    uauAttachedAt: timestamp('uau_attached_at', { withTimezone: true }),
    /** "Não se aplica": registro sem arquivo; a justificativa fica em naJustification */
    notApplicable: boolean('not_applicable').notNull().default(false),
    naJustification: text('na_justification'),
    /** Documento de um item de lista das categorias (ex.: "frota:<id>"); null = documento do cadastro */
    itemKey: text('item_key'),
    /** Quando o aviso de vencimento (30 dias) foi enviado */
    expiryNotifiedAt: timestamp('expiry_notified_at', { withTimezone: true }),
    /** Quando o aviso de documento vencido foi enviado */
    expiredNotifiedAt: timestamp('expired_notified_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('documents_supplier_idx').on(t.supplierId), index('documents_expires_idx').on(t.expiresAt)],
)

export const riskChecks = pgTable(
  'risk_checks',
  {
    id: id(),
    supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
    requestId: uuid('request_id').references(() => requests.id),
    ranAt: timestamp('ran_at', { withTimezone: true }).notNull().defaultNow(),
    ranBy: uuid('ran_by').references(() => users.id),
    level: text('level').notNull(),
    blocked: boolean('blocked').notNull(),
    findings: jsonb('findings').$type<unknown[]>().notNull(),
    facts: jsonb('facts').$type<Record<string, unknown>>().notNull(),
    sources: jsonb('sources').$type<Record<string, unknown>>().notNull(),
  },
  (t) => [index('risk_checks_supplier_idx').on(t.supplierId)],
)

/** Respostas do formulário de qualificação, uma por pergunta em cada solicitação. */
export const qualificationAnswers = pgTable(
  'qualification_answers',
  {
    id: id(),
    requestId: uuid('request_id').notNull().references(() => requests.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id').notNull().references(() => qualificationQuestions.id),
    /** Texto da pergunta no momento da resposta (a pergunta pode ser editada depois) */
    questionText: text('question_text').notNull(),
    /** sim | nao | na */
    answer: text('answer').notNull(),
    answeredBy: uuid('answered_by').references(() => users.id),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('qualification_answers_request_question_idx').on(t.requestId, t.questionId)],
)

export const evaluations = pgTable(
  'evaluations',
  {
    id: id(),
    supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
    evaluatorId: uuid('evaluator_id').notNull().references(() => users.id),
    workName: text('work_name').notNull(),
    reference: text('reference'),
    scores: jsonb('scores').$type<Record<string, number>>().notNull(),
    average: numeric('average', { mode: 'number' }),
    comment: text('comment'),
    createdAt: createdAt(),
  },
  (t) => [index('evaluations_supplier_idx').on(t.supplierId)],
)

/** Todo e-mail que o app tenta enviar (com EMAIL_PROVIDER=log, é aqui que ele aparece). */
export const emailOutbox = pgTable('email_outbox', {
  id: id(),
  to: text('to').array().notNull(),
  subject: text('subject').notNull(),
  html: text('html').notNull(),
  text: text('text').notNull(),
  provider: text('provider').notNull(),
  status: text('status').notNull(),
  error: text('error'),
  requestId: uuid('request_id').references(() => requests.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
})
