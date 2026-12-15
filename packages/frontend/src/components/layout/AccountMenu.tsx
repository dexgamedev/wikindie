import { KeyRound, LayoutDashboard, LogIn, LogOut, Moon, Plug, Sun } from 'lucide-react'
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTheme } from '../../hooks/useTheme'
import { roleBadgeClass } from '../../lib/badges'
import { useAuthStore, useRuntimeConfigStore } from '../../lib/store'
import { RailButton, RailMenu, RailMenuItem, railMenuDivider } from './LeftRail'

/** Account avatar at the foot of the rail; its menu opens beside the rail (or above the bottom bar). */
export function AccountMenu() {
  const username = useAuthStore((state) => state.username)
  const role = useAuthStore((state) => state.role)
  const token = useAuthStore((state) => state.token)
  const logout = useAuthStore((state) => state.logout)
  const publicReadonly = useRuntimeConfigStore((state) => state.config?.publicReadonly)
  const navigate = useNavigate()
  const { theme, toggle: toggleTheme } = useTheme()
  const ThemeIcon = theme === 'dark' ? Sun : Moon

  const initials = useMemo(() => {
    const clean = username?.trim() || 'User'
    return clean
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('')
  }, [username])

  if (!token && publicReadonly) {
    return <RailButton icon={<LogIn size={18} />} label="Sign in (guest, read only)" short="Sign in" onClick={() => navigate('/login')} />
  }

  const avatar = <span className="grid size-7 place-items-center rounded-full bg-accent-warm text-[11px] font-bold text-accent-foreground">{initials}</span>

  return (
    <RailMenu icon={avatar} label={username ?? 'Account'} short="Me" popoverClassName="w-[260px]">
      {(close) => {
        const go = (to: string) => {
          close()
          navigate(to)
        }
        return (
          <>
            <div className="mb-2 flex items-center gap-3 rounded-xl bg-surface p-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-warm text-sm font-bold text-accent-foreground">{initials}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-text">{username ?? 'Account'}</p>
                <span className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-xs capitalize ${roleBadgeClass(role)}`}>{role ?? 'unknown'}</span>
              </div>
            </div>
            <RailMenuItem icon={<LayoutDashboard size={15} />} onSelect={() => go('/dashboard')}>Dashboard</RailMenuItem>
            <RailMenuItem icon={<Plug size={15} />} onSelect={() => go('/connect')}>Connect MCP</RailMenuItem>
            <RailMenuItem icon={<KeyRound size={15} />} onSelect={() => go('/dashboard?tab=keys')}>API keys</RailMenuItem>
            <RailMenuItem icon={<ThemeIcon size={15} />} onSelect={toggleTheme}>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</RailMenuItem>
            {railMenuDivider}
            <RailMenuItem
              danger
              icon={<LogOut size={15} />}
              onSelect={() => {
                close()
                logout()
                navigate('/login')
              }}
            >
              Logout
            </RailMenuItem>
          </>
        )
      }}
    </RailMenu>
  )
}
