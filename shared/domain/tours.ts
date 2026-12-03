/**
 * Trilha de apresentação (tour guiado) mostrada no primeiro acesso, montada pelo perfil da pessoa.
 * O perfil sai das permissões (os cargos são editáveis): obra → analista → aprovador → gestor.
 * A chave leva a versão e o perfil: quem é promovido (ou quando a trilha muda de versão) vê a trilha nova.
 */
import type { Module } from './modules'
import { PERMISSIONS, type Permission } from './roles'

export const TOUR_VERSION = 1

export type TourProfile = 'obra' | 'analista' | 'aprovador' | 'gestor' | 'pf'

export const TOUR_PROFILE_LABELS: Record<TourProfile, string> = {
  obra: 'Obra',
  analista: 'Analista de suprimentos',
  aprovador: 'Aprovação',
  gestor: 'Gestão do app',
  pf: 'Pessoas Físicas',
}

export interface TourStep {
  /** data-tour do elemento destacado (ex.: "nav:/solicitacoes"); sem alvo = cartão no centro */
  target?: string
  /** Tela aberta ao chegar no passo */
  route?: string
  title: string
  body: string
}

export interface Tour {
  key: string
  profile: TourProfile
  steps: TourStep[]
}

const P = PERMISSIONS

export function tourProfile(access: Record<Module, Permission[]>): TourProfile | null {
  const pj = access.pj ?? []
  const any = [...pj, ...(access.pf ?? [])]
  if (any.includes(P.usersManage) || any.includes(P.settingsManage) || any.includes(P.devPanel)) return 'gestor'
  if (pj.includes(P.requestApprove)) return 'aprovador'
  if (pj.includes(P.requestAnalyze)) return 'analista'
  if (pj.length) return 'obra'
  if ((access.pf ?? []).length) return 'pf'
  return null
}

export const tourKey = (profile: TourProfile) => `v${TOUR_VERSION}:${profile}`

/** Monta a trilha pelo que a pessoa pode fazer. null = sem nenhuma permissão (nada a apresentar). */
export function buildTour(access: Record<Module, Permission[]>, firstName: string): Tour | null {
  const profile = tourProfile(access)
  if (!profile) return null
  const pj = access.pj ?? []
  const pf = access.pf ?? []
  const has = (p: Permission) => pj.includes(p)
  const steps: TourStep[] = []

  steps.push({
    title: `Olá, ${firstName}! Boas-vindas ao Cadastro de Fornecedores`,
    body:
      profile === 'obra'
        ? 'Aqui você pede o cadastro de novos fornecedores para a sua obra, acompanha cada pedido e avalia os fornecedores que trabalham com você. Vamos fazer um passeio rápido pelas telas que você usa.'
        : 'Este é o app de cadastro e homologação de fornecedores da Unità: do pedido da obra até a gravação no UAU, com documentos, análise de risco e avaliações. Vamos passar pelas telas do seu perfil.',
  })

  if (has(P.supplierRead)) {
    steps.push({
      target: 'nav:/painel',
      route: '/painel',
      title: 'Painel',
      body: 'Visão geral: solicitações em andamento, fornecedores homologados, documentos vencendo e médias de avaliação do mês.',
    })
  }

  if (has(P.requestReadAll)) {
    steps.push({
      target: 'nav:/solicitacoes',
      route: '/solicitacoes',
      title: 'Solicitações (kanban)',
      body: 'Cada cartão é um pedido de cadastro. As colunas mostram a etapa: Solicitado → Aguardando fornecedor → Em análise ⇄ Pendências → Aguardando aprovação → Gravado no UAU. Abra o cartão para agir.',
    })
  } else if (has(P.requestReadOwn)) {
    steps.push({
      target: 'nav:/solicitacoes',
      route: '/solicitacoes',
      title: 'Suas solicitações',
      body: 'Aqui ficam os pedidos que você abriu, com a etapa de cada um. Você recebe e-mail quando o fornecedor responde, quando o cadastro é aprovado, recusado ou cancelado.',
    })
  }

  if (has(P.requestCreate)) {
    steps.push({
      route: '/solicitacoes/nova',
      title: 'Pedir um novo fornecedor',
      body: 'Informe o CNPJ (os dados da Receita aparecem na hora), a obra, a urgência e o e-mail de contato do fornecedor. O pedido cai para Suprimentos, que envia o convite ao fornecedor.',
    })
  }

  if (has(P.requestAnalyze)) {
    steps.push({
      route: '/solicitacoes',
      title: 'Como funciona a análise',
      body: '1) Envie o convite: o fornecedor recebe um link e um código por e-mail e preenche ficha, categorias de atuação e documentos. 2) Confira cada documento (aprovar/reprovar), a aba Categorias, o formulário de qualificação e a análise de risco. 3) Devolva com pendências ou envie para aprovação.',
    })
  }

  if (has(P.supplierRead)) {
    steps.push({
      target: 'nav:/fornecedores',
      route: '/fornecedores',
      title: 'Fornecedores',
      body: 'A base completa, com situação (homologado, pendente de atualização, bloqueado…), risco e média de avaliação. Na ficha: dados, documentos, categorias, risco, avaliações e histórico.',
    })
    steps.push({
      target: 'nav:/certificacao',
      route: '/certificacao',
      title: 'Certificação e vencimentos',
      body: 'Documentos vencidos, a vencer em 30 dias e pendentes. O app avisa o fornecedor e Suprimentos por e-mail 30 dias antes e quando o documento vence.',
    })
  }

  if (has(P.requestApprove)) {
    steps.push({
      target: 'nav:/validacao',
      route: '/validacao',
      title: 'Validação ERP',
      body: 'Fila do que está pronto para homologar. Confira os dados que vão para o UAU e aprove: o fornecedor é gravado no UAU com conta bancária e anexos. Se precisar, devolva para análise com o motivo (o analista é avisado).',
    })
  }

  if (has(P.evaluationCreate)) {
    steps.push({
      target: 'nav:/avaliar',
      route: '/avaliar',
      title: 'Avaliar fornecedores',
      body: 'Escolha o fornecedor e a obra e dê nota de 1 a 10 em cada critério. A média ponderada define a faixa: Bom (8 ou mais), Regular (5 a 8) ou Ruim (abaixo de 5). Notas abaixo de 5 geram notificação, reunião de tratativa e, na 3ª vez, bloqueio do fornecedor.',
    })
  }

  if (has(P.modelRead)) {
    steps.push({
      target: 'nav:/modelos',
      route: '/modelos',
      title: 'Modelos',
      body: 'Cada modelo define os documentos exigidos do fornecedor (obrigatórios, opcionais, "Não se aplica" e alternativas). As categorias de atuação marcadas pelo fornecedor somam documentos ao modelo.',
    })
  }

  if (profile === 'gestor') {
    steps.push({
      target: 'nav:/dev',
      route: '/dev',
      title: 'Painel dev: gestão',
      body: 'Usuários e cargos (quem entra com a conta da Unità já começa como Obra: ajuste o cargo aqui ou desative para tirar o acesso), tipos de documento, modelos, critérios de avaliação, regras de risco, obras e o registro de todos os e-mails enviados.',
    })
  }

  if (profile === 'pf') {
    const hasPf = (p: Permission) => pf.includes(p)
    if (hasPf(P.requestReadOwn) || hasPf(P.requestReadAll))
      steps.push({ target: 'nav:/pf/solicitacoes', route: '/pf/solicitacoes', title: 'Solicitações', body: 'Pedidos de cadastro de pessoas físicas e a etapa de cada um.' })
    if (hasPf(P.supplierRead)) steps.push({ target: 'nav:/pf/pessoas', route: '/pf/pessoas', title: 'Pessoas', body: 'Pessoas já cadastradas, com ficha e documentos.' })
    if (hasPf(P.requestApprove)) steps.push({ target: 'nav:/pf/validacao', route: '/pf/validacao', title: 'Validação ERP', body: 'Confira e grave no UAU os cadastros prontos.' })
  }

  if (pf.length && pj.length) {
    steps.push({
      target: 'modules',
      title: 'Módulo Pessoas Físicas',
      body: 'Você também tem acesso ao módulo de Pessoas Físicas, com solicitações, cadastro e validação próprios. Troque de módulo por aqui.',
    })
  }

  steps.push({
    target: 'user',
    title: 'Tudo pronto!',
    body: `Seu perfil: ${TOUR_PROFILE_LABELS[profile]}. Precisa de outro acesso? Fale com o gestor do app. Para rever esta apresentação, use o botão "?" aqui em cima.`,
  })

  return { key: tourKey(profile), profile, steps }
}
