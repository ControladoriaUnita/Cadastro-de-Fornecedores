/**
 * Categorias de atuação do fornecedor (PJ): árvore com multi-seleção. Cada categoria marcada soma
 * documentos, campos e listas (frota, destinos finais) ao cadastro, além dos documentos do modelo.
 *
 * Os documentos são referenciados pelo nome do tipo (módulo PJ); a migração 0010 cria os que faltam.
 */
import { z } from 'zod'
import { isValidCnpj, onlyDigits } from './document-number'

export interface CategoryDoc {
  /** Nome do tipo de documento (document_types.name, módulo pj) */
  type: string
  required: boolean
  /** Aceita "Não se aplica" com justificativa (itens condicionais ao escopo) */
  allowNa?: boolean
  /** Aceita vários arquivos (cada envio soma, não substitui) */
  multiple?: boolean
  /** Alternativa ao documento principal (nome do tipo) para quem não o possui */
  alternativeOf?: string
  instructions?: string
}

export interface CategoryField {
  key: string
  label: string
  kind: 'text' | 'accept'
  required: boolean
  hint?: string
}

export interface RepeaterField {
  key: string
  label: string
  kind: 'text' | 'cnpj' | 'select'
  options?: Record<string, string>
}

export interface CategoryRepeater {
  key: 'frota' | 'destinos'
  label: string
  addLabel: string
  fields: RepeaterField[]
  /** Documentos exigidos por item (todos obrigatórios) */
  docs: string[]
}

export interface Category {
  key: string
  label: string
  parent?: string
  description?: string
  docs?: CategoryDoc[]
  fields?: CategoryField[]
  repeaters?: CategoryRepeater[]
  /** Aviso de tela */
  notice?: string
}

export const DESTINATION_KINDS = { aterro: 'Aterro', usina: 'Usina de reciclagem', att: 'ATT (Área de Transbordo e Triagem)', perigoso: 'Resíduo perigoso Classe D' } as const

const LO = 'Licença de Operação (LO)'
const CTF = 'Certificado de Regularidade CTF/IBAMA'
const ALVARA = 'Alvará de funcionamento'

export const CATEGORIES: Category[] = [
  {
    key: 'obra',
    label: 'Serviços de Obra Controlados',
    docs: [
      { type: 'Atestado de Capacidade Técnica / Acervo', required: true },
      { type: 'Registro no CREA/CAU', required: true, allowNa: true, instructions: 'Marque "Não se aplica" se o registro não se aplicar ao escopo.' },
    ],
    notice: 'A documentação de SST (PGR, PCMSO, ASOs e NRs) é obrigatória antes da mobilização e deve ser enviada na plataforma pertinente (GD4 ou DIGIDOX).',
  },
  {
    key: 'laboratorio',
    label: 'Serviços Laboratoriais',
    docs: [
      { type: 'Acreditação Cgcre/Inmetro', required: true, instructions: 'Com o escopo correspondente aos ensaios pretendidos. A Unità verifica a situação e a abrangência da acreditação.' },
      { type: 'Relatório de auditoria', required: true, alternativeOf: 'Acreditação Cgcre/Inmetro', instructions: 'Sem acreditação: relatório de auditoria conforme os critérios do Anexo 7 do SiAC vigente. A homologação só ocorre com conclusão satisfatória da auditoria.' },
      { type: 'Competência dos responsáveis técnicos', required: true, multiple: true, instructions: 'Certificados de formação, registros em carteira de trabalho, currículos ou outros documentos tecnicamente pertinentes.' },
      { type: 'Relação dos equipamentos', required: true },
      { type: 'Certificados de calibração dos equipamentos', required: true, multiple: true, instructions: 'Vigentes e rastreados à RBC/Inmetro. Informe a validade do certificado mais próximo de vencer.' },
    ],
  },
  {
    key: 'projetos',
    label: 'Serviços de Projetos e Engenharia Especializada',
    docs: [
      { type: 'Registro no CREA/CAU', required: true, instructions: 'Da empresa e dos profissionais.' },
      { type: 'Capacidade técnica / Portfólio', required: true },
      { type: 'ART ou RRT', required: false, instructions: 'Opcional no cadastro; obrigatório por contrato, quando legalmente exigível.' },
    ],
    fields: [{ key: 'techRequirements', label: 'Declaro atender aos requisitos técnicos e metodológicos estabelecidos para a contratação', kind: 'accept', required: true }],
  },
  {
    key: 'materiais',
    label: 'Fornecedores de Materiais',
    description: 'Escolha também os tipos de material.',
    docs: [
      { type: 'Certificado PSQ', required: true, instructions: 'Para quem participa do PSQ (Programa Setorial da Qualidade).' },
      { type: 'Relatório de ensaio do produto', required: true, alternativeOf: 'Certificado PSQ', instructions: 'Não participa do PSQ: comprovante de ensaio técnico recente, emitido por laboratório acreditado, atestando conformidade e desempenho conforme as normas ABNT.' },
      { type: 'Certificações complementares', required: false, multiple: true, instructions: 'SiMaC, ABCP, CCB, ISO 9001, Inmetro.' },
    ],
  },
  {
    key: 'areia_brita',
    parent: 'materiais',
    label: 'Areia e Brita',
    docs: [
      { type: LO, required: true, instructions: 'Da jazida.' },
      { type: CTF, required: true, instructions: 'Da mineradora.' },
    ],
    fields: [{ key: 'anmProcess', label: 'Número do processo ANM da mina de origem', kind: 'text', required: true }],
  },
  {
    key: 'madeira',
    parent: 'materiais',
    label: 'Madeira',
    docs: [{ type: CTF, required: true }],
    fields: [{ key: 'dofDeclaration', label: 'Declaro possuir DOF vinculado à NF para madeiras nativas', kind: 'accept', required: true }],
  },
  { key: 'usina_concreto', parent: 'materiais', label: 'Usina de Concreto', docs: [{ type: LO, required: true }, { type: CTF, required: true }, { type: ALVARA, required: true }] },
  { key: 'aco', parent: 'materiais', label: 'Indústria de Aço / Metalúrgica (corte e dobra / estruturas)', docs: [{ type: LO, required: true }, { type: CTF, required: true }, { type: ALVARA, required: true }] },
  { key: 'outros_materiais', parent: 'materiais', label: 'Outros materiais (geral)', description: 'Não exige documentos ambientais adicionais.' },
  { key: 'locacao', label: 'Locação de Equipamentos e Caçambas', description: 'Escolha também o tipo de locação.' },
  {
    key: 'equip_criticos',
    parent: 'locacao',
    label: 'Equipamentos críticos (grua, cremalheira, balancim, plataforma)',
    docs: [
      { type: 'Registro da empresa e RT no CREA', required: true },
      { type: 'Plano de manutenção e laudos técnicos (NR-18/NR-12)', required: true, multiple: true, instructions: 'PMOC/preventiva e laudos NR-18/NR-12.' },
      { type: 'ART de montagem/manutenção/operação', required: true, allowNa: true, instructions: 'Conforme o escopo.' },
      { type: 'Certificados de capacitação dos operadores', required: true, allowNa: true, multiple: true, instructions: 'Se houver operador.' },
    ],
  },
  {
    key: 'cacambas',
    parent: 'locacao',
    label: 'Locação de caçambas / transporte de resíduos (RCC)',
    docs: [
      { type: 'Licença de Operação do transportador (CETESB)', required: true },
      { type: 'Declaração de atividade isenta/dispensada', required: true, alternativeOf: 'Licença de Operação do transportador (CETESB)', instructions: 'Para quem é dispensado do licenciamento.' },
    ],
    repeaters: [
      {
        key: 'frota',
        label: 'Frota cadastrada',
        addLabel: 'Adicionar caminhão',
        fields: [{ key: 'plate', label: 'Placa do veículo', kind: 'text' }],
        docs: ['Licença municipal do veículo (SPRegula / AMLURB)'],
      },
      {
        key: 'destinos',
        label: 'Destinos finais',
        addLabel: 'Adicionar destino final',
        fields: [
          { key: 'kind', label: 'Tipo de destino', kind: 'select', options: DESTINATION_KINDS },
          { key: 'name', label: 'Razão social do destino', kind: 'text' },
          { key: 'cnpj', label: 'CNPJ do destino', kind: 'cnpj' },
        ],
        docs: ['LO do destino final', 'CTF/IBAMA do destino final'],
      },
    ],
    notice: 'Caso utilize Área de Transbordo e Triagem (ATT), cadastre também todos os destinos finais subsequentes e suas respectivas LOs.',
  },
]

export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key)
export const categoryByKey = (k: string) => CATEGORIES.find((c) => c.key === k)
export const childrenOf = (k: string) => CATEGORIES.filter((c) => c.parent === k)
export const rootCategories = () => CATEGORIES.filter((c) => !c.parent)

/** Normaliza a seleção: só chaves conhecidas, inclui o pai de cada subcategoria, na ordem do catálogo. */
export function normalizeCategories(keys: string[]): string[] {
  const set = new Set(keys.filter((k) => categoryByKey(k)))
  for (const k of [...set]) {
    const p = categoryByKey(k)!.parent
    if (p) set.add(p)
  }
  return CATEGORY_KEYS.filter((k) => set.has(k))
}

/** Documentos das categorias marcadas, sem repetir tipo (o primeiro vence; obrigatoriedade soma). */
export function categoryDocs(keys: string[]): (CategoryDoc & { category: string })[] {
  const out = new Map<string, CategoryDoc & { category: string }>()
  for (const k of normalizeCategories(keys)) {
    const c = categoryByKey(k)!
    for (const d of c.docs ?? []) {
      const prev = out.get(d.type)
      if (!prev) out.set(d.type, { ...d, category: c.label })
      else out.set(d.type, { ...prev, required: prev.required || d.required, allowNa: !!prev.allowNa && !!d.allowNa, multiple: prev.multiple || d.multiple })
    }
  }
  return [...out.values()]
}

/** Todos os tipos de documento usados em listas (frota, destinos). */
export const REPEATER_DOC_TYPES = [...new Set(CATEGORIES.flatMap((c) => (c.repeaters ?? []).flatMap((r) => r.docs)))]

export const repeatersOf = (keys: string[]) => normalizeCategories(keys).flatMap((k) => categoryByKey(k)!.repeaters ?? [])

/** Item de lista: id gerado no navegador + valores dos campos. */
export const repeaterItemSchema = z.object({ id: z.string().regex(/^[\w-]{6,40}$/) }).catchall(z.string().max(160))
export type RepeaterItem = z.infer<typeof repeaterItemSchema>

export const categoryDataSchema = z
  .object({
    anmProcess: z.string().trim().max(60).optional(),
    dofDeclaration: z.boolean().optional(),
    techRequirements: z.boolean().optional(),
    frota: z.array(repeaterItemSchema).max(200).optional(),
    destinos: z.array(repeaterItemSchema).max(100).optional(),
  })
  .passthrough()
export type CategoryData = z.infer<typeof categoryDataSchema>

export const categoriesInputSchema = z.object({
  categories: z.array(z.string().max(40)).max(CATEGORIES.length),
  categoryData: categoryDataSchema.default({}),
})

const lcFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** Chave do documento de um item de lista: "frota:<id>". */
export const itemKey = (repeater: string, id: string) => `${repeater}:${id}`

export interface CategoryDocLike {
  documentTypeName: string
  itemKey: string | null
  reviewStatus: 'pendente' | 'aprovado' | 'reprovado'
  expiry: 'sem_validade' | 'valido' | 'vencendo' | 'vencido'
  replaced?: boolean
  notApplicable?: boolean
}

/**
 * O que falta nas categorias (seleção, campos e listas). Documentos simples ficam na checagem do modelo;
 * aqui entram os documentos de cada item de lista.
 */
export function categoryIssues(keys: string[], data: CategoryData, docs: CategoryDocLike[]): string[] {
  const issues: string[] = []
  const sel = normalizeCategories(keys)
  if (!sel.length) return ['Escolha ao menos uma categoria de atuação.']
  for (const k of sel) {
    const c = categoryByKey(k)!
    const kids = childrenOf(k)
    if (kids.length && !kids.some((x) => sel.includes(x.key))) issues.push(`Escolha ao menos um tipo em “${c.label}”.`)
    for (const f of c.fields ?? []) {
      const v = (data as Record<string, unknown>)[f.key]
      if (f.required && (f.kind === 'accept' ? v !== true : !String(v ?? '').trim())) issues.push(`${c.label}: ${f.kind === 'accept' ? 'confirme a declaração' : `informe ${lcFirst(f.label)}`}.`)
    }
    for (const r of c.repeaters ?? []) {
      const items = ((data as Record<string, unknown>)[r.key] as RepeaterItem[] | undefined) ?? []
      if (!items.length) issues.push(`${r.label}: cadastre ao menos um item.`)
      items.forEach((it, i) => {
        const label = `${r.label} nº ${i + 1}`
        for (const f of r.fields) {
          const v = String(it[f.key] ?? '').trim()
          if (!v) issues.push(`${label}: informe ${lcFirst(f.label)}.`)
          else if (f.kind === 'cnpj' && !isValidCnpj(onlyDigits(v))) issues.push(`${label}: CNPJ inválido.`)
        }
        for (const t of r.docs) {
          const d = [...docs].reverse().find((x) => !x.replaced && x.itemKey === itemKey(r.key, it.id) && x.documentTypeName === t)
          if (!d) issues.push(`${label}: envie ${t}.`)
          else if (d.reviewStatus === 'reprovado') issues.push(`${label}: ${t} reprovado, envie de novo.`)
          else if (d.expiry === 'vencido') issues.push(`${label}: ${t} vencido.`)
        }
      })
    }
  }
  return issues
}
