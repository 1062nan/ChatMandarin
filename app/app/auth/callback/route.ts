import { NextResponse, type NextRequest } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { authHref, readPracticeReturn } from '@/lib/auth/return-path'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const target = readPracticeReturn(searchParams.get('redirect'))
  const signup = searchParams.get('source') === 'signup'
  const error = searchParams.get('error')
  const errorDescription = searchParams.get('error_description')
  const login = (message?: string) => {
    const url = new URL(authHref('/login', target), origin)
    // A confirmation opened in a different browser cannot exchange this PKCE
    // code without its verifier. Normal password sign-in is the safe recovery.
    if (signup) url.searchParams.set('verified', 'signin')
    else if (message) url.searchParams.set('error', message)
    return NextResponse.redirect(url)
  }

  if (error) return login(errorDescription || error)
  if (code) {
    const supabase = await createSupabaseServerClient()
    const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)
    if (exchangeError) return login(exchangeError.message)
    return NextResponse.redirect(new URL(target ?? '/dashboard', origin))
  }
  if (signup) return login()
  return NextResponse.redirect(new URL(target ?? '/dashboard', origin))
}
