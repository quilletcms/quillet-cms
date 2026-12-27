import { onTestFinished } from 'vitest'
import { server } from './server'

/**
 * Every body sent to `PUT …/access/limits` from here to the end of the test,
 * in order, read off the wire.
 *
 * Read as each request starts, whatever the double then answers, so a test
 * can also see that nothing was sent. The read is asynchronous: an assertion
 * on the last body waits for it.
 */
export function recordLimitBodies(): unknown[] {
  const bodies: unknown[] = []
  const record = ({ request }: { request: Request }) => {
    if (request.method === 'PUT' && new URL(request.url).pathname.endsWith('/access/limits')) {
      void request
        .clone()
        .json()
        .then((body) => bodies.push(body))
    }
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return bodies
}
