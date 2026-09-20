import {
  checkWebhookUrl,
  ENTER_URL,
  HTTP_OR_HTTPS,
  HTTPS_ONLY,
  isBlockedAddress,
  isLocalhostName,
  NO_USERINFO,
  PRIVATE_ADDRESS,
  URL_TOO_LONG,
} from '../src/webhooks/egress-guard'

describe('isBlockedAddress', () => {
  const blocked = [
    '0.0.0.0',
    '0.255.255.255',
    '10.0.0.1',
    '10.255.255.255',
    '100.64.0.1',
    '100.127.255.255',
    '127.0.0.1',
    '127.255.255.255',
    '169.254.1.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.19.255.255',
    '224.0.0.1',
    '239.255.255.255',
    '240.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fdff::1',
    'fe80::1',
    'febf::1',
    '::ffff:10.0.0.1',
    '::ffff:127.0.0.1',
    '::ffff:a00:1',
    '64:ff9b::10.0.0.1',
    '64:ff9b::a00:1',
    'fe80::1%eth0',
    // IPv4-compatible: `::a.b.c.d`, which is `::7f00:1` written the other way.
    '::7f00:1',
    '::127.0.0.1',
    // IPv4-translated: `::ffff:0:a.b.c.d`.
    '::ffff:0:169.254.169.254',
    // 6to4: the 32 bits after `2002:` are the address the tunnel speaks for.
    '2002:7f00:1::',
    '2002:a00:1::1',
  ]
  const allowed = [
    '1.1.1.1',
    '8.8.8.8',
    '93.184.216.34',
    '100.63.255.255',
    '100.128.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.0.1.1',
    '192.167.255.255',
    '192.169.0.0',
    '198.17.255.255',
    '198.20.0.0',
    '223.255.255.255',
    '2606:4700:4700::1111',
    '2001:db8::1',
    '::ffff:93.184.216.34',
    '64:ff9b::5db8:d822',
    'fbff::1',
    'fec0::1',
    // A 6to4 address for a public embed is a public address.
    '2002:5db8:d822::1',
    // Neighbours of the 6to4 prefix, which is exactly 2002::/16.
    '2001:db8:7f00:1::',
    '2003:7f00:1::',
  ]

  it.each(blocked)('refuses %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true)
  })

  it.each(allowed)('allows %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false)
  })

  it('refuses what it cannot classify', () => {
    expect(isBlockedAddress('not an address')).toBe(true)
    expect(isBlockedAddress('')).toBe(true)
  })
})

describe('isLocalhostName', () => {
  it('names localhost and everything under it, without a lookup', () => {
    expect(isLocalhostName('localhost')).toBe(true)
    expect(isLocalhostName('LOCALHOST')).toBe(true)
    expect(isLocalhostName('api.localhost')).toBe(true)
    expect(isLocalhostName('localhost.')).toBe(true)
    expect(isLocalhostName('localhost.example.com')).toBe(false)
    expect(isLocalhostName('notlocalhost')).toBe(false)
  })
})

describe('checkWebhookUrl', () => {
  const strict = { allowHttp: false, allowPrivateNetworks: false }
  const sentence = (raw: string, options = strict) => {
    const check = checkWebhookUrl(raw, options)
    return check.ok ? null : check.sentence
  }

  it('accepts an https URL with a path, a query and any port', () => {
    const check = checkWebhookUrl('https://www.example.com:8443/api/quillet?token=abc', strict)
    expect(check.ok).toBe(true)
    if (check.ok) {
      expect(check.host).toBe('www.example.com')
      expect(check.url.href).toBe('https://www.example.com:8443/api/quillet?token=abc')
    }
  })

  it('refuses an empty, over-long or unparseable URL', () => {
    expect(sentence('')).toBe(ENTER_URL)
    expect(sentence('   ')).toBe(ENTER_URL)
    expect(sentence(`https://example.com/${'a'.repeat(2048)}`)).toBe(URL_TOO_LONG)
    expect(sentence('not a url')).toBe(HTTPS_ONLY)
    expect(sentence('https://')).toBe(HTTPS_ONLY)
  })

  it('refuses every scheme but https, and http only when allowed — and says which', () => {
    expect(sentence('http://example.com/hook')).toBe(HTTPS_ONLY)
    expect(sentence('ftp://example.com/hook')).toBe(HTTPS_ONLY)
    expect(sentence('file:///etc/passwd')).toBe(HTTPS_ONLY)
    expect(sentence('javascript:alert(1)')).toBe(HTTPS_ONLY)
    expect(sentence('ftp://example.com/hook', { ...strict, allowHttp: true })).toBe(HTTP_OR_HTTPS)
    expect(sentence('http://example.com/hook', { ...strict, allowHttp: true })).toBeNull()
  })

  it('refuses userinfo', () => {
    expect(sentence('https://user:pass@example.com/hook')).toBe(NO_USERINFO)
    expect(sentence('https://user@example.com/hook')).toBe(NO_USERINFO)
  })

  it('refuses a literal private address and localhost, unless private networks are allowed', () => {
    expect(sentence('https://10.0.0.1/hook')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://[::1]/hook')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://[::ffff:127.0.0.1]/hook')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://169.254.169.254/latest/meta-data')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://localhost/hook')).toBe(PRIVATE_ADDRESS)
    expect(sentence('https://api.localhost/hook')).toBe(PRIVATE_ADDRESS)
    const lifted = { allowHttp: true, allowPrivateNetworks: true }
    expect(sentence('http://127.0.0.1:4000/hook', lifted)).toBeNull()
    expect(sentence('http://localhost:4000/hook', lifted)).toBeNull()
    // Lifting the address rule does not lift the scheme rule.
    expect(
      sentence('http://127.0.0.1:4000/hook', { allowHttp: false, allowPrivateNetworks: true }),
    ).toBe(HTTPS_ONLY)
  })

  it('reports the host without IPv6 brackets', () => {
    const check = checkWebhookUrl('https://[2001:db8::1]/hook', strict)
    expect(check.ok && check.host).toBe('2001:db8::1')
  })
})
