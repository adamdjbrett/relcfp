import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { Liquid } from 'liquidjs';
import yaml from 'js-yaml';
import { registerFilters } from './scripts/liquid.mjs';
import { absolute } from './scripts/metadata.mjs';

process.env.TZ = 'UTC';

function frontMatter(source, { filePath }) {
  const fields = yaml.load(source, { json: true }) || {};
  // Layout settings belong to the layout, not to the post's page object.
  if (filePath.includes('/_layouts/')) return fields;
  // Old posts use pagination as a boolean, not an Eleventy pagination config.
  const { date, pagination, ...page } = fields;
  const data = { page };
  if (fields.layout) data.layout = fields.layout;
  if (fields.permalink) data.permalink = fields.permalink;
  if (pagination && typeof pagination === 'object') data.pagination = pagination;
  // Four early timestamps have a redundant "-01" following the calendar date.
  if (date)
    data.date =
      typeof date === 'string' ? new Date(date.replace(/^(\d{4}-\d\d-\d\d)-01T/, '$1T')) : date;
  return data;
}

const list = (value) => (Array.isArray(value) ? value : value ? value.split(/\s+/) : []);
const neighbor = (page) => page && { url: page.url, title: page.title, date: page.date };

function redirects(collection) {
  return collection
    .getFilteredByGlob('src/_posts/*.md')
    .flatMap(({ data: { page } }) =>
      list(page.redirect_from).map((path) => ({ path, url: page.url })),
    );
}

function postDefaults(data) {
  const page = data.page;
  if (!page.inputPath.includes('/_posts/')) return;
  if (page.published === false || page.date > new Date()) return false;
  const name = basename(page.inputPath, '.md');
  if (!/^\d{4}-\d{2}-\d{2}-.+/.test(name)) throw new Error('Expected YYYY-MM-DD-title.md: ' + name);
  const slug = name.slice(11).replace(/[^\p{M}\p{L}\p{Nd}._~!$&'()+,;=@-]+/gu, '-');
  const date = page.date.toISOString().slice(0, 10).replaceAll('-', '/');
  page.categories = list(page.categories || page.category);
  page.tags = list(page.tags);
  data.permalink ??=
    '/' + [...page.categories.map((c) => c.toLowerCase()), date, slug].join('/') + '/';
  page.layout = data.layout ??= 'post';
}

function ruby(script, args = [], input) {
  return execFileSync('bundle', ['exec', 'ruby', 'scripts/' + script + '.rb', ...args], {
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

async function renderMarkdown(items, liquid, posts) {
  const sources = [];
  for (const { data, rawInput } of items) {
    const body = await liquid.parseAndRender(rawInput, data);
    sources.push(body);
    if (data.page.layout === 'post' && data.page.excerpt == null) {
      const [lead, ...rest] = body.replace(/^\n+/, '').split('\n\n');
      const refs = rest.join('\n\n').match(/^ {0,3}\[[^\]]+\]:.+$/gm) || [];
      sources.push([lead, ...refs].join('\n\n'));
    }
  }
  const { html, atom } = JSON.parse(
    ruby(
      'markdown',
      [],
      JSON.stringify({
        sources,
        dates: posts.map((post) => post.date),
      }),
    ),
  );
  let index = 0;
  for (const {
    data: { page },
  } of items) {
    page.content = html[index++];
    if (page.layout === 'post') page.excerpt ??= html[index++];
  }
  return atom.map((index) => posts[index]);
}

export default function (config) {
  const site = {};
  const liquid = new Liquid({ root: 'src/_includes', jekyllInclude: true, strictFilters: true });
  registerFilters(liquid, site);
  config.setLibrary('liquid', liquid);
  config.setFrontMatterParsingOptions({ engines: { yaml: frontMatter } });
  // Feed and DevTools JSON files have Liquid front matter and are templates.
  config.setDataFileSuffixes(['.11tydata']);
  config.addDataExtension('yml', (source) => yaml.load(source));
  config.addWatchTarget('src/_includes/');
  config.addWatchTarget('scripts/*.rb');
  config.addPreprocessor('stylesheet', 'css', (data) => {
    data.permalink ??= '/' + relative('src', data.page.inputPath);
  });
  config.addPreprocessor('post defaults', 'md', postDefaults);

  // Excerpts and the Atom feed need rendered Markdown before the layouts run.
  config.setLibrary('md', { render: (_, data) => data.page.content });
  config.addCollection('posts', async (collection) => {
    const items = collection.getAll();
    const { site: settings, authors, navigation, feed, contributors, bots, xmit } = items[0].data;
    Object.assign(site, settings, {
      time: new Date(),
      data: { authors, navigation, feed, contributors, bots, xmit },
    });
    for (const item of items) item.data.site = site;
    const posts = collection
      .getFilteredByGlob('src/_posts/*.md')
      .reverse()
      .map((item) => item.data.page);
    site.posts = posts;
    site.atom = await renderMarkdown(
      items.filter((item) => item.inputPath.endsWith('.md')),
      liquid,
      posts,
    );
    const tags = new Map();
    for (const [index, post] of posts.entries()) {
      post.previous = neighbor(posts[index + 1]);
      post.next = neighbor(posts[index - 1]);
      for (const tag of post.tags) {
        if (!tags.has(tag)) tags.set(tag, []);
        tags.get(tag).push(post);
      }
    }
    site.redirects = Object.fromEntries(
      redirects(collection).map(({ path, url }) => [path, absolute(site, url)]),
    );
    site.tags = [...tags];
    site.pages = items
      .filter(
        (item) =>
          item.data.layout &&
          item.data.layout !== 'post' &&
          item.url !== '/404.html' &&
          item.data.page.sitemap !== false,
      )
      .sort((a, b) => a.inputPath.localeCompare(b.inputPath))
      .map((item) => item.url);
    site.pdfs = readdirSync('src/assets/pdfs')
      .filter((file) => file.endsWith('.pdf'))
      .sort()
      .map((file) => ({
        url: '/assets/pdfs/' + file,
        date: statSync('src/assets/pdfs/' + file).mtime,
      }));
    return posts;
  });

  config.addCollection('redirects', redirects);

  config.on('eleventy.after', ({ dir }) => {
    const files = ['firehose.xml', site.feed.path, 'feed.xml'].map((path) =>
      join(dir.output, path),
    );
    ruby('firehose', [...files, site.author.name]);
  });
  config.addPassthroughCopy({ 'src/assets/favicon.ico': 'favicon.ico' });
  for (const path of ['assets/images', 'assets/js', 'assets/pdfs']) {
    config.addPassthroughCopy('src/' + path);
  }
  const extra = ['css', 'xml', 'rss', 'json', 'txt'];
  for (const extension of extra) config.addExtension(extension, { key: 'liquid' });
  return {
    dir: {
      input: 'src',
      output: '_site',
      layouts: '_layouts',
      includes: '_includes',
      data: '_data',
    },
    templateFormats: ['html', 'liquid', 'md', ...extra],
    markdownTemplateEngine: false,
    htmlTemplateEngine: 'liquid',
  };
}
