const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { Liquid } = require('liquidjs');
const yaml = require('js-yaml');
const { registerFilters } = require('../scripts/liquid.mjs');

const site = {
  ...yaml.load(readFileSync('src/_data/site.yml', 'utf8')),
  baseurl: '/preview',
  data: { authors: { known: { name: 'Known Author', website: 'https://example.org/author' } } }
};
const liquid = new Liquid({ strictFilters: true });
registerFilters(liquid, site);
const base = {
  layout: 'post', url: '/example/', title: 'Quotes " & Unicode — </script><script>alert(1)</script>',
  description: '<p>A &amp; B\n with markup</p>', date: '2026-11-12T12:00:00-06:00'
};
const render = page => liquid.parseAndRenderSync('{{ page | page_metadata | metadata_json }}', { page });
const metadata = page => JSON.parse(render(page));
const article = data => data.schema['@graph'].find(node => node['@type'] === 'BlogPosting');

test('author variants agree across citations and structured data', () => {
  for (const [author, names] of [
    [null, ['RELCFP']], ['', ['RELCFP']], [[], ['RELCFP']],
    ['known', ['Known Author']], ['Unlisted Author', ['Unlisted Author']],
    [{ name: 'Inline Author', uri: 'https://example.org' }, ['Inline Author']],
    [['known', { name: 'Second Author' }], ['Known Author', 'Second Author']]
  ]) {
    const data = metadata({ ...base, author });
    assert.deepEqual(data.authors.map(a => a.name), names);
    assert.deepEqual(article(data).author.map(a => a.name), names);
    assert.equal(article(data).datePublished, '2026-11-12T18:00:00+00:00');
    assert.ok(!('image' in article(data)));
  }
  const data = metadata(base);
  assert.equal(data.description, 'A & B with markup');
  assert.equal(data.url, 'https://relcfp.com/preview/example/');
  assert.equal(data.authors[0].type, 'Organization');
});

test('metadata remains compact, script-safe and HTML escaped', () => {
  const unsafe = 'An "author" & </script><script>alert(1)</script>';
  const page = { ...base, author: ['known', unsafe] };
  const raw = render(page);
  assert.doesNotMatch(raw, /\n|<\/script>/);
  assert.match(JSON.parse(raw).title, /Quotes " & Unicode —/);
  assert.equal(JSON.parse(raw).authors[1].name, unsafe);
  const html = liquid.parseAndRenderSync(readFileSync('src/_includes/metadata.html', 'utf8'),
    { site, page, metadata: metadata(page) });
  assert.equal(html.match(/<\/script>/g).length, 1);
  assert.equal(html.match(/name="citation_author"/g).length, 2);
  assert.match(html, /An &quot;author&quot; &amp; &lt;\/script&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('source canonicals, localized dates and images retain the curated post identity', () => {
  const data = metadata({ ...base, author: 'known', lang: 'fr-FR', last_modified_at: '2026-11-15T09:00:00Z',
    image: { path: '/cover.png', alt: 'A "cover"' }, canonical_url: 'https://source.example/call/',
    tags: ['religion', 'theology'] });
  const post = article(data);
  assert.equal(post.isBasedOn, 'https://source.example/call/');
  assert.equal(data.canonical, post.isBasedOn);
  assert.equal(post.url, data.url);
  assert.equal(post.author[0].url, 'https://example.org/author');
  assert.equal(post.image, 'https://relcfp.com/preview/cover.png');
  assert.equal(data.image_alt, 'A "cover"');
  assert.equal(post.dateModified, '2026-11-15T09:00:00+00:00');
  assert.equal(post.inLanguage, 'fr-FR');
  assert.deepEqual(post.keywords, ['religion', 'theology']);
});

test('pages have their own type, breadcrumbs and optional fields', () => {
  const data = metadata({ url: '/about/', title: 'About', layout: 'page' });
  assert.ok(data.schema['@graph'].some(node => node['@type'] === 'AboutPage'));
  assert.ok(!data.post && !data.published);
  assert.equal(metadata({ ...base, description: '<p> </p>' }).description, site.description);
  for (const url of ['/', '/404.html']) assert.deepEqual(metadata({ url }).breadcrumbs, []);
});
