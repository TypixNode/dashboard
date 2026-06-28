import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// TypixNode admin dashboard — SSR on Cloudflare Workers, shares the main site's
// D1 database (typixnode-orders) to read/write products + orders.
// Access to dash.typixnode.com is gated by Cloudflare Zero Trust (configured in
// the Cloudflare dashboard, not in code).
export default defineConfig({
  output: 'server',
  // CSRF origin-check on: the dashboard only takes same-origin POSTs (its own
  // forms). No external webhooks hit it.
  security: { checkOrigin: true },
  adapter: cloudflare({
    platformProxy: { enabled: true },
  }),
});
