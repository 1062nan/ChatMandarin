/**
 * Supabase Middleware 客户端
 * 用于刷新 Auth Session
 */
import { createServerClient } from '@supabase/ssr'
import { authHref, practicePath } from '@/lib/auth/return-path'
import { NextResponse, type NextRequest } from 'next/server'

// These exact POST handlers validate getUser themselves, persist refreshed
// cookies through next/headers and reject missing authentication. Do not exempt
// a prefix, page, GET request, or an endpoint that relies on middleware alone.
const SELF_AUTHENTICATED_POSTS = new Set([
  '/api/conversation/start', '/api/conversation/turn', '/api/conversation/end',
  '/api/tts', '/api/practice/funnel',
])

export async function updateSession(request: NextRequest) {
  if (request.method === 'POST' && SELF_AUTHENTICATED_POSTS.has(request.nextUrl.pathname)) {
    return NextResponse.next({ request })
  }
  let supabaseResponse = NextResponse.next({
    request
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet: { name: string; value: string; options?: Record<string, any> }[]) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({
            request
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        }
      }
    }
  )

  // 重要：不要在 createServerClient 和 supabase.auth.getUser() 之间放任何代码
  // 它可能轻易地引入一个 debug 顺序错误，导致用户被错误地 sign out
  const {
    data: { user }
  } = await supabase.auth.getUser()

  // 不保护 /api/auth（避免循环重定向）
  // 不保护 (marketing) 和 (auth)
  const { pathname, searchParams } = request.nextUrl
  const target = practicePath(pathname, searchParams)
  const isProtected = target !== null || pathname.startsWith('/dashboard') ||
    pathname.startsWith('/conversation') ||
    pathname.startsWith('/hskk') ||
    pathname.startsWith('/shadowing') ||
    pathname.startsWith('/dubbing') ||
    pathname.startsWith('/mistakes') ||
    pathname.startsWith('/settings')

  if (!user && isProtected) {
    const url = new URL(authHref('/login', target), request.url)
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}
