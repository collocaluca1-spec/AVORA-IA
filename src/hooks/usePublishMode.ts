import { useEffect, useState } from 'react'
import { getSetting } from '@/lib/api/settings'

export type PublishMode = 'manual' | 'auto'

let cached: Promise<PublishMode> | null = null
const listeners = new Set<(m: PublishMode) => void>()

function load(): Promise<PublishMode> {
  cached ??= getSetting('automations')
    .then((a) => (a.publish_mode === 'auto' ? 'auto' : 'manual') as PublishMode)
    .catch(() => {
      cached = null
      return 'manual' as PublishMode
    })
  return cached
}

/** Avisa a toda la app que cambió el modo (tras guardar en Configuración). */
export function setPublishModeCache(m: PublishMode) {
  cached = Promise.resolve(m)
  listeners.forEach((l) => l(m))
}

/**
 * Modo de publicación en Instagram. Por defecto 'manual': el equipo descarga
 * lo aprobado, lo publica desde la app de Instagram y lo marca como publicado.
 */
export function usePublishMode(): PublishMode {
  const [mode, setMode] = useState<PublishMode>('manual')
  useEffect(() => {
    let alive = true
    load().then((m) => alive && setMode(m))
    listeners.add(setMode)
    return () => {
      alive = false
      listeners.delete(setMode)
    }
  }, [])
  return mode
}
