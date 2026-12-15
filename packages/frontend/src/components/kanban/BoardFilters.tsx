import { Filter, RotateCcw, Search } from 'lucide-react'
import { priorityColor } from '../../lib/priority'
import { useTaskFiltersStore } from '../../lib/store'
import { compileSearchRegex, type TaskFilterValues } from '../../lib/taskFilters'
import { SelectMenu } from '../ui/SelectMenu'

// Count of filters that differ from the defaults; drives the badge on the Filter pill.
export function useActiveFilterCount(showAssignees: boolean) {
  return useTaskFiltersStore((state) =>
    Number(state.priorityFilter !== 'all')
    + Number(state.typeFilter !== 'all')
    + Number(showAssignees && state.assigneeFilter !== 'all')
    + Number(state.labelFilter !== 'all')
    + Number(state.stateFilter !== 'active')
    + Number(state.searchPattern.trim() !== ''))
}

export function FilterPill({ open, count, onToggle }: { open: boolean; count: number; onToggle: () => void }) {
  return (
    <button
      aria-expanded={open}
      className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-full border-[1.5px] px-3 py-1 text-xs font-semibold transition ${open || count > 0 ? 'border-accent bg-accent-soft text-text-heading' : 'border-edge bg-card text-text-muted hover:text-text'}`}
      onClick={onToggle}
      type="button"
    >
      <Filter size={13} />
      Filter
      {count > 0 && (
        <span className="grid min-w-4 place-items-center rounded-full bg-accent-warm px-1 font-mono text-[10px] font-bold leading-4 text-accent-foreground">{count}</span>
      )}
    </button>
  )
}

export function BoardFilterBar({ labels, assignees, showAssignees }: { labels: string[]; assignees: string[]; showAssignees: boolean }) {
  const filters = useTaskFiltersStore()
  const count = useActiveFilterCount(showAssignees)
  const searchError = compileSearchRegex(filters.searchPattern).error

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border-[1.5px] border-edge bg-card p-2.5 shadow-hard-sm">
      <label className={`flex min-w-0 flex-1 basis-48 items-center gap-1.5 rounded-full border-[1.5px] bg-input px-3 focus-within:border-accent ${searchError ? 'border-danger' : 'border-edge'}`}>
        <Search size={13} className="shrink-0 text-text-muted" />
        <input
          aria-label="Search tasks"
          className="min-w-0 flex-1 bg-transparent py-1 text-xs text-text outline-none placeholder:text-text-muted"
          onChange={(event) => filters.setSearchPattern(event.target.value)}
          placeholder="Search tasks..."
          title={searchError ? `Regex ignored: ${searchError}` : undefined}
          value={filters.searchPattern}
        />
      </label>

      <SelectMenu
        ariaLabel="State"
        buttonClassName="bg-input font-medium"
        onChange={(value) => filters.setStateFilter(value as TaskFilterValues['stateFilter'])}
        options={[
          { value: 'active', label: 'Active' },
          { value: 'archived', label: 'Archived' },
          { value: 'all', label: 'All cards' },
        ]}
        value={filters.stateFilter}
      />

      <SelectMenu
        ariaLabel="Priority"
        buttonClassName="bg-input font-medium"
        onChange={(value) => filters.setPriorityFilter(value as TaskFilterValues['priorityFilter'])}
        options={[
          { value: 'all', label: 'Any priority' },
          { value: 'high', label: 'High', dotClass: priorityColor('high') },
          { value: 'medium', label: 'Medium', dotClass: priorityColor('medium') },
          { value: 'low', label: 'Low', dotClass: priorityColor('low') },
          { value: 'none', label: 'No priority' },
        ]}
        value={filters.priorityFilter}
      />

      <SelectMenu
        ariaLabel="Type"
        buttonClassName="bg-input font-medium"
        onChange={(value) => filters.setTypeFilter(value as TaskFilterValues['typeFilter'])}
        options={[
          { value: 'all', label: 'Tasks and bugs' },
          { value: 'task', label: 'Tasks' },
          { value: 'bug', label: 'Bugs' },
        ]}
        value={filters.typeFilter}
      />

      <SelectMenu
        ariaLabel="Label"
        buttonClassName="bg-input font-medium"
        onChange={(value) => filters.setLabelFilter(value)}
        options={[
          { value: 'all', label: 'Any label' },
          { value: 'none', label: 'No label' },
          ...labels.map((label) => ({ value: label, label: `#${label}` })),
        ]}
        value={filters.labelFilter}
      />

      {showAssignees && (
        <SelectMenu
          ariaLabel="Assignee"
          buttonClassName="bg-input font-medium"
          onChange={(value) => filters.setAssigneeFilter(value)}
          options={[
            { value: 'all', label: 'Anyone' },
            ...assignees.map((assignee) => ({ value: assignee, label: `@${assignee}` })),
          ]}
          value={filters.assigneeFilter}
        />
      )}

      {count > 0 && (
        <button
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-text-muted transition hover:bg-surface-hover hover:text-text"
          onClick={filters.clearTaskFilters}
          type="button"
        >
          <RotateCcw size={12} /> Reset
        </button>
      )}
      {searchError && <p className="w-full px-1 text-xs text-danger">Regex ignored: {searchError}</p>}
    </div>
  )
}
