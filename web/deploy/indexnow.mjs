// Tells IndexNow engines (Bing and others) that the site's public pages changed: POSTs the sitemap's URLs to
// https://api.indexnow.org/indexnow. Public data only (the URLs and the public key, web/<key>.txt). Never fails a deploy.
//   node web/deploy/indexnow.mjs [--dry-run]     --dry-run prints the body and sends nothing
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const HOST = 'cm0102.app';
export const KEY = 'f5629c1e572cdacc7d65b4e47184948b';
export function body(sitemapXml) {
  const urlList = [...sitemapXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
  return { host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const b = body(readFileSync(new URL('../sitemap.xml', import.meta.url), 'utf8'));
  if (process.argv.includes('--dry-run')) console.log(JSON.stringify(b, null, 2));
  else {
    try {
      const r = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(b), signal: AbortSignal.timeout(20000) });
      console.log(`indexnow: ${r.status} ${r.statusText} (${b.urlList.length} urls)`);
      if (r.status >= 300) console.error('indexnow: warning, not accepted (the deploy is not affected)');
    } catch (e) { console.error(`indexnow: warning, ${e.message} (the deploy is not affected)`); }
  }
}
