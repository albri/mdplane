// Web Push without a library or an account: messages encrypted for one browser (RFC 8291) and
// signed with the server's own key (RFC 8292), then posted to the push service that browser uses.
import { Buffer } from 'node:buffer'
import { createCipheriv, createECDH, type ECDH, hkdfSync, randomBytes } from 'node:crypto'
import type { PushSubscription } from '@mdplane/contract'

const CURVE = 'prime256v1'
// Who a push service should ask about these messages.
const CONTACT = 'https://github.com/albri/mdplane'
const RECORD_SIZE = 4096
// What ends the text of a message's last record.
const LAST_RECORD = '\x02'
const TIMEOUT_MS = 10_000

// The endpoint is a URL the client chose, and the server posts to it. These are the push services
// of Chrome, Firefox, Safari and Edge, and nothing else is ever sent a request.
const SERVICES = [
  /^fcm\.googleapis\.com$/,
  // Chromium itself, and Chrome's beta and developer versions.
  /^jmt17\.google\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.push\.apple\.com$/,
  /\.notify\.windows\.com$/,
]

export function isPushService(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false
  const { protocol, host, username, password } = new URL(endpoint)
  // `host` carries any port, so one that isn't 443 never matches.
  return protocol === 'https:' && !username && !password && SERVICES.some((s) => s.test(host))
}

const base64url = (bytes: Buffer | string) => Buffer.from(bytes).toString('base64url')

function keyPair(privateKey: string): ECDH {
  const bytes = Buffer.from(privateKey, 'base64url')
  // The runtime takes a key of any length.
  if (bytes.length !== 32) throw new Error('A P-256 private key is 32 bytes')
  const pair = createECDH(CURVE)
  pair.setPrivateKey(bytes)
  return pair
}

// The public half of the server's key, which a browser subscribes with. Null turns push off, which
// is all that a missing or mistyped key does.
export function pushKey({ VAPID_KEY }: Env): string | null {
  if (!VAPID_KEY) return null
  try {
    return base64url(keyPair(VAPID_KEY).getPublicKey())
  } catch {
    console.error("VAPID_KEY isn't a P-256 private key, so push is off")
    return null
  }
}

const hkdf = (secret: Buffer, salt: Buffer, info: Buffer, length: number) =>
  Buffer.from(hkdfSync('sha256', secret, salt, info, length))

// The whole message is one record, so it needs no sequence numbers. The salt and the key pair are
// new for each message; only the test of the RFC's own example passes them in.
export function encrypt(
  text: string,
  keys: PushSubscription['keys'],
  salt = randomBytes(16),
  sender?: string,
): Buffer {
  const local = sender ? keyPair(sender) : createECDH(CURVE)
  if (!sender) local.generateKeys()
  const from = local.getPublicKey()
  const to = Buffer.from(keys.p256dh, 'base64url')
  const secret = hkdf(
    local.computeSecret(to),
    Buffer.from(keys.auth, 'base64url'),
    Buffer.concat([Buffer.from('WebPush: info\0'), to, from]),
    32,
  )
  const key = hkdf(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  const cipher = createCipheriv('aes-128-gcm', key, nonce)
  const size = Buffer.alloc(4)
  size.writeUInt32BE(RECORD_SIZE)
  return Buffer.concat([
    salt,
    size,
    Buffer.from([from.length]),
    from,
    cipher.update(Buffer.from(`${text}${LAST_RECORD}`)),
    cipher.final(),
    cipher.getAuthTag(),
  ])
}

// Whether a subscription's key is a point on the curve. Its pattern says only how long it is.
export function isUsable({ keys }: PushSubscription): boolean {
  try {
    encrypt('', keys)
    return true
  } catch {
    return false
  }
}

async function authorization(endpoint: string, privateKey: string): Promise<string> {
  const pair = keyPair(privateKey)
  const point = pair.getPublicKey()
  const token = [
    { typ: 'JWT', alg: 'ES256' },
    {
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
      sub: CONTACT,
    },
  ]
    .map((part) => base64url(JSON.stringify(part)))
    .join('.')
  // Web Crypto signs in the form a JWT takes.
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      // Decoded and encoded again, in case the secret was saved with a line break.
      d: base64url(Buffer.from(privateKey, 'base64url')),
      x: base64url(point.subarray(1, 33)),
      y: base64url(point.subarray(33)),
    },
    algorithm,
    false,
    ['sign'],
  )
  const signature = Buffer.from(await crypto.subtle.sign(algorithm, key, Buffer.from(token)))
  return `vapid t=${token}.${base64url(signature)}, k=${base64url(point)}`
}

// Apple says why it refused a message, in a word that names nobody.
const REASON = /"reason":\s*"(\w{1,64})"/

// Posts one message, which the push service keeps for `ttl` seconds if the browser is away. It's
// gone once the browser has dropped the subscription. Any other failure loses the message: the
// workspace itself still says what happened.
export async function deliver(
  { endpoint, keys }: PushSubscription,
  text: string,
  ttl: number,
  privateKey: string,
): Promise<'sent' | 'lost' | 'gone'> {
  const request: RequestInit = {
    method: 'POST',
    headers: {
      Authorization: await authorization(endpoint, privateKey),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
    },
    body: encrypt(text, keys),
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }
  try {
    const response = await fetch(endpoint, request)
    if (response.ok) {
      await response.body?.cancel()
      return 'sent'
    }
    const [, reason] = REASON.exec(await response.text()) ?? []
    if (response.status === 404 || response.status === 410) return 'gone'
    // An endpoint is private to its browser, so the log says only which service refused, and why.
    const { host } = new URL(endpoint)
    console.error(`${host} answered a push with ${response.status}${reason ? ` ${reason}` : ''}`)
    return 'lost'
  } catch {
    console.error(`${new URL(endpoint).host} didn't take a push`)
    return 'lost'
  }
}
