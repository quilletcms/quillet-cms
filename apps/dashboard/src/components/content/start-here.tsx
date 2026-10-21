import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { FileText, KeyRound, Puzzle, type LucideIcon } from 'lucide-react'
import { NewDocumentDialog } from '@/components/docs/new-document-dialog'
import { Button } from '@/components/ui/button'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/** The action at the foot of a card: a link or a button, drawn alike. */
const ACTION = 'h-auto self-start px-0 text-foreground underline'

function Card({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon
  title: string
  children: ReactNode
  action: ReactNode
}) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <span className="grid size-8 place-items-center rounded-lg bg-muted text-on-muted">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">{children}</p>
      </div>
      <div className="mt-auto">{action}</div>
    </li>
  )
}

/**
 * What an empty environment offers someone who can write to it (spec §8).
 *
 * In the order the work has to happen: a page is made from a page component,
 * so describing the content comes first, and the dialog behind the second card
 * already says so when there is none yet. The key card is the owner's only,
 * because Keys is owner-only and an editor would be sent to a refusal.
 */
export function StartHere({
  project,
  env,
  urlEnv,
  isOwner,
}: {
  project: ProjectView
  /** The environment a page is created in. */
  env: string
  /** The `?env=` the URL carries, so every card stays in it. */
  urlEnv: string | undefined
  isOwner: boolean
}) {
  const params = { project: project.slug }
  const search = { env: urlEnv }
  return (
    <section aria-labelledby="start-here" className="flex flex-col gap-3">
      <h2 id="start-here" className="font-heading text-lg font-medium">
        Start here
      </h2>
      <ul className="grid gap-3 md:grid-cols-3">
        <Card
          icon={Puzzle}
          title="Describe your content"
          action={
            <Button asChild variant="link" className={ACTION}>
              <Link to="/p/$project/components/new" params={params} search={search}>
                New component
              </Link>
            </Button>
          }
        >
          A component is a schema your editors fill in as a form. Pages are built from them.
        </Card>
        <Card
          icon={FileText}
          title="Write the first page"
          action={
            <NewDocumentDialog
              project={project}
              env={env}
              urlEnv={urlEnv}
              prefix=""
              defaultType={null}
              renderTrigger={(openPage) => (
                <Button variant="link" className={ACTION} onClick={openPage}>
                  New page
                </Button>
              )}
            />
          }
        >
          A page is a document with a URL. Start with the home page.
        </Card>
        {isOwner ? (
          <Card
            icon={KeyRound}
            title="Connect your site"
            action={
              <Button asChild variant="link" className={ACTION}>
                <Link to="/p/$project/settings/keys" params={params} search={search}>
                  Create a key
                </Link>
              </Button>
            }
          >
            An API key lets the site read published content.
          </Card>
        ) : null}
      </ul>
    </section>
  )
}
