"""Check the production output after npm run build; uses only Python's standard library."""
import json
import re
import xml.etree.ElementTree as ET
from datetime import datetime
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.elements = []
        self.generators = []
        self.json_ld = []
        self.in_head = False
        self.script = None
        self.entries = []
        self.entry = None
        self.feed(path.read_text())

    def handle_starttag(self, tag, attrs):
        assert len(attrs) == len(dict(attrs)), ('Duplicate HTML attribute', tag, attrs)
        self.elements.append((tag, dict(attrs)))
        classes = set(dict(attrs).get('class', '').split())
        if tag == 'article' and 'h-entry' in classes:
            self.entry = set()
            self.entries.append(self.entry)
        if self.entry is not None:
            self.entry.update(classes)
        if tag == 'head':
            self.in_head = True
        if tag == 'meta' and dict(attrs).get('name') == 'generator':
            assert self.in_head, 'Generator must be in the head'
            self.generators.append(dict(attrs).get('content'))
        if tag == 'script' and dict(attrs).get('type') == 'application/ld+json':
            assert self.in_head, 'JSON-LD must be in the head'
            self.script = ''

    def handle_data(self, data):
        if self.script is not None:
            self.script += data

    def handle_endtag(self, tag):
        if tag == 'article':
            self.entry = None
        if tag == 'head':
            self.in_head = False
        if tag == 'script' and self.script is not None:
            self.json_ld.append(json.loads(self.script))
            self.script = None


site = Path('_site')
home = Page(site / 'index.html')
assert sum(tag == 'title' for tag, _ in home.elements) == 1
entries = json.loads(Path('src/_data/feed.json').read_text())['feed']['entry']
assert sum('feed-card' in a.get('class', '').split() for _, a in home.elements) == len(entries)
assert sum(a.get('class') == 'card__item h-entry' for _, a in home.elements) == 3
recent_images = [a for tag, a in home.elements if tag == 'img' and a.get('class') == 'post__img u-featured']
assert len(recent_images) == 3
assert all(a.get('fetchpriority') == 'high' and a.get('loading') != 'lazy' for a in recent_images)
assert (site / 'assets/images/bg.webp').stat().st_size < 50_000
for path in ['posts/index.html', 'about/index.html', 'submission/index.html', 'tag/index.html',
             'feed.xml', 'firehose.xml', 'feed.rss', 'feed.json', 'twtxt.txt', 'humans.txt', 'posts/feed.atom', 'sitemap.xml', '404.html', 'assets/main.css',
             'assets/js/posts.js', 'pagefind/pagefind-ui.js', 'pagefind/pagefind-ui.css']:
    assert (site / path).is_file(), path
for path in ['docs', 'scripts', 'tests', 'vendor', 'node_modules', 'assets/main.scss', 'feed.xsl']:
    assert not (site / path).exists(), path
assert not list((site / 'posts').glob('page*/index.html'))
for tag, attrs in home.elements:
    if tag in ('script', 'link'):
        url = attrs.get('src', attrs.get('href', ''))
        assert 'bootstrap' not in url and 'sarissa' not in url, url
tag_ids = {attrs['id'] for _, attrs in Page(site / 'tag/index.html').elements if 'id' in attrs}
generator = 'Eleventy v' + json.loads(Path('node_modules/@11ty/eleventy/package.json').read_text())['version']
metadata_pages = 0
metadata_posts = 0
anchors = {}
references = []
for page in site.rglob('*.html'):
    html = Page(page)
    assert html.generators == [generator], page
    anchors[page] = {attrs[key] for _, attrs in html.elements for key in ('id', 'name') if key in attrs}
    base = 'https://relcfp.com/' + page.relative_to(site).as_posix().removesuffix('index.html')
    for _, attrs in html.elements:
        for key in ('href', 'src', 'poster', 'action'):
            if attrs.get(key):
                target = urlsplit(urljoin(base, attrs[key]))
                if target.hostname in ('relcfp.com', 'www.relcfp.com'):
                    references.append((page, target))
    if any(tag == 'header' for tag, _ in html.elements):
        metadata_pages += 1
        profiles = [a for tag, a in html.elements if tag == 'a'
                    and {'u-uid', 'p-name', 'p-org'} <= set(a.get('class', '').split())]
        assert len(profiles) == 1 and profiles[0]['href'] == 'https://relcfp.com/', page
        assert len(html.json_ld) == 1, page
        data = html.json_ld[0]
        assert data['@context'] == 'https://schema.org', page
        graph = data['@graph']
        nodes = {node['@type']: node for node in graph}
        assert len({node['@id'] for node in graph}) == len(graph), page
        assert {'Organization', 'WebSite'} <= nodes.keys(), page
        webpage = next(node for node in graph if node['@type'] in ('WebPage', 'AboutPage', 'CollectionPage'))
        assert webpage['url'].startswith('https://relcfp.com/'), page
        meta = {}
        for tag, attrs in html.elements:
            if tag == 'meta':
                meta.setdefault(attrs.get('name', attrs.get('property')), []).append(attrs.get('content'))
        for key in ['description', 'author', 'DC.title', 'DC.description', 'DC.creator',
                    'DC.identifier', 'DC.language', 'DC.publisher', 'DC.type', 'DC.rights', 'z.itemType']:
            assert all(meta[key]), (page, key)
        assert meta['DC.title'] == [webpage['name']], page
        assert meta['DC.description'] == meta['description'] == [webpage['description']], page
        assert meta['DC.identifier'] == [webpage['url']], page
        canonicals = [a['href'] for tag, a in html.elements if tag == 'link' and a.get('rel') == 'canonical']
        assert len(canonicals) == 1 and meta['og:url'] == canonicals, page
        assert sum(tag == 'title' for tag, _ in html.elements) == 1, page
        assert ('BreadcrumbList' in nodes) == any(a.get('aria-label') == 'Breadcrumb' for _, a in html.elements), page
        if 'BreadcrumbList' in nodes:
            crumbs = nodes['BreadcrumbList']['itemListElement']
            assert [c['position'] for c in crumbs] == list(range(1, len(crumbs) + 1)), page
            assert crumbs[-1]['item'] == webpage['url'], page
        if 'BlogPosting' in nodes:
            metadata_posts += 1
            article = nodes['BlogPosting']
            assert meta['z.itemType'] == ['blogPost'], page
            assert meta['citation_title'] == [article['headline']], page
            assert meta['citation_public_url'] == [article['url']] == meta['DC.identifier'], page
            names = [author['name'] for author in article['author']]
            assert names == meta['citation_author'] == meta['DC.creator'] == meta['author'], page
            assert article['mainEntityOfPage']['@id'] == webpage['@id'], page
            assert article['datePublished'] == meta['article:published_time'][0], page
            assert datetime.fromisoformat(article['datePublished']).tzinfo, page
            assert datetime.fromisoformat(article['dateModified']).tzinfo, page
            assert len(html.entries) == 1, page
            assert {'h-entry', 'p-name', 'p-author', 'h-card', 'u-uid', 'dt-published', 'e-content'} <= html.entries[0], page
            if 'image' in article:
                assert meta['og:image'] == meta['twitter:image'] == [article['image']], page
                assert article['image'].startswith('https://'), page
            assert 'citation_journal_title' not in meta, page
        else:
            assert meta['z.itemType'] == ['webpage'] and 'citation_title' not in meta, page
        assert sum(tag == 'main' for tag, _ in html.elements) == 1, page
        main = next(a for tag, a in html.elements if tag == 'main')
        assert main.get('id') == 'main-content' and main.get('tabindex') == '-1', page
        assert 'container' in main.get('class', '').split(), page
        assert ('post-layout' in main.get('class', '').split()) == ('BlogPosting' in nodes), page
        first_link = next(a for tag, a in html.elements if tag == 'a' and 'href' in a)
        assert first_link.get('class') == 'skip-link' and first_link['href'] == '#main-content', page
        assert sum(a.get('id') == 'main-content' for _, a in html.elements) == 1, page
        assert not any(int(a.get('tabindex', '0')) > 0 for _, a in html.elements), page
    for _, attrs in html.elements:
        if attrs.get('class') == 'p-category':
            assert attrs['href'].startswith('/tag/#'), (page, attrs)
            assert attrs['href'].split('#', 1)[1] in tag_ids, (page, attrs)
# Verify paths with their original spelling, including on case-insensitive Macs.
files = {f for f in site.rglob('*') if f.is_file()}
for source, target in references:
    path = site / unquote(target.path).lstrip('/')
    if path not in files:
        path /= 'index.html'
    assert path in files, (source, target.geturl())
    if target.fragment and path in anchors:
        assert {target.fragment, unquote(target.fragment)} & anchors[path], (source, target.geturl())
redirects = json.loads((site / 'redirects.json').read_text())
for path, url in redirects.items():
    redirect = Page(site / path.strip('/') / 'index.html')
    assert any(a.get('rel') == 'canonical' and a.get('href') == url for _, a in redirect.elements), path
    assert any(a.get('http-equiv') == 'refresh' and a.get('content') == '0; url=' + url
               for _, a in redirect.elements), path
print(f'Checked {len(references)} internal references and {len(redirects)} redirects.')

forms = [attrs for tag, attrs in Page(site / 'submission/index.html').elements if tag == 'form']
assert len(forms) == 1 and forms[0].get('method') == 'POST'
assert metadata_posts > 0
for path in ['index.html', 'posts/index.html', 'tag/index.html']:
    for classes in Page(site / path).entries:
        assert {'h-entry', 'p-name', 'p-author', 'h-card', 'u-uid'} <= classes, (path, classes)
        assert {'dt-published', 'dt-updated'} & classes, (path, classes)
print(f'Metadata verified: {metadata_pages} HTML pages, {metadata_posts} blog posts, JSON-LD, Dublin Core, citation tags, and microformats.')

archive = Page(site / 'posts/index.html')
assert all(a.get('loading') == 'lazy' for tag, a in archive.elements if tag == 'img')
assert not any('style' in a and 'display' in a['style'] for tag, a in archive.elements if tag == 'article')
for page in [site / 'index.html', site / 'posts/index.html', site / '404.html']:
    html = Page(page)
    assert all('defer' in a for tag, a in html.elements if tag == 'script' and 'src' in a)
    assert sum(tag == 'style' for tag, _ in html.elements) == 1
    assert not any(tag == 'link' and a.get('href') == '/assets/main.css' for tag, a in html.elements)
    assert any(tag == 'link' and a.get('rel') == 'preload' and a.get('as') == 'style'
               and a.get('href') == '/pagefind/pagefind-ui.css' and 'onload' in a
               for tag, a in html.elements)
    inline_css = re.search(r'<style>(.*?)</style>', page.read_text(), re.S)[1]
    assert inline_css == (site / 'assets/main.css').read_text(), page
    assert '\n' not in inline_css, page
assert (site / 'assets/main.css').stat().st_size < Path('src/_includes/main.css').stat().st_size
assert (site / 'assets/js/posts.js').stat().st_size < Path('src/assets/js/posts.js').stat().st_size
assert json.loads((site / '.well-known/appspecific/com.chrome.devtools.json').read_text()) == {}

# Parse the formats as feed readers do, including escaping, dates, and identifiers.
rss = ET.parse(site / 'feed.rss').getroot()
assert rss.tag == 'rss' and rss.attrib['version'] == '2.0'
channel = rss.find('channel')
assert all(channel.findtext(key) for key in ['title', 'link', 'description'])
rss_items = channel.findall('item')
json_feed = json.loads((site / 'feed.json').read_text())
assert json_feed['version'] == 'https://jsonfeed.org/version/1.1'
assert json_feed['feed_url'] == 'https://relcfp.com/feed.json'
items = json_feed['items']
post_urls = {a['href'] for _, a in archive.elements if a.get('class') == 'u-url' and a.get('href', '').startswith('/')}
assert {item['url'].removeprefix('https://relcfp.com') for item in items} == post_urls
assert len(rss_items) == len(items) == len({item['id'] for item in items}) == len(post_urls)
for rss_item, item in zip(rss_items, items):
    assert rss_item.findtext('title') == item['title']
    assert rss_item.findtext('guid') == item['id'] == item['url']
    assert item['url'].startswith('https://relcfp.com/')
    assert isinstance(item['content_text'], str)
    assert datetime.fromisoformat(item['date_published']).tzinfo
    assert parsedate_to_datetime(rss_item.findtext('pubDate')).tzinfo
lines = [line for line in (site / 'twtxt.txt').read_text().splitlines() if line and not line.startswith('#')]
assert len(lines) == len(items)
for line, item in zip(lines, reversed(items)):
    timestamp, text = line.split('\t', 1)
    assert '\t' not in text
    assert datetime.fromisoformat(timestamp).isoformat() == datetime.fromisoformat(item['date_published']).isoformat()
    assert text.endswith(' ' + item['url'])
assert ET.parse(site / 'feed.xml').getroot().tag == '{http://www.w3.org/2005/Atom}feed'
atom = {'a': 'http://www.w3.org/2005/Atom'}
firehose = ET.parse(site / 'firehose.xml').getroot()
assert firehose.tag == '{http://www.w3.org/2005/Atom}feed'
assert firehose.findtext('a:id', namespaces=atom) == 'https://relcfp.com/firehose.xml'
assert firehose.find('a:link[@rel="self"]', atom).attrib['href'] == 'https://relcfp.com/firehose.xml'
assert datetime.fromisoformat(firehose.findtext('a:updated', namespaces=atom)).tzinfo


def entry_url(entry):
    link = next((link for link in entry.findall('a:link', atom)
                 if link.get('rel') in (None, 'alternate')), None)
    return (link.attrib['href'] if link is not None else entry.findtext('a:id', namespaces=atom)).rstrip('/')


expected_entries = {}
for path in ['posts/feed.atom', 'feed.xml']:
    for entry in ET.parse(site / path).getroot().findall('a:entry', atom):
        expected_entries.setdefault(entry_url(entry), entry)
combined_entries = firehose.findall('a:entry', atom)
ids = [entry.findtext('a:id', namespaces=atom) for entry in combined_entries]
assert all(ids) and len(ids) == len(set(ids)), 'Firehose entry IDs must be present and unique'
assert len(combined_entries) == len(expected_entries)
assert {entry_url(entry) for entry in combined_entries} == expected_entries.keys()
updated = [datetime.fromisoformat(entry.findtext('a:updated', namespaces=atom)) for entry in combined_entries]
assert updated == sorted(updated, reverse=True)
for entry in combined_entries:
    expected = expected_entries[entry_url(entry)]
    for field in ['id', 'title', 'content']:
        assert entry.findtext('a:' + field, namespaces=atom) == expected.findtext('a:' + field, namespaces=atom)
    authors = entry.findall('a:author', atom)
    assert authors and all((author.findtext('a:name', default='', namespaces=atom)).strip()
                           for author in authors), entry_url(entry)
    for field in ['content', 'summary']:
        content = entry.find('a:' + field, atom)
        if content is not None and content.get('type') == 'html':
            assert not re.search(r'&(?!#\d+;|#x[0-9A-Fa-f]+;|[A-Za-z][A-Za-z0-9]+;)',
                                 content.text or ''), entry_url(entry)
assert any(tag == 'a' and attrs.get('href') == '/firehose.xml' for tag, attrs in home.elements)
assert 'https://relcfp.com/firehose.xml' not in (site / 'sitemap.xml').read_text()
for path in ['feed.xml', 'firehose.xml']:
    assert '<?xml-stylesheet' not in (site / path).read_text(), path
contributors = json.loads(Path('src/_data/contributors.json').read_text())
humans = (site / 'humans.txt').read_text()
for person in contributors['humans']:
    assert 'https://github.com/' + person['login'] in humans
assert not any(bot in humans for bot in contributors['automation'])
readme_users = re.findall(r'github\.com/([\w-]+)(?=[/)\s])', Path('README.md').read_text())
logins = {person['login'].lower() for person in contributors['humans']}
assert set(user.lower() for user in readme_users) <= logins | {'support-ukraine'}
assert 'https://creativitas.dev/' in humans
print(f'Built site verified: {len(items)} posts in RSS/JSON/twtxt, human credits, imported Atom, routes, search, and responsive assets.')
