/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

interface Env {
  /** Shared production D1 (typixnode-orders). */
  DB: D1Database;
  /** Main site base URL, for linking static product images. */
  PUBLIC_SITE_URL: string;
  ASSETS: Fetcher;
}

type Runtime = import('@astrojs/cloudflare').Runtime<Env>;
declare namespace App {
  interface Locals extends Runtime {}
}
