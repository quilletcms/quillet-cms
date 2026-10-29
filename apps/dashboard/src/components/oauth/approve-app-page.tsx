import { useId, useState } from 'react'
import { usePerson } from '@/api/hooks/auth'
import {
  useApprove,
  useAuthorizeRequest,
  type AuthorizeLifetime,
  type AuthorizeParams,
  type AuthorizeRequestView,
  type UserScope,
} from '@/api/hooks/oauth'
import { isApiError } from '@/api/errors'
import { AuthLayout } from '@/components/auth/auth-layout'
import { Banner } from '@/components/states/banner'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FieldLegend, FieldSet } from '@/components/ui/field'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { copy } from '@/lib/copy'
import { useDocumentTitle } from '@/lib/use-document-title'

/** The three scopes, always in this order — the order the API stores them in. */
const SCOPES: UserScope[] = ['read', 'write', 'publish']

/** What the page preselects when the API offers it; ninety days is the design's default. */
const DEFAULT_LIFETIME: AuthorizeLifetime = '90d'

/**
 * Where Deny sends the browser: the client's own callback, told
 * `access_denied`, with its `state` back when it sent one (RFC 6749 §4.1.2.1).
 *
 * Built here, with no API call, from the request the API has just accepted —
 * which is why the page offers Deny only after it has: a callback the API has
 * not matched against the client's registration is an open redirect, and
 * sending a person to it is exactly what this page must never do. The
 * callback may carry a query of its own, which the refusal joins rather than
 * replaces.
 */
function denyUrl(redirectUri: string, state: string | undefined): string {
  const query = new URLSearchParams({ error: 'access_denied' })
  if (state !== undefined) query.set('state', state)
  return `${redirectUri}${redirectUri.includes('?') ? '&' : '?'}${query.toString()}`
}

/** The sentence a refusal is shown with: what the first field says, or the whole message. */
function problemOf(error: unknown): string {
  if (!isApiError(error)) return copy.somethingWentWrong
  return Object.values(error.fields)[0] ?? error.message
}

/**
 * The page an MCP client — Claude, ChatGPT, a desktop app — opens in a browser
 * to be given a token (design §5.3): who is asking, where the answer goes back
 * to, who it will act as, and what it may do.
 *
 * In the sign-in page's frame because it is one decision on one card, reached
 * from outside the dashboard, with nothing of a project around it.
 *
 * Nothing is shown to decide on until the API has checked the request. A
 * request that fails — an unknown client, a callback it never registered, no
 * PKCE — is an error on this page and nothing else: there is no Approve to
 * press, and no Deny either, because the callback may be the thing that
 * failed.
 */
export function ApproveAppPage({ params }: { params: AuthorizeParams }) {
  useDocumentTitle(copy.approveApp.documentTitle)
  const request = useAuthorizeRequest(params)

  return (
    <AuthLayout>
      {request.isPending ? (
        <LoadingState label={copy.approveApp.checking} rows={4} />
      ) : request.isError ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">{copy.approveApp.untitled}</h1>
          <Banner
            tone="error"
            title={isApiError(request.error) ? request.error.message : undefined}
          >
            {problemOf(request.error)}
          </Banner>
        </>
      ) : (
        <ApprovalForm params={params} request={request.data} />
      )}
    </AuthLayout>
  )
}

/**
 * The decision itself, drawn once the request is known to be good — so the
 * boxes start from what the request asked for rather than from nothing.
 */
function ApprovalForm({
  params,
  request,
}: {
  params: AuthorizeParams
  request: AuthorizeRequestView
}) {
  const person = usePerson()
  const approve = useApprove()
  const [ticked, setTicked] = useState<UserScope[]>(request.scopes)
  const [lifetime, setLifetime] = useState<AuthorizeLifetime>(
    request.lifetimes.includes(DEFAULT_LIFETIME) ? DEFAULT_LIFETIME : request.lifetimes[0],
  )
  // Set the moment the browser is sent on, and never cleared: the page stays
  // up until the next one arrives, and neither button may do anything twice.
  const [leaving, setLeaving] = useState(false)
  const id = useId()

  const busy = approve.isPending || leaving

  function toggle(scope: UserScope, on: boolean) {
    setTicked((current) =>
      // Rebuilt in `SCOPES` order, so what is posted never depends on the
      // order the boxes were clicked in.
      SCOPES.filter((each) => (each === scope ? on : current.includes(each))),
    )
  }

  function onApprove() {
    approve.mutate(
      { params, scopes: ticked, expiresIn: lifetime },
      {
        onSuccess: ({ redirectTo }) => {
          setLeaving(true)
          window.location.assign(redirectTo)
        },
      },
    )
  }

  function onDeny() {
    setLeaving(true)
    // `redirect_uri` is present: the API refuses a request without one, and
    // this form is only drawn for a request it accepted.
    window.location.assign(denyUrl(params.redirect_uri ?? '', params.state))
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        {/* Text nodes only, here and everywhere the name appears: it is
            whatever the client registered with. */}
        <h1 className="text-2xl font-semibold tracking-tight break-words">
          {copy.approveApp.title(request.client.name)}
        </h1>
        {/* The host is what a look-alike app cannot fake — a name can say
            "Claude", the callback cannot be claude.ai unless it is — so it is
            set apart from the sentence that carries it. */}
        <p className="text-muted-foreground text-sm">
          {copy.approveApp.sentBackTo}{' '}
          <span className="text-foreground font-mono font-semibold break-all">
            {request.client.redirectHost}
          </span>
          .
        </p>
        {person ? (
          <p className="text-muted-foreground text-sm">
            {copy.approveApp.actingAs(person.name, person.email)}
          </p>
        ) : null}
      </div>

      {approve.isError ? <Banner tone="error">{problemOf(approve.error)}</Banner> : null}

      <FieldSet>
        <FieldLegend variant="label">{copy.approveApp.scopesLegend}</FieldLegend>
        <div className="flex flex-col gap-3">
          {SCOPES.map((scope) => {
            const boxId = `${id}-${scope}`
            const { label, help } = copy.approveApp.scopes[scope]
            return (
              // The label is the scope's name and nothing else, and the
              // sentence is the box's description: a name that swallowed the
              // sentence would read as a paragraph where a choice is expected.
              <div key={scope} className="flex items-start gap-2 text-sm">
                <Checkbox
                  id={boxId}
                  className="mt-0.5"
                  checked={ticked.includes(scope)}
                  aria-describedby={`${boxId}-help`}
                  disabled={busy}
                  onCheckedChange={(checked) => toggle(scope, checked === true)}
                />
                <div>
                  <label htmlFor={boxId} className="font-medium">
                    {label}
                  </label>
                  <p id={`${boxId}-help`} className="text-muted-foreground">
                    {help}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      </FieldSet>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-expires`}>{copy.approveApp.expires}</Label>
        <NativeSelect
          id={`${id}-expires`}
          value={lifetime}
          disabled={busy}
          onChange={(event) => setLifetime(event.target.value as AuthorizeLifetime)}
        >
          {request.lifetimes.map((choice) => (
            <option key={choice} value={choice}>
              {copy.approveApp.lifetimes[choice]}
            </option>
          ))}
        </NativeSelect>
      </div>

      <div className="flex gap-3">
        <Button
          type="button"
          variant="outline"
          className="h-10 flex-1"
          disabled={busy}
          onClick={onDeny}
        >
          {copy.approveApp.deny}
        </Button>
        {/* Off while nothing is ticked: the API refuses an empty grant, and a
            button that can only fail is not one to offer. */}
        <Button
          type="button"
          className="h-10 flex-1"
          disabled={busy || ticked.length === 0}
          onClick={onApprove}
        >
          {approve.isPending ? copy.approveApp.approving : copy.approveApp.approve}
        </Button>
      </div>
    </>
  )
}
