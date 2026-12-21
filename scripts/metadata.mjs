export function stripHtml(value) {
  return String(value ?? '').replace(/<script.*?<\/script>|<!--.*?-->|<style.*?<\/style>/gs, '').replace(/<.*?>/gs, '');
}

export const normalize = value => String(value).replace(/[ \n\r\t\f\v]+/g, ' ').replace(/^ | $/g, '');
export const timestamp = value => new Date(value).toISOString().replace(/\.\d+Z$/, '+00:00');

export function relative(site, path) {
  if (path == null || /^(?:[a-z]+:|\/\/)/i.test(path)) return path;
  return site.baseurl + '/' + path.replace(/^\/+/, '');
}

export function absolute(site, path) {
  if (path == null || /^[a-z]+:/i.test(path)) return path;
  return new URL(relative(site, path), site.url).href;
}

export function authors(site, value) {
  const people = [value].flat().filter(item => item != null).map(item => {
    const author = typeof item === 'object' ? item : site.data.authors[item] ?? { name: item };
    return { ...author, type: author.type || 'Person', url: author.url || author.website || author.uri };
  }).filter(person => person.name?.trim());
  return people.length ? people : authors(site, site.author);
}

export function safeJson(value) {
  return JSON.stringify(value).replace(/[<>&]/g, c => '\\u00' + c.charCodeAt(0).toString(16));
}

function plainText(value) {
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return normalize(stripHtml(value).replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-fA-F]+);/g, (_, key) =>
    entities[key] ?? String.fromCodePoint(Number(key.slice(1).replace(/^x/, '0x')))));
}

export function metadata(site, page) {
  const title = plainText(page.title ?? site.title);
  const description = plainText(page.description ?? page.excerpt) || plainText(site.description);
  const people = authors(site, page.author);
  const url = absolute(site, page.url);
  const canonical = absolute(site, page.canonical_url || page.url).replace(/\/index\.html$/, '/');
  const language = page.lang || site.lang;
  const post = page.layout === 'post';
  const published = post && page.date ? timestamp(page.date) : undefined;
  const modified = page.last_modified_at ? timestamp(page.last_modified_at) : undefined;
  const image = absolute(site, page.image?.path ?? page.image);
  const home = absolute(site, '/');
  const publisher = {
    '@type': 'Organization', '@id': home + '#organization', name: site.author.name, url: home,
    sameAs: [site.facebook_url, site.twitter_url, site.bksy_url, 'https://mastodon.social/@relcfp'].filter(Boolean)
  };
  const website = {
    '@type': 'WebSite', '@id': home + '#website', url: home, name: site.title,
    description: site.description.trim(), inLanguage: site.lang, publisher: { '@id': publisher['@id'] }
  };
  const types = { '/about/': 'AboutPage', '/posts/': 'CollectionPage', '/tag/': 'CollectionPage' };
  const webpage = {
    '@type': types[page.url] || 'WebPage', '@id': url + '#webpage', url,
    name: title, description, inLanguage: language, license: 'https://creativecommons.org/licenses/by/4.0/',
    isPartOf: { '@id': website['@id'] }
  };
  const graph = [publisher, website, webpage];
  const breadcrumbs = [];
  if (!['/', '/404.html'].includes(page.url)) {
    breadcrumbs.push({ name: 'Home', url: home });
    if (post) breadcrumbs.push({ name: 'Posts', url: absolute(site, '/posts/') });
    breadcrumbs.push({ name: title, url });
    webpage.breadcrumb = { '@id': url + '#breadcrumbs' };
    graph.push({
      '@type': 'BreadcrumbList', ...webpage.breadcrumb,
      itemListElement: breadcrumbs.map((crumb, index) => ({
        '@type': 'ListItem', position: index + 1, name: crumb.name, item: crumb.url
      }))
    });
  }
  if (post || page.url === '/posts/') {
    const blog = { '@id': absolute(site, '/posts/#blog') };
    graph.push({ '@type': 'Blog', ...blog, url: absolute(site, '/posts/'), name: site.title, publisher: website.publisher });
    webpage.mainEntity = post ? { '@id': url + '#article' } : blog;
    if (post) graph.push({
      '@type': 'BlogPosting', ...webpage.mainEntity, url, headline: title, description, inLanguage: language,
      mainEntityOfPage: { '@id': webpage['@id'] }, isPartOf: blog, publisher: website.publisher,
      author: people.map(person => ({ '@type': person.type, name: person.name, url: absolute(site, person.url) })),
      datePublished: published, dateModified: modified || published, image,
      keywords: page.tags?.length ? page.tags : undefined, isBasedOn: canonical !== url ? canonical : undefined
    });
  }
  return { title, description, authors: people, url, canonical, language, post, published, modified, image,
    image_alt: page.image?.alt || title, breadcrumbs, schema: { '@context': 'https://schema.org', '@graph': graph } };
}
