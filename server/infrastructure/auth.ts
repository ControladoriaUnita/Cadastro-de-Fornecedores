/**
 * Login da equipe.
 *   AUTH_MODE=dev   → seletor de usuário (só fora de produção), para testar cada papel
 *   AUTH_MODE=entra → Microsoft Entra ID (OpenID Connect, fluxo authorization code)
 * Em ambos o resultado é o mesmo cookie de sessão assinado (STAFF_COOKIE, 12 h).
 * Conta Microsoft da Unità (tenant da empresa) entra direto: quem ainda não é usuário é criado com o cargo
 * padrão (Obra); o gerente ajusta os cargos no Painel dev. Usuário desativado continua bloqueado.
 */
import { eq } from 'drizzle-orm'
import { accessByModule, GLOBAL_DEV_ROLE_KEY, memberModules, type Module } from '../../shared/domain/modules'
import type { RoleKey } from '../../shared/domain/roles'
import { AppError, scopeActor, type Actor } from '../application/context'
import type { Db } from './db/client'
import { schema } from './db/client'
import { envOption, envValue, isProduction } from './env'
import { randomToken, signSession, verifySession } from './security'

export const STAFF_SESSION_HOURS = 12

export const authMode = (): 'dev' | 'entra' => (envOption('AUTH_MODE') === 'entra' ? 'entra' : 'dev')

export function entraConfigured() {
  return !!(envValue('ENTRA_TENANT_ID') && envValue('ENTRA_CLIENT_ID') && envValue('ENTRA_CLIENT_SECRET'))
}

export function devLoginAllowed() {
  return authMode() === 'dev' && !isProduction()
}

/** Cargos cadastrados (chave → nome e permissões). */
export async function loadRoleCatalog(db: Db) {
  return db.select({ key: schema.roles.key, name: schema.roles.name, permissions: schema.roles.permissions, module: schema.roles.module }).from(schema.roles)
}

/** Usuário com as permissões de cada módulo; já recortado para `module` (padrão: Fornecedores/PJ). */
export async function loadActor(db: Db, userId: string, module: Module = 'pj'): Promise<Actor | null> {
  const [[u], catalog] = await Promise.all([db.select().from(schema.users).where(eq(schema.users.id, userId)), loadRoleCatalog(db)])
  if (!u || !u.active) return null
  const roles = u.roles as RoleKey[]
  const names = new Map(catalog.map((r) => [r.key, r.name]))
  const access = accessByModule(roles, catalog)
  const memberOf = memberModules(roles, catalog)
  return scopeActor(
    {
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      roles,
      roleNames: roles.map((r) => names.get(r) ?? r),
      permissions: [],
      modules: [],
      access,
      memberOf,
      globalDev: roles.includes(GLOBAL_DEV_ROLE_KEY),
    },
    module,
  )
}

export function issueStaffSession(userId: string) {
  const maxAge = STAFF_SESSION_HOURS * 3600
  return { value: signSession({ kind: 'user', sub: userId, exp: Math.floor(Date.now() / 1000) + maxAge }), maxAge }
}

// ----------------------------------------------------------------------------- Microsoft Entra ID

const redirectUri = () => `${(envValue('APP_URL') ?? 'http://localhost:5175').replace(/\/+$/, '')}/api/auth/microsoft/callback`

/** Monta a URL de login da Microsoft. O `state` assinado protege contra CSRF no retorno. */
export function entraAuthorizeUrl(): { url: string; state: string } {
  if (!entraConfigured()) throw new AppError('ENTRA_NOT_CONFIGURED', 'Login Microsoft ainda não configurado (ENTRA_*).', 503)
  const nonce = randomToken(16)
  const state = signSession({ kind: 'user', sub: `state:${nonce}`, exp: Math.floor(Date.now() / 1000) + 600 })
  const q = new URLSearchParams({
    client_id: envValue('ENTRA_CLIENT_ID')!,
    response_type: 'code',
    redirect_uri: redirectUri(),
    response_mode: 'query',
    scope: 'openid profile email',
    state,
    nonce,
    // Sempre mostra a escolha de conta (computador compartilhado ou mais de uma conta Microsoft)
    prompt: 'select_account',
  })
  return { url: `https://login.microsoftonline.com/${encodeURIComponent(envValue('ENTRA_TENANT_ID')!)}/oauth2/v2.0/authorize?${q}`, state }
}

/** Troca o código por tokens e identifica o usuário cadastrado. */
export async function entraCallback(db: Db, code: string, state: string, cookieState: string | null): Promise<string> {
  const st = verifySession(state, 'user')
  if (!st || !st.sub.startsWith('state:') || state !== cookieState) throw new AppError('ENTRA_STATE', 'Login expirado. Tente entrar de novo.', 400)
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(envValue('ENTRA_TENANT_ID')!)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: envValue('ENTRA_CLIENT_ID')!,
      client_secret: envValue('ENTRA_CLIENT_SECRET')!,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(),
      scope: 'openid profile email',
    }),
    signal: AbortSignal.timeout(20_000),
  })
  const data = (await res.json().catch(() => ({}))) as { id_token?: string; error_description?: string }
  if (!res.ok || !data.id_token) throw new AppError('ENTRA_TOKEN', `A Microsoft recusou o login. ${data.error_description?.split('\r\n')[0] ?? ''}`.trim(), 401)
  // id_token recebido direto do endpoint de token (TLS + client secret): leitura das claims sem nova verificação de assinatura
  const claims = JSON.parse(Buffer.from(data.id_token.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
    oid?: string
    tid?: string
    email?: string
    preferred_username?: string
    name?: string
    nonce?: string
  }
  if (claims.tid && claims.tid !== envValue('ENTRA_TENANT_ID')) throw new AppError('ENTRA_TENANT', 'Conta de outra organização.', 403)
  if (claims.nonce !== st.sub.slice('state:'.length)) throw new AppError('ENTRA_NONCE', 'Login inválido. Tente de novo.', 400)
  if (!claims.tid) throw new AppError('ENTRA_TENANT', 'Conta de outra organização.', 403)
  return findOrCreateEntraUser(db, claims)
}

/** Cargo dado a quem entra pela primeira vez com a conta da Unità. */
export const DEFAULT_ROLE_KEY = 'obra'

/**
 * Identifica o usuário pelo Object ID da Microsoft ou pelo e-mail. Quem não existe é criado com o cargo padrão;
 * usuário ativo sem nenhum cargo recebe o cargo padrão. Usuário desativado continua sem acesso.
 */
export async function findOrCreateEntraUser(db: Db, claims: { oid?: string; email?: string; preferred_username?: string; name?: string }, now = new Date()): Promise<string> {
  const email = (claims.email ?? claims.preferred_username ?? '').trim().toLowerCase()
  const [byOid] = claims.oid ? await db.select().from(schema.users).where(eq(schema.users.entraOid, claims.oid)) : []
  const [byEmail] = byOid ? [byOid] : email ? await db.select().from(schema.users).where(eq(schema.users.email, email)) : []
  const user = byOid ?? byEmail
  const [defaultRole] = await db.select({ key: schema.roles.key }).from(schema.roles).where(eq(schema.roles.key, DEFAULT_ROLE_KEY))
  const defaultRoles = defaultRole ? [DEFAULT_ROLE_KEY] : []
  if (!user) {
    if (!email || !email.includes('@')) throw new AppError('NO_EMAIL', 'Sua conta Microsoft não tem e-mail. Peça a liberação a quem administra o app.', 403)
    const fullName = (claims.name ?? '').trim().slice(0, 120) || email.split('@')[0]!
    const [created] = await db
      .insert(schema.users)
      .values({ email, fullName, roles: defaultRoles, active: true, entraOid: claims.oid ?? null, lastLoginAt: now })
      .onConflictDoNothing({ target: schema.users.email })
      .returning({ id: schema.users.id })
    if (created) return created.id
    return findOrCreateEntraUser(db, claims, now) // criado em paralelo por outro login
  }
  if (!user.active) throw new AppError('NO_ACCESS', 'Seu acesso foi desativado. Fale com quem administra o app.', 403)
  await db
    .update(schema.users)
    .set({ entraOid: claims.oid ?? user.entraOid, lastLoginAt: now, ...(user.roles.length ? {} : { roles: defaultRoles }) })
    .where(eq(schema.users.id, user.id))
  return user.id
}
