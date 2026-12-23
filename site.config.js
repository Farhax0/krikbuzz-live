// The public address. On a custom domain, set SITE_URL in Vercel and redeploy:
// canonical links, share previews, robots.txt and the sitemap all follow it.
export const SITE_URL = (process.env.SITE_URL || 'https://krikbuzz-live-pi.vercel.app').replace(/\/+$/, '');

// lastmod is a promise to search engines, so change it only when the page really changes.
export const PAGES = [
  { path: '/', file: 'index.html', lastmod: '2026-12-23' },
  { path: '/run-rate-calculator', file: 'run-rate-calculator/index.html', lastmod: '2026-12-23' },
  { path: '/how-to-play', file: 'how-to-play/index.html', lastmod: '2026-12-23' },
  { path: '/cricket-scoring-terms', file: 'cricket-scoring-terms/index.html', lastmod: '2026-12-23' },
];
