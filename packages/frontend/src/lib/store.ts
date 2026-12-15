import { create } from 'zustand'
import type { TreeNode } from './api'
import { defaultTaskFilters, type TaskFilterValues, type TaskPriorityFilter, type TaskStateFilter, type TaskTypeFilter } from './taskFilters'

export type Role = 'admin' | 'editor' | 'readonly'

export interface RuntimeConfig {
  publicReadonly: boolean
  publicDefaultPage: string
}

interface AuthState {
  token: string | null
  username: string | null
  role: Role | null
  setSession: (token: string, username: string, role: Role) => void
  logout: () => void
}

interface FilesState {
  tree: TreeNode[]
  setTree: (tree: TreeNode[]) => void
}

interface RuntimeConfigState {
  config: RuntimeConfig | null
  setConfig: (config: RuntimeConfig) => void
}

interface TaskFiltersState extends TaskFilterValues {
  pagePath: string
  setTaskFilterPath: (pagePath: string) => void
  setPriorityFilter: (priorityFilter: TaskPriorityFilter) => void
  setTypeFilter: (typeFilter: TaskTypeFilter) => void
  setAssigneeFilter: (assigneeFilter: string) => void
  setLabelFilter: (labelFilter: string) => void
  setStateFilter: (stateFilter: TaskStateFilter) => void
  setSearchPattern: (searchPattern: string) => void
  clearTaskFilters: () => void
}

interface PinnedPagesState {
  pinnedPaths: string[]
  togglePin: (path: string) => void
  unpin: (path: string) => void
  remapPath: (oldPath: string, newPath: string) => void
}

const tokenKey = 'wikindie:token'
const userKey = 'wikindie:username'
const roleKey = 'wikindie:role'
const pinnedKey = 'wikindie:pinned-pages'

function readPinnedPaths(): string[] {
  try {
    const raw = localStorage.getItem(pinnedKey)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
  } catch {
    return []
  }
}

function writePinnedPaths(paths: string[]) {
  try {
    localStorage.setItem(pinnedKey, JSON.stringify(paths))
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function canWrite(role: Role | null) {
  return role === 'admin' || role === 'editor'
}

export function canDelete(role: Role | null) {
  return role === 'admin'
}

export const useAuthStore = create<AuthState>((set) => ({
  token: localStorage.getItem(tokenKey),
  username: localStorage.getItem(userKey),
  role: localStorage.getItem(roleKey) as Role | null,
  setSession: (token, username, role) => {
    localStorage.setItem(tokenKey, token)
    localStorage.setItem(userKey, username)
    localStorage.setItem(roleKey, role)
    set({ token, username, role })
  },
  logout: () => {
    localStorage.removeItem(tokenKey)
    localStorage.removeItem(userKey)
    localStorage.removeItem(roleKey)
    set({ token: null, username: null, role: null })
  },
}))

export const useRuntimeConfigStore = create<RuntimeConfigState>((set) => ({
  config: null,
  setConfig: (config) => set({ config }),
}))

export function useGuestMode() {
  const token = useAuthStore((state) => state.token)
  const publicReadonly = useRuntimeConfigStore((state) => state.config?.publicReadonly)
  return !token && publicReadonly === true
}

export const useFilesStore = create<FilesState>((set) => ({
  tree: [],
  setTree: (tree) => set({ tree }),
}))

export const useTaskFiltersStore = create<TaskFiltersState>((set) => ({
  pagePath: '',
  ...defaultTaskFilters,
  setTaskFilterPath: (pagePath) => set((state) => (state.pagePath === pagePath ? state : { pagePath, ...defaultTaskFilters })),
  setPriorityFilter: (priorityFilter) => set({ priorityFilter }),
  setTypeFilter: (typeFilter) => set({ typeFilter }),
  setAssigneeFilter: (assigneeFilter) => set({ assigneeFilter }),
  setLabelFilter: (labelFilter) => set({ labelFilter }),
  setStateFilter: (stateFilter) => set({ stateFilter }),
  setSearchPattern: (searchPattern) => set({ searchPattern }),
  clearTaskFilters: () => set(defaultTaskFilters),
}))

export const usePinnedPagesStore = create<PinnedPagesState>((set) => ({
  pinnedPaths: readPinnedPaths(),
  togglePin: (path) =>
    set((state) => {
      const next = state.pinnedPaths.includes(path)
        ? state.pinnedPaths.filter((item) => item !== path)
        : [...state.pinnedPaths, path]
      writePinnedPaths(next)
      return { pinnedPaths: next }
    }),
  unpin: (path) =>
    set((state) => {
      const next = state.pinnedPaths.filter((item) => item !== path)
      writePinnedPaths(next)
      return { pinnedPaths: next }
    }),
  remapPath: (oldPath, newPath) =>
    set((state) => {
      let changed = false
      const next = state.pinnedPaths.map((item) => {
        if (item === oldPath) {
          changed = true
          return newPath
        }
        if (item.startsWith(`${oldPath}/`)) {
          changed = true
          return `${newPath}${item.slice(oldPath.length)}`
        }
        return item
      })
      if (!changed) return state
      const unique = [...new Set(next)]
      writePinnedPaths(unique)
      return { pinnedPaths: unique }
    }),
}))
