import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { ChevronsLeft, ChevronsRight, CircleHelp, LayoutGrid, LogOut, Menu, X } from 'lucide-react'
import { GuidedTour, useTour } from './GuidedTour'
import logoWhite from '@/assets/brand/logo-unita-white.png'
import symbolOrange from '@/assets/brand/symbol-un-orange.png'
import { useModule } from '@/app/module'
import { NAV_BY_MODULE } from '@/app/navigation'
import { MODULE_INFO, MODULES } from '@shared/domain/modules'
import { useAuth } from '@/lib/auth'
import { cn } from '@/utils/cn'

/** Barra lateral grafite (256px) com borda laranja de 2px — Identidade v2. No celular vira gaveta. */
export function AppShell() {
  const { user, signOut, can, hasModule } = useAuth()
  const module = useModule()
  const [open, setOpen] = useState(false)
  // Barra lateral recolhida (só ícones) no desktop; lembrada neste navegador
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('sidebar:collapsed') === '1'
    } catch {
      return false
    }
  })
  const toggleCollapsed = () =>
    setCollapsed((v) => {
      try {
        localStorage.setItem('sidebar:collapsed', v ? '0' : '1')
      } catch {
        /* sem armazenamento: vale só nesta visita */
      }
      return !v
    })
  // Menu do módulo atual (se o cargo tiver o módulo) + itens comuns (Painel dev)
  const items = (hasModule(module) ? NAV_BY_MODULE[module] : []).filter((n) => n.anyOf.some(can))
  const modules = MODULES.filter(hasModule)
  // Apresentação: abre sozinha no primeiro acesso (ou quando o perfil muda); "?" abre de novo
  const tour = useTour(user)
  const [touring, setTouring] = useState(false)
  useEffect(() => {
    if (user && tour && !(user.toursSeen ?? []).includes(tour.key)) setTouring(true)
  }, [user, tour])

  const link = (n: (typeof items)[number], mobile = false) => {
    const mini = !mobile && collapsed
    return (
      <NavLink
        key={n.to}
        to={n.to}
        end={n.end}
        data-tour={mobile ? undefined : `nav:${n.to}`}
        onClick={() => setOpen(false)}
        title={mini ? n.label : undefined}
        aria-label={mini ? n.label : undefined}
        className={({ isActive }) =>
          cn(
            'flex items-center gap-3 rounded-control border-l-2 py-2 text-[15px] font-medium transition-colors',
            mini ? 'justify-center px-0' : 'px-3',
            isActive ? 'border-primary bg-white/10 text-white' : 'border-transparent text-ink-300 hover:bg-white/10 hover:text-white',
          )
        }
      >
        <n.icon className="size-5 shrink-0" aria-hidden />
        {!mini && <span className="truncate">{n.label}</span>}
      </NavLink>
    )
  }

  /** Botão do rodapé da barra (ícone + texto; só ícone quando recolhida). */
  const footBtn = (mini: boolean) => cn('flex w-full items-center gap-2 rounded-control py-2 text-left text-sm font-medium text-ink-300 hover:bg-white/10 hover:text-white', mini ? 'justify-center px-0' : 'px-3')

  /** Conteúdo da barra lateral (fixa no desktop, gaveta no celular). */
  const sidebar = (mobile = false) => {
    const mini = !mobile && collapsed
    return (
      <div className="flex h-full flex-col">
        <div className={cn('flex items-center gap-2 pt-5 pb-4', mini ? 'justify-center px-2' : 'justify-between px-5')}>
          <NavLink to="/" aria-label="Início — escolher o módulo" onClick={() => setOpen(false)}>
            {mini ? <img src={symbolOrange} alt="Unità Engenharia" className="h-7" /> : <img src={logoWhite} alt="Unità Engenharia" className="h-8" />}
          </NavLink>
          {mobile && (
            <button type="button" className="rounded-control p-2 text-ink-200 hover:bg-white/10" aria-label="Fechar menu" onClick={() => setOpen(false)}>
              <X className="size-5" />
            </button>
          )}
        </div>
        {!mini && <p className="px-5 pb-3 text-xs font-semibold tracking-wider text-primary uppercase">{MODULE_INFO[module].label}</p>}
        <nav className={cn('min-h-0 flex-1 space-y-0.5 overflow-y-auto', mini ? 'px-2' : 'px-3')} aria-label={mobile ? 'Principal (celular)' : 'Principal'}>
          {items.map((n) => link(n, mobile))}
        </nav>
        <div className={cn('space-y-1 border-t border-white/10 py-3', mini ? 'px-2' : 'px-3')}>
          {modules.length > 1 && (
            <NavLink to="/" data-tour={mobile ? undefined : 'modules'} onClick={() => setOpen(false)} className={footBtn(mini)} title={mini ? 'Trocar de módulo' : undefined}>
              <LayoutGrid className="size-4 shrink-0" aria-hidden /> {!mini && 'Trocar de módulo'}
            </NavLink>
          )}
          {tour && (
            <button type="button" onClick={() => (setOpen(false), setTouring(true))} className={footBtn(mini)} title={mini ? 'Rever a apresentação' : undefined} aria-label="Rever a apresentação">
              <CircleHelp className="size-4 shrink-0" aria-hidden /> {!mini && 'Rever a apresentação'}
            </button>
          )}
          {user && !mini && (
            <div data-tour={mobile ? undefined : 'user'} className="px-3 pt-2 leading-tight">
              <p className="truncate text-sm font-semibold text-white">{user.fullName}</p>
              <p className="truncate text-xs text-ink-400">{user.roleNames.join(' · ')}</p>
            </div>
          )}
          <button type="button" onClick={signOut} className={footBtn(mini)} title={mini ? `Sair (${user?.fullName ?? ''})` : undefined} aria-label="Sair">
            <LogOut className="size-4 shrink-0" aria-hidden /> {!mini && 'Sair'}
          </button>
          {!mobile && (
            <button type="button" onClick={toggleCollapsed} className={footBtn(mini)} aria-expanded={!mini} title={mini ? 'Expandir menu' : undefined}>
              {mini ? <ChevronsRight className="size-4 shrink-0" aria-hidden /> : <ChevronsLeft className="size-4 shrink-0" aria-hidden />}
              {mini ? <span className="sr-only">Expandir menu</span> : 'Recolher menu'}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={cn('min-h-full transition-[padding]', collapsed ? 'lg:pl-16' : 'lg:pl-64')}>
      {/* Desktop: barra lateral fixa grafite com borda laranja à direita; recolhível (só ícones) */}
      <aside className={cn('fixed inset-y-0 left-0 z-30 hidden border-r-2 border-primary bg-secondary transition-[width] lg:block', collapsed ? 'w-16' : 'w-64')}>{sidebar()}</aside>

      {/* Celular/tablet: barra superior curta + gaveta lateral */}
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b-2 border-primary bg-secondary px-4 lg:hidden">
        <NavLink to="/" aria-label="Início — escolher o módulo">
          <img src={logoWhite} alt="Unità Engenharia" className="h-7" />
        </NavLink>
        <button type="button" className="rounded-control p-2 text-ink-200 hover:bg-white/10" aria-label="Abrir menu" aria-expanded={open} onClick={() => setOpen(true)}>
          <Menu className="size-5" />
        </button>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} aria-hidden />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r-2 border-primary bg-secondary shadow-xl">{sidebar(true)}</aside>
        </div>
      )}

      <main className="mx-auto max-w-[1400px] px-4 pt-6 pb-16 lg:px-8">
        <Outlet />
      </main>
      {user && <GuidedTour user={user} open={touring} onClose={() => setTouring(false)} />}
    </div>
  )
}
