/**
 * Trilha de apresentação no primeiro acesso: destaca cada item do menu do perfil e explica para que serve.
 * Abre sozinha quando a pessoa ainda não viu a trilha do perfil atual; o botão "?" do topo abre de novo.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react'
import type { UserDTO } from '@shared/contracts'
import { buildTour } from '@shared/domain/tours'
import { Button } from '@/components/ui'
import { api } from '@/lib/api'

const PAD = 6
const CARD_W = 380

interface Rect {
  top: number
  left: number
  width: number
  height: number
}

function findTarget(target: string | undefined): Rect | null {
  if (!target) return null
  for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(target)}"]`)) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return { top: r.top, left: r.left, width: r.width, height: r.height }
  }
  return null
}

export function useTour(user: UserDTO | null) {
  return useMemo(() => (user ? buildTour(user.access, user.fullName.split(' ')[0] ?? user.fullName) : null), [user])
}

export function GuidedTour({ user, open, onClose }: { user: UserDTO; open: boolean; onClose: () => void }) {
  const tour = useTour(user)
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<Rect | null>(null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const qc = useQueryClient()
  const card = useRef<HTMLDivElement>(null)
  const step = tour?.steps[i]

  useEffect(() => {
    if (open) setI(0)
  }, [open])

  // Abre a tela do passo
  useEffect(() => {
    if (open && step?.route && pathname !== step.route) navigate(step.route)
  }, [open, step, pathname, navigate])

  // Posição do destaque (refaz ao rolar, redimensionar e depois da troca de tela)
  useLayoutEffect(() => {
    if (!open || !step) return
    const update = () => setRect(findTarget(step.target))
    update()
    const t = window.setTimeout(update, 250)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, step, pathname])

  useEffect(() => {
    if (open) card.current?.focus()
  }, [open, i])

  const finish = useCallback(async () => {
    onClose()
    if (!tour) return
    qc.setQueryData<UserDTO | null>(['me'], (u) => (u ? { ...u, toursSeen: [...new Set([...(u.toursSeen ?? []), tour.key])] } : u))
    await api(`/me/tours/${encodeURIComponent(tour.key)}`, { method: 'POST' }).catch(() => {})
  }, [onClose, qc, tour])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void finish()
      if (e.key === 'ArrowRight' && tour && i < tour.steps.length - 1) setI((x) => x + 1)
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, finish, tour, i])

  if (!open || !tour || !step) return null
  const last = i === tour.steps.length - 1
  const vw = window.innerWidth
  const width = Math.min(CARD_W, vw - 32)
  // Cartão abaixo do destaque (ou no centro quando o passo não tem alvo visível)
  const cardStyle = rect
    ? { top: Math.min(rect.top + rect.height + PAD + 12, window.innerHeight - 280), left: Math.max(16, Math.min(rect.left + rect.width / 2 - width / 2, vw - width - 16)), width }
    : { top: '50%', left: '50%', width, transform: 'translate(-50%, -50%)' }

  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {rect ? (
        <div
          className="pointer-events-none fixed rounded-control ring-2 ring-primary transition-all duration-200"
          style={{ top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2, boxShadow: '0 0 0 9999px rgb(0 0 0 / 0.55)' }}
        />
      ) : (
        <div className="fixed inset-0 bg-black/55" />
      )}
      <div ref={card} tabIndex={-1} className="fixed rounded-card border border-border bg-surface p-5 shadow-lg outline-none" style={cardStyle}>
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-semibold tracking-wider text-primary uppercase">
            Apresentação · {i + 1} de {tour.steps.length}
          </p>
          <button type="button" onClick={() => void finish()} className="-mt-1 -mr-1 rounded-control p-1 text-ink-400 hover:bg-ink-100 hover:text-text" aria-label="Fechar apresentação">
            <X className="size-4" />
          </button>
        </div>
        <h2 id="tour-title" className="mt-2 text-base font-semibold text-text">
          {step.title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-700">{step.body}</p>
        <div className="mt-4 flex gap-1" aria-hidden>
          {tour.steps.map((_, k) => (
            <span key={k} className={k <= i ? 'h-1 flex-1 rounded-full bg-primary' : 'h-1 flex-1 rounded-full bg-ink-200'} />
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" onClick={() => void finish()} className="text-sm text-text-muted hover:text-text">
            {last ? '' : 'Pular apresentação'}
          </button>
          <div className="flex gap-2">
            {i > 0 && (
              <Button size="sm" variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => setI(i - 1)}>
                Voltar
              </Button>
            )}
            {last ? (
              <Button size="sm" variant="primary" icon={<Check className="size-4" />} onClick={() => void finish()}>
                Começar a usar
              </Button>
            ) : (
              <Button size="sm" variant="primary" icon={<ArrowRight className="size-4" />} onClick={() => setI(i + 1)}>
                Próximo
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
