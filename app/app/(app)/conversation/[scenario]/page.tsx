import { notFound } from 'next/navigation'
import { getPracticeAuth, getPracticeProfile } from '@/lib/auth/practice-page'
import { ConversationClient } from '@/components/conversation/conversation-client'
import type { CorrectionMode } from '@/lib/db/types'

export const metadata = { title: 'Conversation Practice' }

export default async function ConversationPage({
  params
}: {
  params: Promise<{ scenario: string }>
}) {
  const { scenario: scenarioId } = await params
  const { supabase, user } = await getPracticeAuth()
  if (!user) return null

  const [{ data: scenarioData }, profile] = await Promise.all([
    supabase.from('scenarios').select('*').eq('id', scenarioId).eq('is_active', true).single(),
    getPracticeProfile(),
  ])

  if (!scenarioData) {
    notFound()
    return
  }

  const scenario = scenarioData as Record<string, any>

  return (
    <ConversationClient
      scenarioId={scenario.id}
      scenarioName={(scenario.name as { en: string; zh: string }).en}
      scenarioDescription={(scenario.description as { en: string; zh: string }).en}
      hskLevel={profile?.hsk_level || 3}
      correctionMode={(profile?.correction_mode || 'friendly') as CorrectionMode}
      recommendedHsk={scenario.recommended_hsk as number[]}
      durationMinutes={scenario.duration_minutes}
    />
  )
}
