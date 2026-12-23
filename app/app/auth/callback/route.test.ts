import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const { exchange } = vi.hoisted(() => ({ exchange: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { exchangeCodeForSession: exchange } }),
}))
import { GET } from './route'
const origin = 'https://app.example'
const request = (params: Record<string,string>) => new NextRequest(origin+'/auth/callback?'+new URLSearchParams(params))
const redirect = async (params: Record<string,string>) => new URL((await GET(request(params))).headers.get('location')!)
describe('signup callback', () => {
  const target = '/conversation/restaurant'
  beforeEach(() => { exchange.mockReset(); exchange.mockResolvedValue({error:null}) })
  it('returns to scenario after a successful same-browser exchange', async () => {
    const url = await redirect({code:'test-code', source:'signup', redirect:target})
    expect(exchange).toHaveBeenCalledWith('test-code')
    expect(url.href).toBe(origin+target)
  })
  it('offers password login retaining scenario when PKCE verifier is unavailable', async () => {
    exchange.mockResolvedValue({error:{message:'missing verifier'}})
    const url = await redirect({code:'test-code',source:'signup',redirect:target})
    expect(url.pathname).toBe('/login')
    expect(url.searchParams.get('redirect')).toBe(target)
    expect(url.searchParams.get('verified')).toBe('signin')
  })
  it('does not pretend an absent code created a session', async () => {
    const url = await redirect({source:'signup',redirect:target})
    expect(exchange).not.toHaveBeenCalled()
    expect(url.pathname).toBe('/login')
    expect(url.searchParams.get('redirect')).toBe(target)
  })
  it('preserves destination on an email confirmation error', async () => {
    const url = await redirect({source:'signup',redirect:target,error:'access_denied'})
    expect(exchange).not.toHaveBeenCalled()
    expect(url.pathname).toBe('/login')
    expect(url.searchParams.get('redirect')).toBe(target)
  })
  it('does not redirect to an external or unrelated page', async () => {
    for (const target of ['https://evil.example','//evil.example','/api/checkout','/conversation/../settings']) {
      const url = await redirect({code:'test-code',redirect:target})
      expect(url.href).toBe(origin+'/dashboard')
    }
  })
  it('preserves generic historical successful callback', async () => {
    expect((await redirect({code:'test-code'})).href).toBe(origin+'/dashboard')
  })
})
