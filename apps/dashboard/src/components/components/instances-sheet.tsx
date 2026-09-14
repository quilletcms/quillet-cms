import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { InstancesList } from './instances-list'

interface InstancesSheetProps {
  slug: string
  /** The environment the instances live in. */
  env: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  /** The component, as the API knows it. */
  name: string
  /** The component, as the library calls it on screen. */
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * The instances list, as a sheet over the library.
 *
 * A frame and nothing else: the list is `InstancesList`, which a panel on the
 * component's own page draws too. What is here is the header and the sheet.
 */
export function InstancesSheet({
  slug,
  env,
  urlEnv,
  name,
  label,
  open,
  onOpenChange,
}: InstancesSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Instances of {label}</SheetTitle>
          <SheetDescription>
            Every document this component is in force for, and whether it still matches.
          </SheetDescription>
        </SheetHeader>
        {/* Mounted with the sheet, so the check runs when somebody opens it. */}
        {open ? <InstancesList slug={slug} env={env} urlEnv={urlEnv} name={name} /> : null}
      </SheetContent>
    </Sheet>
  )
}
