import { createFileRoute } from '@tanstack/react-router'
import { PasswordPanel } from '@/components/account/password-panel'

export const Route = createFileRoute('/_app/account/password')({
  component: PasswordSection,
})

/** The person's password, as the settings row that changes it. */
function PasswordSection() {
  return (
    <div>
      <PasswordPanel />
    </div>
  )
}
