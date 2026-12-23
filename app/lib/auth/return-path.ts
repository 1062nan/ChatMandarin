const staticPaths = new Set(['/dashboard', '/shadowing', '/hskk', '/dubbing', '/mistakes', '/settings'])
const dynamicPath = /^\/(?:conversation|learn|unit)\/[a-zA-Z0-9_-]{1,128}$/

export function practicePath(pathname: string, search: URLSearchParams): string | null {
  if (!staticPaths.has(pathname) && !dynamicPath.test(pathname)) return null
  const sentences = pathname === '/shadowing' ? search.getAll('sentence') : []
  if (sentences.length === 1 && /^[a-zA-Z0-9_-]{1,128}$/.test(sentences[0])) {
    return pathname + '?' + new URLSearchParams({ sentence: sentences[0] }).toString()
  }
  return pathname
}

export function readPracticeReturn(value: string | string[] | null | undefined): string | null {
  if (typeof value !== 'string' || value.length > 512) return null
  const divider = value.indexOf('?')
  const pathname = divider < 0 ? value : value.slice(0, divider)
  const search = new URLSearchParams(divider < 0 ? '' : value.slice(divider + 1))
  return practicePath(pathname, search)
}

export function authHref(page: '/login' | '/signup', target: string | null, pending = false): string {
  const params = new URLSearchParams()
  if (pending) params.set('verified', 'pending')
  const path = readPracticeReturn(target)
  if (path) params.set('redirect', path)
  return params.size ? page + '?' + params.toString() : page
}

// Only app-owned destinations are forwarded. A new browser may lack the PKCE
// verifier: the callback can still offer a normal password sign-in to this path.
export function practiceEmailRedirect(origin: string, target: string | null): string | undefined {
  const path = readPracticeReturn(target)
  if (!path) return undefined
  const callback = new URL('/auth/callback', origin)
  callback.searchParams.set('redirect', path)
  callback.searchParams.set('source', 'signup')
  return callback.toString()
}
