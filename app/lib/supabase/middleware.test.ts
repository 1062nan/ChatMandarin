import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const m = vi.hoisted(()=>({auth:vi.fn(),create:vi.fn()}))
vi.mock('@supabase/ssr',()=>({createServerClient:m.create}))
import {updateSession} from './middleware'
const req=(path:string,method='GET')=>new NextRequest('https://app.example.test'+path,{method})
beforeEach(()=>{
  vi.clearAllMocks()
  m.auth.mockResolvedValue({data:{user:null}})
  m.create.mockReturnValue({auth:{getUser:m.auth}})
})
describe('middleware duplicate authentication removal',()=>{
  it.each(['/api/conversation/start','/api/conversation/turn','/api/conversation/end','/api/tts','/api/practice/funnel'])('does not authenticate a second time on exact self-authenticated POST %s',async path=>{
    const result=await updateSession(req(path,'POST'))
    expect(result.status).toBe(200)
    expect(m.create).not.toHaveBeenCalled()
  })
  it.each(['/api/conversation/turn/extra','/api/conversation/turn','/api/checkout','/api/auth/callback','/api/health/practice'])('retains middleware auth for other paths/methods %s',async path=>{
    await updateSession(req(path,path==='/api/conversation/turn'?'GET':'POST'))
    expect(m.auth).toHaveBeenCalledTimes(1)
  })
  it('still redirects an anonymous protected page with the practice return path',async()=>{
    const res=await updateSession(req('/conversation/restaurant'))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/login')
    expect(res.headers.get('location')).toContain('restaurant')
    expect(m.auth).toHaveBeenCalledTimes(1)
  })
  it('continues normal authenticated protected pages',async()=>{
    m.auth.mockResolvedValueOnce({data:{user:{id:'synthetic-user'}}})
    const res=await updateSession(req('/dashboard'))
    expect(res.status).toBe(200)
    expect(m.auth).toHaveBeenCalledTimes(1)
  })
})
