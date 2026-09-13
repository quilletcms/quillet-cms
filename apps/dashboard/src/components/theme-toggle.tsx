import { Monitor, Moon, Sun } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { themeLabels, useThemeChoice, type ThemeChoice } from '@/lib/theme'

const ICONS: Record<ThemeChoice, typeof Sun> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
}

const ORDER: ThemeChoice[] = ['light', 'dark', 'system']

/**
 * Light, dark or the machine's own setting.
 *
 * Three explicit choices rather than a two-state switch, because "follow my
 * system" is a different answer from "always light" and a toggle cannot say
 * it — a person whose laptop turns dark in the evening wants the dashboard to
 * follow, and a person who reads in a bright room wants it not to.
 *
 * The trigger shows the choice that is in force rather than the one a press
 * would move to: the button is a statement about the current state, and an icon
 * that shows the opposite is the oldest ambiguity in this control. The menu is
 * where the alternatives are, and the radio group is what says which one is on.
 */
export function ThemeToggle() {
  const [choice, choose] = useThemeChoice()
  const Icon = ICONS[choice]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Theme: ${themeLabels[choice]}`}>
          <Icon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={choice}
          onValueChange={(next) => choose(next as ThemeChoice)}
        >
          {ORDER.map((option) => {
            const OptionIcon = ICONS[option]
            return (
              <DropdownMenuRadioItem key={option} value={option}>
                <OptionIcon aria-hidden="true" className="size-4" />
                {themeLabels[option]}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
