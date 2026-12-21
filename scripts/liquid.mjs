import { absolute, relative, authors, metadata, normalize, safeJson, stripHtml, timestamp } from './metadata.mjs';

const escape = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
function readable(month) {
  const format = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month, year: 'numeric', timeZone: 'UTC'
  });
  return value => format.format(new Date(value)).replace(' Sept ', ' Sep ');
}

export function registerFilters(engine, site) {
  const filters = {
    absolute_url: path => absolute(site, path),
    relative_url: path => relative(site, path),
    page_metadata: page => metadata(site, page),
    metadata_authors: value => authors(site, value),
    remove_trailing_slash: value => value.replace(/\/$/, ''),
    compact_atom: xml => xml.split(/(<!\[CDATA\[.*?\]\]>)/gs).map((s, i) => i % 2 ? s : s.replace(/>\s+</g, '><')).join(''),
    cdata: value => value.replaceAll(']]>', ']]]]><![CDATA[>'),
    metadata_json: safeJson,
    jsonify: value => JSON.stringify(value),
    normalize_whitespace: normalize,
    strip_html: stripHtml,
    escape,
    xml_escape: value => escape(value).replaceAll('&#39;', '&apos;'),
    cgi_escape: value => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replaceAll('%20', '+'),
    truncatewords(value, limit) {
      const words = value.split(/[ \t\r\n\f\v]+/).filter(Boolean);
      return words.length >= limit ? words.slice(0, limit).join(' ') + '...' : value;
    },
    date_to_long_string: readable('long'),
    date_to_string: readable('short'),
    date_to_xmlschema: timestamp,
    date_to_rfc822: value => new Date(value).toUTCString().replace('GMT', '+0000')
  };
  for (const [name, filter] of Object.entries(filters)) engine.registerFilter(name, filter);
  engine.registerTag('feed_meta', {
    render() {
      return '<link type="application/atom+xml" rel="alternate" href="' + absolute(site, site.feed.path) +
        '" title="' + escape(site.title) + '" />';
    }
  });
}
