import { redirectUriProblem } from '../src/auth/oauth-server/redirect-uri'

/**
 * Which redirect URIs a client may register (design §5.2).
 *
 * The redirect URI is where an authorization code is delivered, so it is the
 * one value in the flow an attacker most wants to choose. What is allowed is
 * what every known client needs and nothing more: https anywhere, plain http
 * only back to the machine the client runs on (RFC 8252 loopback), and an app's
 * own reverse-DNS scheme.
 */
describe('redirectUriProblem', () => {
  it.each([
    'https://claude.ai/api/mcp/auth_callback',
    'http://localhost:3334/cb',
    'http://127.0.0.1:8080/',
    'http://[::1]:9999/callback',
    'http://localhost/cb',
    'com.example.app:/oauth',
    'com.example.app://callback',
  ])('accepts %s', (uri) => expect(redirectUriProblem(uri)).toBeNull())

  it.each([
    'http://example.com/cb',
    'javascript:alert(1)',
    'https://a.example/cb#frag',
    'https://a.example/cb#',
    'not a url',
    'data:text/html,x',
    'file:///etc/passwd',
    'myapp:/callback',
    'http://localhost.evil.example/cb',
    'http://127.0.0.2/cb',
    '',
    // The URL parser drops these before it parses, so the string stored is not
    // the address a browser would go to: `https://claude.ai/c\tb` is `/cb`.
    'https://claude.ai/c\tb',
    ' https://claude.ai/cb',
    'https://claude.ai/cb\n',
  ])('refuses %s', (uri) => expect(redirectUriProblem(uri)).toEqual(expect.any(String)))
})
