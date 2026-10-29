import { Link } from '@tanstack/react-router'
import { EXACT_SECTION, SECTION_LINK } from '@/components/shell/section-link'
import { Panel, PANEL_NARROW, PanelSheet } from '@/components/shell/shell-panel'
import { useMediaQuery } from '@/lib/use-media-query'
import { copy } from '@/lib/copy'

/**
 * The sections of the Account page, as the list in its panel: one entry per
 * section, each at its own address, drawn the way a project's settings
 * sections are (dashboard redesign §3.3, §5.7).
 *
 * A list rather than one long page because more is coming, and each section
 * is read at a different time for a different reason — a token is minted when
 * something new deploys, an app is connected once and cut off when a laptop
 * goes missing, a password changed once in a long while.
 */
function AccountSections() {
  return (
    <nav aria-label="Account sections">
      <ul className="flex flex-col gap-0.5">
        <li>
          <Link to="/account/tokens" activeOptions={EXACT_SECTION} className={SECTION_LINK}>
            Tokens
          </Link>
        </li>
        <li>
          <Link to="/account/connected-apps" activeOptions={EXACT_SECTION} className={SECTION_LINK}>
            {copy.connectedApps}
          </Link>
        </li>
        <li>
          <Link to="/account/password" activeOptions={EXACT_SECTION} className={SECTION_LINK}>
            Password
          </Link>
        </li>
      </ul>
    </nav>
  )
}

/**
 * The panel beside the Account page, titled after it, with the sections in
 * it. Absent in a narrow window, where `AccountPanelToggle` draws the same
 * list as a sheet instead.
 */
export function AccountPanel() {
  const narrow = useMediaQuery(PANEL_NARROW)
  if (narrow) return null
  return (
    <Panel label={copy.account} title={copy.account}>
      <AccountSections />
    </Panel>
  )
}

/**
 * The same sections in a window too narrow to keep the panel beside the
 * page: "Show Account" above the page header, opening them as a sheet that
 * closes once a section has been chosen (spec §3.6).
 */
export function AccountPanelToggle() {
  const narrow = useMediaQuery(PANEL_NARROW)
  if (!narrow) return null
  return (
    <div className="flex">
      <PanelSheet label={copy.account} title={copy.account} trigger={`Show ${copy.account}`}>
        <AccountSections />
      </PanelSheet>
    </div>
  )
}
