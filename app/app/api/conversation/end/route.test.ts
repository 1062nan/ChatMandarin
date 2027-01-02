import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const m=vi.hoisted(()=>({server:vi.fn(),end:vi.fn(),eq:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:m.server}))
vi.mock('@/lib/db/conversations',()=>({endConversation:m.end}))
import {POST} from './route'
const req=()=>new NextRequest('https://example.test/api/conversation/end',{method:'POST',body:JSON.stringify({conversation_id:'session',user_id:'other'})})
beforeEach(()=>{vi.resetAllMocks();m.end.mockResolvedValue({ended:true});m.server.mockResolvedValue({auth:{getUser:async()=>({data:{user:{id:'auth'}}})},from:()=>({select:()=>({eq:m.eq})})});m.eq.mockReturnValue({single:async()=>({data:{id:'owner'}})})})
describe('conversation end self-authentication',()=>{
  it('rejects anonymous without middleware',async()=>{
    m.server.mockResolvedValueOnce({auth:{getUser:async()=>({data:{user:null}})}})
    expect((await POST(req())).status).toBe(401)
    expect(m.end).not.toHaveBeenCalled()
  })
  it('uses authenticated profile, not caller-supplied ID',async()=>{
    expect((await POST(req())).status).toBe(200)
    expect(m.eq).toHaveBeenCalledWith('auth_id','auth')
    expect(m.end).toHaveBeenCalledWith('session','owner')
  })
})
