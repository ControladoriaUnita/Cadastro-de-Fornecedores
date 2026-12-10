import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { CircleHelp, LayoutGrid, LogOut, Menu, X } from 'lucide-react'
import { GuidedTour, useTour } from './GuidedTour'
import logoWhite from '@/assets/brand/logo-unita-white.png'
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
  // Menu do módulo atual (se o cargo tiver o módulo) + itens comuns (Painel dev)
  const items = (hasModule(module) ? NAV_BY_MODULE[module] : []).filter((n) => n.anyOf.some(can))
  const modules = MODULES.filter(hasModule)
  // Apresentação: abre sozinha no primeiro acesso (ou quando o perfil muda); "?" abre de novo
  const tour = useTour(user)
  const [touring, setTouring] = useState(false)
  useEffect(() => {
    if (user && tour && !(user.toursSeen ?? []).includes(tour.key)) setTouring(true)
  }, [user, tour])

  const link = (n: (typeof items)[number], mobile = false) => (
    <NavLink
      key={n.to}
      to={n.to}
      end={n.end}
      data-tour={mobile ? undefined : `nav:${n.to}`}
      onClick={() => setOpen(false)}
      className={({ isActive }) =>
        cn(
          'block truncate rounded-control border-l-2 px-3 py-2 text-[15px] font-medium transition-colors',
          isActive ? 'border-primary bg-white/10 text-white' : 'border-transparent text-ink-300 hover:bg-white/10 hover:text-white',
        )
      }
    >
      {n.label}
    </NavLink>
  )

  /** Conteúdo da barra lateral (fixa no desktop, gaveta no celular). */
  const sidebar = (mobile = false) => (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-5 pt-5 pb-4">
        <NavLink to="/" aria-label="Início — escolher o módulo" onClick={() => setOpen(false)}>
          <img src={logoWhite} alt="Unità Engenharia" className="h-8" />
        </NavLink>
        {mobile && (
          <button type="button" className="rounded-control p-2 text-ink-200 hover:bg-white/10" aria-label="Fechar menu" onClick={() => setOpen(false)}>
            <X className="size-5" />
          </button>
        )}
      </div>
      <p className="px-5 pb-3 text-xs font-semibold tracking-wider text-primary uppercase">{MODULE_INFO[module].label}</p>
      <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3" aria-label={mobile ? 'Principal (celular)' : 'Principal'}>
        {items.map((n) => link(n, mobile))}
      </nav>
      <div className="space-y-1 border-t border-white/10 px-3 py-3">
        {modules.length > 1 && (
          <NavLink to="/" data-tour={mobile ? undefined : 'modules'} onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-control px-3 py-2 text-sm font-medium text-ink-300 hover:bg-white/10 hover:text-white">
            <LayoutGrid className="size-4" aria-hidden /> Trocar de módulo
          </NavLink>
        )}
        {tour && (
          <button type="button" onClick={() => (setOpen(false), setTouring(true))} className="flex w-full items-center gap-2 rounded-control px-3 py-2 text-left text-sm font-medium text-ink-300 hover:bg-white/10 hover:text-white">
            <CircleHelp className="size-4" aria-hidden /> Rever a apresentação
          </button>
        )}
        {user && (
          <div data-tour={mobile ? undefined : 'user'} className="px-3 pt-2 leading-tight">
            <p className="truncate text-sm font-semibold text-white">{user.fullName}</p>
            <p className="truncate text-xs text-ink-400">{user.roleNames.join(' · ')}</p>
          </div>
        )}
        <button type="button" onClick={signOut} className="flex w-full items-center gap-2 rounded-control px-3 py-2 text-left text-sm font-medium text-ink-300 hover:bg-white/10 hover:text-white">
          <LogOut className="size-4" aria-hidden /> Sair
        </button>
      </div>
    </div>
  )

  return (
    <div className="min-h-full lg:pl-64">
      {/* Desktop: barra lateral fixa grafite com borda laranja à direita */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r-2 border-primary bg-secondary lg:block">{sidebar()}</aside>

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
