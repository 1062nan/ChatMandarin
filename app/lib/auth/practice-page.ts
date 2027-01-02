import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// React 18 outside the Next RSC runtime (for example direct unit tests) lacks
// cache. Falling back to no memoization is safe; never use a global cache.
const requestCache: typeof cache = typeof cache === 'function' ? cache : fn => fn

// These React Server Component caches belong to the current render request
// only. No process/global cache, client-supplied identity or relaxed validation.
export const getPracticeAuth = requestCache(async () => {
  const supabase = await createSupabaseServerClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  return { supabase, user: error ? null : user }
})

export const getPracticeProfile = requestCache(async () => {
  const { supabase, user } = await getPracticeAuth()
  if (!user) return null
  const { data: profile } = await supabase.from('profiles')
    .select('id, display_name, hsk_level, correction_mode, current_streak, total_conversations, display_mode')
    .eq('auth_id', user.id).single()
  return profile
})

export const getPracticePageContext = requestCache(async () => {
  const auth = await getPracticeAuth()
  return { ...auth, profile: await getPracticeProfile() }
})
