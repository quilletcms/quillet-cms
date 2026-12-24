/**
 * The consumer's half of §4.3, as one string.
 *
 * Served on every `WebhookView` (so the dashboard shows the text the server
 * tested), and run — transpiled, not reimplemented — by `signature.spec.ts`
 * against what `signing.ts` produces. One text: change it here and nowhere
 * else. The webhooks guide on the documentation site quotes it too, and is
 * updated by hand.
 */
export const VERIFY_SNIPPET = `import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyQuilletSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]))
  const t = Number(parts.t)
  if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest()
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex')
      return given.length === expected.length && timingSafeEqual(given, expected)
    })
}
`
