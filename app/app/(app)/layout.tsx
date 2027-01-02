import { redirect } from 'next/navigation'
import { getPracticePageContext } from '@/lib/auth/practice-page'
import { AppNavbar } from '@/components/layout/app-navbar'
import { getEffectivePlan } from '@/lib/subscription/access'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, user, profile } = await getPracticePageContext()

  if (!user) {
    redirect('/login')
  }

  const { data: subscription } = await supabase
    .from('subscriptions')
    .select('plan, status, current_period_end')
    .eq('user_id', profile?.id)
    .maybeSingle()

  const plan = getEffectivePlan(subscription)

  return (
    <div className="min-h-screen bg-background">
      <AppNavbar plan={plan} />
      <main className="md:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-8 md:px-8 md:py-12">
          {children}
        </div>
      </main>
    </div>
  )
}
