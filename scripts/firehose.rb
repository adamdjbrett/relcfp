require "rexml/document"
require "time"

# Combine the rendered feeds so imported entries and curated HTML stay intact.
def combine_feeds(template, feeds, author_name)
  combined = REXML::Document.new(template)
  entries = feeds.flat_map do |xml|
    feed = REXML::Document.new(xml).root
    feed.get_elements("entry").each do |entry|
      authors = entry.get_elements("author")
      authors.each do |author|
        entry.delete_element(author) if author.elements["name"]&.text.to_s.strip.empty?
      end
      if entry.get_elements("author").empty?
        fallback = feed.get_elements("author").find { |author| !author.elements["name"]&.text.to_s.strip.empty? }
        if fallback
          entry.add_element(fallback.deep_clone)
        else
          entry.add_element("author").add_element("name").text = author_name
        end
      end
    end
  end
  entries.uniq! do |entry|
    link = entry.get_elements("link").find { |item| [nil, "alternate"].include?(item.attributes["rel"]) }
    (link ? link.attributes["href"] : entry.elements["id"].text).sub(%r{/$}, "")
  end
  entries.sort_by { |entry| Time.iso8601(entry.elements["updated"].text) }.reverse_each do |entry|
    combined.root.add_element(entry)
  end
  combined.to_s
end

if $PROGRAM_NAME == __FILE__
  template, curated, imported, author = ARGV
  File.write(template, combine_feeds(File.read(template), [File.read(curated), File.read(imported)], author))
end
