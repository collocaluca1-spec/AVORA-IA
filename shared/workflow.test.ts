import { describe, expect, it } from 'vitest'
import { availableTransitions, canTransition, TRANSITIONS } from './workflow'

describe('flujo de aprobación', () => {
  it('nada llega a publicado sin pasar por aprobado', () => {
    const into = (s: string) => TRANSITIONS.filter((t) => t.to === s).map((t) => t.from)
    expect(into('published')).toEqual(['publishing', 'approved', 'scheduled'])
    expect(into('publishing')).toEqual(['scheduled'])
    expect(into('scheduled')).toEqual(['approved'])
    // error → aprobado solo lo hace el servidor, y solo para lo que ya estaba aprobado
    expect(into('approved')).toEqual(['pending_approval', 'scheduled', 'error'])
    expect(TRANSITIONS.find((t) => t.from === 'error' && t.to === 'approved')?.actor).toBe('server')
  })
  it('modo manual: el equipo marca como publicado lo aprobado o programado', () => {
    expect(canTransition('approved', 'published', 'editor')).toBe(true)
    expect(canTransition('scheduled', 'published', 'editor')).toBe(true)
    expect(canTransition('pending_approval', 'published', 'admin')).toBe(false)
    expect(canTransition('draft', 'published', 'admin')).toBe(false)
  })
  it('solo admin aprueba o rechaza', () => {
    expect(canTransition('pending_approval', 'approved', 'editor')).toBe(false)
    expect(canTransition('pending_approval', 'approved', 'admin')).toBe(true)
    expect(canTransition('pending_approval', 'rejected', 'editor')).toBe(false)
  })
  it('el panel nunca publica', () => {
    expect(availableTransitions('scheduled', 'admin').map((t) => t.to)).not.toContain('publishing')
  })
})
