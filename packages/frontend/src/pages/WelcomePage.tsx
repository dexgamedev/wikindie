import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAttentionItems } from '../components/layout/AppLayout'
import { useFilesStore } from '../lib/store'

const MindMapView = lazy(() => import('../components/welcome/MindMapView').then((module) => ({ default: module.MindMapView })))

function parentOf(path?: string) {
  if (!path) return ''
  const idx = path.lastIndexOf('/')
  return idx > 0 ? path.slice(0, idx) : ''
}

export function WelcomePage() {
  const location = useLocation()
  const navigate = useNavigate()
  const routeState = (location.state as { returnFromPath?: string; mapFocus?: string } | null) ?? null
  const tree = useFilesStore((s) => s.tree)
  const attention = useAttentionItems()
  const [focus, setFocus] = useState(() => routeState?.mapFocus ?? parentOf(routeState?.returnFromPath))

  useEffect(() => {
    if (routeState?.returnFromPath) {
      setFocus(routeState.mapFocus !== undefined ? routeState.mapFocus : parentOf(routeState.returnFromPath))
    }
  }, [routeState?.mapFocus, routeState?.returnFromPath])

  const handleReturnHandled = useCallback(() => {
    if (location.state) navigate('/', { replace: true, state: null })
  }, [location.state, navigate])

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
