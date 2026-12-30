'use client'
import Link from 'next/link'

export function QuickPracticeLink() {
  return <Link href="/conversation/restaurant"
    onClick={() => { void fetch('/api/practice/funnel', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 'quick_entry' }), keepalive: true,
    }).catch(() => {}) }}
    className="mt-4 inline-flex rounded-lg bg-jade px-4 py-3 font-semibold text-white focus-visible:outline focus-visible:outline-2">
    Try one sentence
  </Link>
}
