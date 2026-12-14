import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App } from './App'
import { ModuleProvider } from './app/module'
import { AuthProvider } from './lib/auth'
import './styles/index.css'

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 } },
})

// Links de arquivo (/api/...) abertos em nova aba perdem a sessão: no portal o
// app roda em iframe e o cookie é Partitioned. Baixa aqui (com o cookie) e
// abre o arquivo na nova aba via blob URL.
document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest?.('a[target="_blank"]') as HTMLAnchorElement | null
  if (!a || e.defaultPrevented || e.button !== 0) return
  const url = new URL(a.href, location.href)
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return
  e.preventDefault()
  const win = window.open('', '_blank')
  fetch(url, { credentials: 'include' })
    .then(async (res) => {
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? 'Não foi possível abrir o arquivo.')
      const blobUrl = URL.createObjectURL(await res.blob())
      if (win) win.location.href = blobUrl
      else location.assign(blobUrl)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
    })
    .catch((err: Error) => {
      win?.close()
      alert(err.message)
    })
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ModuleProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ModuleProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
