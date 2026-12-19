// Run only on Xmit's upload directory, after indexing & minification.
// WebKit may commit an empty document for short compressed Xmit responses
// over HTTP/3. Bundle the existing Pagefind UI so each page carries its UI
// and avoids an extra small stylesheet request. Remove this build step once
// the unbundled URLs pass the warm HTTP/3 navigation test (run 50447660504).
import { readFileSync, writeFileSync, globSync } from 'node:fs';

const css = readFileSync('_site/pagefind/pagefind-ui.css', 'utf8');
const js = readFileSync('_site/pagefind/pagefind-ui.js', 'utf8');
if (/<\/style/i.test(css) || /<\/script/i.test(js)) {
  throw new Error('Pagefind assets cannot be safely included in HTML');
}

const preload = /<link\b[^>]*href="\/pagefind\/pagefind-ui\.css"[^>]*>\s*<noscript>\s*<link\b[^>]*href="\/pagefind\/pagefind-ui\.css"[^>]*>\s*<\/noscript>/i;
const script = /<script\b[^>]*src="\/pagefind\/pagefind-ui\.js"[^>]*><\/script>(?=\s*<\/body>)/i;
let count = 0;
for (const path of globSync('_site/**/*.html')) {
  const html = readFileSync(path, 'utf8');
  if (!html.includes('src="/pagefind/pagefind-ui.js"')) continue;
  if (!preload.test(html) || !script.test(html)) {
    throw new Error('Check updated Pagefind markup in ' + path);
  }
  const bundled = html
    .replace(preload, () => '<style>' + css + '</style>')
    .replace(script, () => '<script>' + js + '\nnew PagefindUI({element:"#search",bundlePath:"/pagefind/"});\n</script>');
  writeFileSync(path, bundled);
  count++;
}
if (!count) throw new Error('No Pagefind pages found');
console.log('Bundled Pagefind UI for Xmit in %d documents', count);
