// Secrets, which wrangler.jsonc doesn't hold, so `wrangler types` leaves them out.
declare namespace Cloudflare {
  interface Env {
    // The private half of the P-256 key that signs push messages, base64url. Without it, push is off.
    VAPID_KEY?: string
  }
}
interface Env extends Cloudflare.Env {}
