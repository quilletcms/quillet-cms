import { useId, useState, type ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/**
 * An `Input` for a password, with a button inside its right edge that shows
 * what was typed (spec §4.5).
 *
 * A drop-in for `<Input type="password" {...field} />`: the id `Field` hands
 * down stays on the `<input>`, so the label still names the input and not the
 * wrapper, and `ref` rides through with the rest so react-hook-form can focus
 * the field it refuses. `type` is this component's to decide, so a caller's is
 * overridden.
 *
 * The toggle is named "Show" / "Hide" and never anything with "password" in
 * it: the browser suite finds this field with `getByLabel('Password')`, a
 * substring match, and a button called "Show password" would be a second hit.
 */
export function PasswordInput({ className, id, disabled, ...props }: ComponentProps<typeof Input>) {
  const fallbackId = useId()
  const inputId = id ?? fallbackId
  const [visible, setVisible] = useState(false)

  return (
    <div className="relative">
      <Input
        {...props}
        id={inputId}
        disabled={disabled}
        type={visible ? 'text' : 'password'}
        className={cn('pr-9', className)}
      />
      {/* Centred with `my-auto` rather than a translate: the button nudges
          itself down a pixel while pressed with a transform, and the two
          would fight. `type="button"` because a button in a form submits it
          otherwise, and showing a password is not a reason to sign in. */}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={visible ? 'Hide' : 'Show'}
        aria-pressed={visible}
        aria-controls={inputId}
        disabled={disabled}
        onClick={() => setVisible((shown) => !shown)}
        className="absolute inset-y-0 right-1 my-auto text-muted-foreground"
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </Button>
    </div>
  )
}
