import { Fragment, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { ctaButton } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { PasswordInput } from '../components/ui/PasswordInput'
import { ThemeToggle } from '../components/ui/ThemeToggle'
import { WikindieLogo } from '../components/ui/WikindieLogo'
import { zoneTitle } from '../components/ui/ZoneHeader'
import { api } from '../lib/api'
import { useAuthStore, useRuntimeConfigStore } from '../lib/store'

const links = [
  { label: 'GitHub', href: 'https://github.com/dexgamedev/wikindie' },
  { label: 'X', href: 'https://x.com/dexgamedev' },
  { label: 'TikTok', href: 'https://www.tiktok.com/@dexgamedev' },
]

export function LoginPage() {
  const token = useAuthStore((state) => state.token)
  const setSession = useAuthStore((state) => state.setSession)
  const publicReadonly = useRuntimeConfigStore((state) => state.config?.publicReadonly)
  const [username, setUsername] = useState(import.meta.env.DEV ? 'dev' : '')
  const [password, setPassword] = useState(import.meta.env.DEV ? 'dev' : '')
  const [error, setError] = useState('')

  if (token) return <Navigate to="/" replace />

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      const session = await api.login(username, password)
      setSession(session.token, session.user.username, session.user.role)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    }
  }

  return (
    <main className="board-grid-bg flex min-h-dvh flex-col items-center px-4 text-text">
      <div className="absolute right-3 top-3 rounded-full border-[1.5px] border-chrome-edge bg-chrome backdrop-blur-md sm:right-4 sm:top-4">
        <ThemeToggle />
      </div>

      <div className="flex w-full flex-1 flex-col items-center justify-center pb-6 pt-16">
        <WikindieLogo className="size-16 sm:size-[72px]" />
        <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-text-heading sm:text-4xl">Wikindie</h1>
        <p className="mt-2 text-center text-sm text-text-muted">Production at the speed of thought.</p>

        <form
          onSubmit={submit}
          className="mt-8 w-full max-w-[360px] rounded-3xl border-[2.5px] border-hero-edge bg-card p-6 shadow-hard-lg"
        >
          <div className="mb-4 border-b border-border/80 pb-2.5">
            <h2 className={zoneTitle}>
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent-warm" />
              Sign in
            </h2>
            {publicReadonly && <p className="mt-1.5 text-xs text-text-muted">Anyone can read. Sign in to edit.</p>}
          </div>
          <div className="space-y-3">
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username"
              aria-label="Username"
              autoComplete="username"
              className="w-full"
            />
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              aria-label="Password"
              autoComplete="current-password"
              className="w-full"
            />
            {error && <p className="text-xs font-medium text-danger" role="alert">{error}</p>}
            <button className={`mt-1 w-full rounded-full py-2.5 text-sm ${ctaButton}`} type="submit">
              Sign in
            </button>
          </div>
        </form>
      </div>

      <footer className="flex flex-wrap items-center justify-center gap-x-2 pb-4 font-mono text-[11px] text-text-muted">
        <span>Created by Andy Lázaro</span>
        {links.map((link) => (
          <Fragment key={link.label}>
            <span aria-hidden>·</span>
            <a className="py-1 transition hover:text-accent" href={link.href} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          </Fragment>
        ))}
      </footer>
    </main>
  )
}
