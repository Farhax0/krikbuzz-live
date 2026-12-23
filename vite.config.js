import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { PAGES, SITE_URL } from './site.config.js';

const api = 'http://localhost:3000';

const seo = {
  name: 'seo',
  transformIndexHtml: (html) => html.replaceAll('{{SITE_URL}}', SITE_URL),
  generateBundle() {
    const urls = PAGES.map((p) => `  <url><loc>${SITE_URL}${p.path}</loc><lastmod>${p.lastmod}</lastmod></url>`).join('\n');
    this.emitFile({
      type: 'asset', fileName: 'sitemap.xml',
      source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    });
    // /api stays crawlable because Google needs it to render the live score; it is marked noindex instead.
    this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n` });
  },
};

export default defineConfig({
  plugins: [react(), seo],
  build: { rollupOptions: { input: PAGES.map((p) => path.resolve(import.meta.dirname, p.file)) } },
  server: { proxy: { '/api': api, '/ws': { target: api, ws: true } } },
});
