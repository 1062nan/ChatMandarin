import { describe, expect, it } from 'vitest'
import { authHref, practiceEmailRedirect, practicePath, readPracticeReturn } from './return-path'

describe('practice return path', () => {
  const target = '/conversation/restaurant'
  it('preserves the restaurant scenario through login, signup and pending verification', () => {
    for (const page of ['/login','/signup'] as const) {
      for (const pending of [false,true]) {
        const url = new URL(authHref(page, target, pending), 'https://app.example')
        expect(url.pathname).toBe(page)
        expect(url.searchParams.get('redirect')).toBe(target)
        expect(url.searchParams.get('verified')).toBe(pending ? 'pending' : null)
      }
    }
  })
  it('preserves a selected shadowing sentence but removes unrelated input', () => {
    expect(practicePath('/shadowing', new URLSearchParams('sentence=s031&extra=x'))).toBe('/shadowing?sentence=s031')
    expect(readPracticeReturn('/shadowing?sentence=a&sentence=b')).toBe('/shadowing')
  })
  it.each([null, ['/',target], 'https://outside.example', '//outside.example', '/\\outside.example', '/api/checkout', '/login', '/conversation/../settings', '/conversation/%2e%2e', '/conversation/restaurant#x', '/conversation/restaurant\n'])('rejects unsafe/unrecognized target %s', value => {
    expect(readPracticeReturn(value)).toBeNull()
    expect(authHref('/login', readPracticeReturn(value))).toBe('/login')
  })
  it('produces a callback carrying only an allowlisted destination', () => {
    const url = new URL(practiceEmailRedirect('https://app.example', target)!)
    expect(url.origin).toBe('https://app.example')
    expect(url.pathname).toBe('/auth/callback')
    expect(url.searchParams.get('redirect')).toBe(target)
    expect(url.searchParams.get('source')).toBe('signup')
    expect(practiceEmailRedirect('https://app.example', 'https://outside.example')).toBeUndefined()
    expect(practiceEmailRedirect('https://app.example', null)).toBeUndefined()
  })
})
