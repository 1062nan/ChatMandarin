import { authHref, readPracticeReturn } from '@/lib/auth/return-path'
import Link from 'next/link'
import { LoginForm } from '@/components/auth/login-form'

export const metadata = {
  title: 'Sign in'
}

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ redirect?: string | string[]; verified?: string | string[]; error?: string | string[] }>
}) {
  const params = await searchParams
  const target = readPracticeReturn(params.redirect)
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-6 py-12">
      <div className="mb-8 text-center">
        <Link href="/" className="inline-block">
          <img src="/logo.svg" alt="ChatMandarin" className="mx-auto h-10 w-auto" />
        </Link>
        <h1 className="mt-6 text-3xl font-bold tracking-tight">Welcome back</h1>
        <p className="mt-2 text-sm text-muted-foreground">Sign in to continue your Mandarin journey</p>
      </div>

      <div className="space-y-6">
        <LoginForm target={target} />
        {params.verified === 'pending' && (
          <p role="status" className="text-center text-sm text-muted-foreground">
            Check your email to confirm your account, then sign in here{target ? ' to continue your practice' : ''}.
          </p>
        )}
        {params.verified === 'signin' && (
          <p role="status" className="text-center text-sm text-muted-foreground">
            Please sign in with your email and password to continue{target ? ' your practice' : ''}. If your email is not verified yet, check your confirmation message.
          </p>
        )}

        <p className="text-center text-sm text-muted-foreground">
          Don&apos;t have an account?{' '}
          <Link href={authHref('/signup', target)} className="font-medium text-vermilion hover:underline">
            Sign up free
          </Link>
        </p>
      </div>
    </div>
  )
}
