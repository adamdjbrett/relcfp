require "json"
require "kramdown"
require "kramdown-parser-gfm"
require "rouge"

# Batch the bodies and excerpts so the whole collection shares one Ruby process.
options = { input: "GFM", hard_wrap: false, syntax_highlighter: "rouge",
            syntax_highlighter_opts: { default_lang: "plaintext" } }
input = JSON.parse(STDIN.read)
html = input.fetch("sources").map { |body| Kramdown::Document.new(body, options).to_html }
# Match the original Atom ordering even for entries with identical timestamps.
dates = input.fetch("dates")
atom = dates.each_index.sort { |a, b| dates[a] <=> dates[b] }.reverse.first(10)
STDOUT.write(JSON.generate(html: html, atom: atom))
