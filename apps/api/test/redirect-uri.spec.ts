import { redirectHostOf, redirectUriProblem } from '../src/auth/oauth-server/redirect-uri'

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
    // The one spelling that is not the parser's own: a bare origin, which the
    // parser writes with the root path's slash.
    'https://claude.ai',
    'https://claude.ai/',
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
    // Strings the parser reads as some other address than the one written. A
    // person reading the first sees claude.ai; the browser goes to evil.com.
    'https://evil.com\\@claude.ai/cb',
    'https:claude.ai',
    'http://2130706433/cb',
    'http://①②⑦.0.0.1/',
    'HTTPS://claude.ai/cb',
    'https://Claude.ai/cb',
    'https://claude.ai:443/cb',
    'https://claude.ai/a/../cb',
    'https://claude.ai?code=1',
  ])('refuses %s', (uri) => expect(redirectUriProblem(uri)).toEqual(expect.any(String)))
})

/**
 * The host the approval page names beside the client's name (design §5.3).
 *
 * The name is whatever the client registered; where the code goes is the one
 * thing about it that is checked, so it is the anchor a person reads to decide
 * whether `Claude` is Claude. For an app's own scheme there is no host a
 * browser goes to — the operating system hands the URI to whichever app claimed
 * the scheme — so the scheme is what is shown, never a host-looking part after it.
 */
describe('redirectHostOf', () => {
  it.each([
    ['https://claude.ai/api/mcp/auth_callback', 'claude.ai'],
    ['https://claude.ai', 'claude.ai'],
    ['http://127.0.0.1:6274/oauth/callback', '127.0.0.1'],
    ['http://localhost:3334/cb', 'localhost'],
    ['http://[::1]:8080/cb', '[::1]'],
    ['com.example.app:/oauth', 'com.example.app'],
    ['com.evil.app://claude.ai/cb', 'com.evil.app'],
  ])('shows %s as %s', (uri, host) => expect(redirectHostOf(uri)).toBe(host))
})
