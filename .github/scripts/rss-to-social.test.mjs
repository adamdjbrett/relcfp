// node --test .github/scripts/rss-to-social.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { facets, isRecent, keyFor, lengths, ogTags, parseFeed, textFor, updateQueue } from "./rss-to-social.mjs";

const NETS = ["bluesky", "mastodon"];
const item = (n) => ({ title: `T${n}`, url: `https://a.org/${n}/` });
const items = (n) => Array.from({ length: n }, (_, i) => item(i));
const state = (more) => ({ catchUp: false, queue: [], bluesky: {}, mastodon: {}, ...more });

test("reads Atom with either quote and RSS", () => {
	const want = [{ title: "A & B", url: "https://a.org/x/?a=1&b=2", date: "2026-12-28T06:30:00Z" }];
	for (const q of [`"`, `'`]) assert.deepEqual(parseFeed(`<feed><title>F</title><link href=${q}https://a.org/${q}/><entry><title type=${q}html${q}>A &amp; B</title><link href=${q}https://a.org/x/?a=1&amp;b=2${q}/><updated>2026-12-28T06:30:00Z</updated></entry></feed>`), want);
	assert.deepEqual(parseFeed(`<rss><channel><title>F</title><link>https://a.org/</link><item><title><![CDATA[A & B]]></title><link>https://a.org/x/?a=1&amp;b=2</link><pubDate>2026-12-28T06:30:00Z</pubDate></item></channel></rss>`), want);
});

test("an item in two feeds, or with a changed scheme, www or slash, is queued once", () => {
	const s = state();
	updateQueue(s, [item(1), { title: "T1", url: "http://www.a.org/1" }], NETS);
	assert.equal(s.queue.length, 1);
});

test("skips what the peer posted, one network at a time", () => {
	const key = keyFor(item(1).url);
	const both = state();
	updateQueue(both, [item(1)], NETS, [{ bluesky: { [key]: "x" }, mastodon: { [key]: "x" } }]);
	assert.equal(both.queue.length, 0);
	const one = state();
	const has = updateQueue(one, [item(1)], NETS, [{ bluesky: { [key]: "x" } }]);
	assert.equal(one.queue.length, 1);
	assert.deepEqual(NETS.filter((n) => !has(n, key)), ["mastodon"]);
});

test("catch-up starts at 50 and lasts until nothing is waiting", () => {
	const s = state();
	updateQueue(s, items(49), NETS);
	assert.equal(s.catchUp, false);
	updateQueue(s, items(50), NETS);
	assert.equal(s.catchUp, true);
	s.queue = s.queue.slice(0, 3);
	updateQueue(s, [], NETS);
	assert.equal(s.catchUp, true);
	s.queue = [];
	updateQueue(s, [], NETS);
	assert.equal(s.catchUp, false);
});

test("waiting items are kept after they leave the feed", () => {
	const s = state({ queue: [item(1)] });
	updateQueue(s, [item(2)], NETS);
	assert.deepEqual(s.queue, [item(1), item(2)]);
});

test("long titles are cut so the link and hashtags fit", () => {
	const long = { title: "wörd ".repeat(200).trim(), url: "https://a.org/x/" };
	const tags = "#acrel #aarsbl";
	for (const [net, limit] of [["bluesky", 300], ["mastodon", 500]]) {
		const text = textFor(net, long, { tags });
		assert.ok(lengths[net](text) <= limit && text.endsWith(`…\n\n${long.url}\n\n${tags}`));
	}
	assert.deepEqual(facets(textFor("bluesky", long, { tags })).map((f) => f.features[0].uri ?? f.features[0].tag), [long.url, "acrel", "aarsbl"]);
});

test("og tags survive minified and reordered attributes", () => {
	assert.deepEqual(ogTags(`<meta content=https://a.org/i.webp property=og:image><meta property="og:description" content="A > B &amp; C">`),
		{ image: "https://a.org/i.webp", description: "A > B & C" });
});

test("an old item that comes back into the feed is not news", () => {
	const now = Date.parse("2026-12-29T00:00:00Z");
	assert.equal(isRecent({ date: "2026-12-28T18:31:10.000Z" }, now), true);
	assert.equal(isRecent({ date: "Mon, 23 Nov 2026 06:30:00 +0000" }, now), false);
	assert.equal(isRecent({ date: "" }, now), true);
});
