import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      // The tests make more workspaces than a day allows, so the daily limit is only on in the test
      // about it. The push key is the example in RFC 8291. Leases are as long as in production, so
      // that a slow machine can't end a claim in the middle of a test. A test about expiry makes the
      // workspace older with `age`, or shortens the lease with `withVars`.
      miniflare: {
        bindings: {
          CREATE_DAILY_LIMIT: '0',
          VAPID_KEY: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
        },
      },
    }),
  ],
})
