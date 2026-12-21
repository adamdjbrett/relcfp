[![Deploy to xmit](https://github.com/adamdjbrett/relcfp/actions/workflows/xmit-deploy.yml/badge.svg?branch=main)](https://github.com/adamdjbrett/relcfp/actions/workflows/xmit-deploy.yml)

[![Support Ukraine Badge](https://bit.ly/support-ukraine-now)](https://github.com/support-ukraine/support-ukraine) [![Eleventy](https://img.shields.io/badge/built%20with-Eleventy-black.svg)](https://www.11ty.dev/) [![Daily rebuild](https://github.com/adamdjbrett/relcfp/actions/workflows/cronjob.yml/badge.svg)](https://github.com/adamdjbrett/relcfp/actions/workflows/cronjob.yml)
[![Netlify Status](https://api.netlify.com/api/v1/badges/5c53356c-5f0f-45a4-9d4c-6beb309f66ee/deploy-status)](https://app.netlify.com/sites/relcfp/deploys)
# Religion Call for Papers | RELCFP
The new and improved 2.0 version of relcfp.

## Contributors
* Thank you to [@leno4ka94](https://github.com/leno4ka94) for the Jekyll theme.

<a href="https://github.com/adamdjbrett/relcfp/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=adamdjbrett/relcfp" />
</a>

Made with [contrib.rocks](https://contrib.rocks).

## Image Credit
[notebook phone](https://pixabay.com/images/id-2846221/)

## Development

Use Node.js 24 with npm and Ruby 3.3.6 (see `.ruby-version`). Eleventy builds
the site from `src/` using LiquidJS. Ruby runs Kramdown for Markdown and
REXML for combining Atom feeds. The build does not install or run Jekyll.

GitHub Actions deploys the site to relcfp.com on xmit team 268. The input.relcfp.com feed has a separate deployment on the same team.
The submission form posts to Formspree. The endpoint is the `RELCFP_FORM_URL` repository variable.

```sh
bundle config set --local path vendor/bundle
bundle install
npm ci
npm run build
npm test
npm run dev
```

`npm run build` generates `_site/`, minifies HTML, inline and standalone CSS/JS,
and then generates the Pagefind search index. After a new
checkout, build once before starting the development server so search assets exist.
The development server runs on port 8080. `npm start` also runs `npm run dev`.
Edit `src/_includes/main.css`; the shared head inlines it to avoid a render-blocking
request. `src/assets/main.css` publishes the same source for existing external links.
`scripts/minify.cjs` changes only generated files; source remains readable.
It preserves whitespace in code blocks and form fields. Pagefind's optimized,
hashed assets are left to Pagefind. JSON-LD is serialized compactly with safe
script escaping. There is no Sass compilation step for site styles.

## Repository layout

`eleventy.config.mjs` preserves the Liquid `page` and `site` variables and
the original case-sensitive URLs. Name posts `YYYY-MM-DD-title.md`.
Front matter dates take precedence over filenames. Categories prefix the
date path. Use `redirect_from` for historical paths. The archive, tag index,
feed dates and adjacent posts use UTC. The mirror reads `src/_posts/`. Site settings are in `src/_data/site.yml`.

- `src/_posts/`, `src/pages/`, `src/_data/`: content and navigation data. `src/pages/index.html` is the homepage; `src/pages/feed/` holds the feed templates.
- `src/_layouts/`, `src/_includes/`: shared Liquid templates.
- `src/assets/`: plain CSS, browser JavaScript, images, and downloadable PDFs.
- `scripts/get_rss.py`: feed maintenance, run from the repository root.
- `tests/`: feed regressions, browser-script checks, and built-site checks.
- `docs/`: audit results, maintenance run log, historical technology reports, and archived theme files.
- `_site/`, `vendor/`, `node_modules/`, `.venv/`: ignored local build/dependency output.

## Checks and feed maintenance

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements.txt
.venv/bin/python -m unittest discover -s tests -v
bundle exec ruby tests/test_firehose.rb
npm test
npm run build
python3 tests/check_site.py
```

To refresh the feed, run `.venv/bin/python scripts/get_rss.py` from this directory.
This writes `src/pages/feed/feed.xml`, `src/_data/feed.json`, and `docs/RUNLOG.md`. The homepage renders the
saved JSON during the build. The scheduled GitHub workflow refreshes it separately.

See [the optimization audit](docs/audit.md) for findings and measurements.

The responsive stylesheet keeps the existing colors and background, uses fluid text
and bounded reading widths, and changes card grids by screen size. Archive images
load lazily; all archive posts remain visible if JavaScript is disabled. Search
scripts are deferred. Local Eleventy rebuilds preserve the generated search bundle. Run a production build again to refresh search content.

See [responsive checks](docs/responsive-checks.md) for screen sizes and browser results.

## Page metadata

The shared head uses `scripts/metadata.mjs` and `src/_includes/metadata.html` to publish
one compact, script-safe Schema.org JSON-LD graph per page. It connects the
organization, website, page, visible breadcrumbs, and (on posts) blog and
BlogPosting. Open Graph, Twitter cards, Dublin Core, and Zotero-compatible
Highwire citation tags use the same values. Citation tags appear only on posts;
`z.itemType` identifies them as blog posts rather than journal articles.

Set `author` to a key in `src/_data/authors.yml`, a name, a mapping with `name` and
`url` (or `website`/`uri`), or a list of those values. Missing authors use the
RELCFP organization. Author bylines use the standard `p-author h-card`
microformat; posts and listing entries use `h-entry`, with `e-content` around
the full post text. There is no standard `h-author` root microformat.

Optional `description`, `image` (path or mapping with `path` and `alt`), `lang`,
`tags`, and `last_modified_at` enrich the metadata. Dates come from content,
never build time. Existing external `canonical_url` values remain search
canonicals and are recorded as `isBasedOn` in the post schema; citations and
microformat identifiers refer to the local curated post. No journal, event,
deadline, or scholarly-paper details are inferred from the text of a CFP.

The RELCFP profile has an organization `h-card` with `p-org` and a canonical
`u-uid`; listing feeds use their visible headings as `p-name`. Reference guides:
[Microformats](https://microformats.org/), [h-card](https://microformats.org/wiki/h-card),
[h-entry](https://microformats.org/wiki/h-entry), [h-feed](https://microformats.org/wiki/h-feed),
and [IndieWebify.Me](https://indiewebify.me/). These cover identity and publishing
markup; Webmention sending/receiving requires a separate service or backend.

## Feeds and credits

The production build publishes every curated post in three formats:

- [RSS 2.0](https://relcfp.com/feed.rss)
- [JSON Feed 1.1](https://relcfp.com/feed.json)
- [twtxt](https://relcfp.com/twtxt.txt), with the oldest posts first

The imported feed remains at `/feed.xml`, and the existing curated Atom feed at
`/posts/feed.atom`. The Atom feeds are published without an XSL stylesheet.
Feed templates have no HTML layout
and are excluded from the sitemap. `.github/xmit.toml` sets the feed content types.

[Firehose Atom](https://relcfp.com/firehose.xml) combines both Atom feeds on every
Eleventy build, newest updates first. Entries linking to the same URL are included
once, preferring the curated post's full content. Its template lives in
`src/pages/feed/firehose.xml`; `scripts/firehose.rb` merges the rendered source feeds.

[humans.txt](https://relcfp.com/humans.txt) credits all human GitHub contributors
checked on October 28, 2026, the theme author thanked in this README, and the
existing Creativitas acknowledgment. `src/_data/contributors.json` records the source
and excludes the two automation accounts from the human list. Refresh that list
from GitHub when contributors change; builds do not need a GitHub connection.

The source favicon at `src/assets/favicon.ico` is published at `/favicon.ico`.
The Python requirements are in `scripts/requirements.txt`; maintenance logs and
historical theme material are under `docs/`. Pagefind's default glob and indexed
content boundaries replace the redundant root configuration file.

Thanks to [xmit.co](https://xmit.co) for hosting.
