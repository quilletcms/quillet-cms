import { z } from 'zod'

// `z.email()` is the zod 4 spelling. Twelve characters rather than a character
// -class rule: length is what actually resists guessing, and rules about
// symbols only push people towards "Passw0rd!".
export const passwordRule = z.string().min(12, 'Use at least 12 characters.')

/**
 * What an account is made of, wherever one is made: the register route and the
 * operator's `user create` command. One declaration, so an account the command
 * makes is held to exactly the rules a sign-up is, and the two cannot drift.
 */
export const accountSchema = z.object({
  email: z.email('Enter a valid email address.'),
  password: passwordRule,
  name: z.string().trim().min(1, 'Enter your name.'),
})
