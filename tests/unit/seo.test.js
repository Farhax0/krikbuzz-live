import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { PAGES } from '../../site.config.js';
import { ballsFrom, describeChase } from '../../src/runRate.js';

test('calculator: overs are balls, not decimals', () => {
  assert.equal(ballsFrom('12.3'), 75);
  assert.equal(ballsFrom('20'), 120);
  assert.equal(ballsFrom('12.7'), null);
  assert.equal(ballsFrom('abc'), null);
});

test('calculator: worked example, finished chases and bad input', () => {
  const base = { runs: '96', overs: '12.3', target: '171', total: '20' };
  const expected = 'Current run rate 7.68. Needs 75 runs from 45 balls, a required run rate of 10.00.';
  assert.equal(describeChase(base), expected);
  assert.ok(fs.readFileSync('run-rate-calculator/index.html', 'utf8').includes(expected), 'the page shows the same example');
  assert.equal(describeChase({ ...base, target: '' }), 'Current run rate 7.68.');
  assert.match(describeChase({ ...base, runs: '171' }), /Target reached/);
  assert.match(describeChase({ ...base, overs: '20' }), /No balls are left/);
  assert.match(describeChase({ ...base, overs: '0' }), /at least one ball/);
  assert.match(describeChase({ ...base, runs: '-4' }), /whole number/);
});

test('every page has its own title, description, canonical, one H1 and valid structured data', () => {
  const titles = new Set();
  for (const { file, path } of PAGES) {
    const html = fs.readFileSync(file, 'utf8');
    const title = /<title>(.+)<\/title>/.exec(html)[1];
    const description = /name="description" content="([^"]+)"/.exec(html)[1];
    titles.add(title);
    assert.ok(title.length <= 65, `${file} title is ${title.length}`);
    assert.ok(description.length >= 100 && description.length <= 165, `${file} description is ${description.length}`);
    assert.ok(html.includes(`rel="canonical" href="{{SITE_URL}}${path}"`), file);
    // The home page's H1 is rendered by the app.
    assert.equal((html.match(/<h1/g) ?? []).length, path === '/' ? 0 : 1, file);
    JSON.parse(/ld\+json">([\s\S]+?)<\/script>/.exec(html)[1]);
    for (const [, href] of html.matchAll(/<a [^>]*href="(\/[^"]*)"/g)) assert.ok(PAGES.some((p) => p.path === href), `${file} links to ${href}`);
  }
  assert.equal(titles.size, PAGES.length);
});
