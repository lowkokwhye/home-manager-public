import { createApp } from '../server/app.js';
import { createPostgresDatabase } from '../server/postgres.js';

export const config = { api: { bodyParser: false } };
// Vercel can pass either the original request URL or the internal rewrite URL.
export function apiRequestUrl(raw) {
  const url = new URL(raw, 'http://home-manager.invalid');
  const route = url.pathname === '/api/router' ? url.searchParams.get('__hm_route') : null;
  if (url.pathname === '/api/router') {
    if (!route || !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/?$/.test(route)) return null;
    url.pathname = '/api/' + route;
  }
  if (!url.pathname.startsWith('/api/')) return null;
  url.searchParams.delete('__hm_route');
  return url.pathname + url.search;
}

let app;
export default function handler(req, res) {
  const requestUrl = apiRequestUrl(req.url || '/');
  if (!requestUrl) return res.status(404).json({ error: 'Not found' });
  req.url = requestUrl;
  if (!app) {
    const deploymentHost = process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL;
    if (!process.env.APP_PUBLIC_URL && deploymentHost) {
      process.env.APP_PUBLIC_URL = 'https://' + deploymentHost;
    }
    if (!process.env.APP_PUBLIC_URL || !process.env.BLOB_READ_WRITE_TOKEN || !process.env.DATABASE_URL) {
      return res.status(503).json({ error: 'Staging services are not configured' });
    }
    app = createApp(createPostgresDatabase(), { serverless: true });
  }
  return app(req, res);
}
