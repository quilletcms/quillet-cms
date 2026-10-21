import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { QuilletLogo } from '@/components/brand/logo'
import { APP_VERSION } from '@/lib/version'

const POINTS = [
  'Schemas your editors fill in as forms',
  'Locales with fallbacks, per document',
  'Environments you promote between',
]

/**
 * The frame the sign-in and create-account pages share (spec §4.1): a dark
 * panel saying what Quillet is, beside a narrow form column.
 *
 * These are the only screens a person can reach without being signed in, so
 * they are the ones that have to say what they are signing in to — the panel
 * from `lg` up, and the logo above the form below it, where a panel would push
 * the form off a phone's first screen.
 *
 * `<main>` is the form column alone, so the landmarks are what they were
 * before the panel: the panel is an `aside` with nothing in it to operate.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-screen grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <AuthPanel />
      <main className="flex items-center justify-center px-4 py-10">
        <div className="flex w-full max-w-[360px] flex-col gap-6">
          <QuilletLogo markClassName="size-7" markId="q-grad-auth" className="gap-2.5 lg:hidden" />
          {children}
        </div>
      </main>
    </div>
  )
}

/**
 * Hidden below `lg` with CSS rather than a media query in script, so the first
 * paint is already the right one at every width.
 *
 * The two glows are the brand's one appearance outside the mark — see the
 * docblock on the brand in `styles.css` for why here. They sit first so the
 * text, positioned after them, paints over them.
 */
function AuthPanel() {
  return (
    <aside className="bg-auth-panel relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 -left-24 size-[520px] rounded-full bg-radial from-(--brand) to-transparent to-65% opacity-25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 -right-24 size-[420px] rounded-full bg-radial from-(--brand-2) to-transparent to-65% opacity-20 blur-3xl"
      />
      <QuilletLogo markClassName="size-7" markId="q-grad-panel" className="relative gap-2.5" />
      <div className="relative max-w-md">
        <p className="text-3xl leading-tight font-semibold tracking-tight text-balance">
          Structured content, written once and published in every language.
        </p>
        <ul className="mt-6 flex flex-col gap-2.5 text-sm text-white/70">
          {POINTS.map((point) => (
            <li key={point} className="flex items-center gap-2.5">
              <Check aria-hidden="true" className="size-4 text-white" />
              {point}
            </li>
          ))}
        </ul>
      </div>
      <p className="relative text-xs text-white/60">{`Quillet ${APP_VERSION} · Self-hosted`}</p>
    </aside>
  )
}
