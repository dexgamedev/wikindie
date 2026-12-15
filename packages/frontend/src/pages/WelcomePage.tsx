import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAttentionItems } from '../components/layout/AppLayout'
import type { TreeNode } from '../lib/api'
import { findTreeNode } from '../lib/paths'
import { useFilesStore } from '../lib/store'

const MindMapView = lazy(() => import('../components/welcome/MindMapView').then((module) => ({ default: module.MindMapView })))

function parentOf(path?: string) {
  if (!path) return ''
  const idx = path.lastIndexOf('/')
  return idx > 0 ? path.slice(0, idx) : ''
}

/**
 * Resolve which Mind Map hub to show when zooming out of a page:
 * - A branch page (has children) returns to ITSELF centered as the main hub.
 * - A leaf page / board returns to its parent hub.
 */
function returnFocusFor(tree: TreeNode[], path?: string, explicitFocus?: string) {
  if (explicitFocus !== undefined) return explicitFocus
  if (!path) return ''
  const node = findTreeNode(tree, path)
  if (node && (node.children?.length ?? 0) > 0) return node.path
  return parentOf(path)
}

export function WelcomePage() {
  const location = useLocation()
  const navigate = useNavigate()
  const routeState = (location.state as { returnFromPath?: string; mapFocus?: string } | null) ?? null
  const tree = useFilesStore((s) => s.tree)
  const attention = useAttentionItems()
  const [focus, setFocus] = useState(() => returnFocusFor(tree, routeState?.returnFromPath, routeState?.mapFocus))

  useEffect(() => {
    if (routeState?.returnFromPath) {
      setFocus(returnFocusFor(tree, routeState.returnFromPath, routeState.mapFocus))
    }
  }, [routeState?.mapFocus, routeState?.returnFromPath, tree])

  const handleReturnHandled = useCallback(() => {
    if (location.state) navigate(location.pathname, { replace: true, state: null })
  }, [location.pathname, location.state, navigate])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Suspense fallback={<div className="grid flex-1 place-items-center text-sm text-text-muted">Loading map...</div>}>
        <MindMapView
          tree={tree}
          attention={attention}
          focus={focus}
          onFocus={setFocus}
          returnFromPath={routeState?.returnFromPath}
          returnKey={location.key}
          onReturnHandled={handleReturnHandled}
        />
      </Suspense>
    </div>
  )
}
