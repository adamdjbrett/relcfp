// Posts new feed items to one Bluesky and one Mastodon account.
//   node .github/scripts/rss-to-social.mjs             post what is new
//   node .github/scripts/rss-to-social.mjs --dry-run   print it instead
// Settings come from the workflow. The same script is used in relcfp, input.relcfp.com, dominationchronicles.com
// and adamdjbrett-v3.
// .github/rss-posted.json records what was posted and what is waiting. If it is missing, the current
// items are recorded without being posted.
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const STATE_FILE = ".github/rss-posted.json";
const MAX_ITEMS = 25; // per run
const CATCH_UP_AT = 50; // a backlog this long turns the second daily run on until nothing is waiting
const MAX_WAIT_SECONDS = 15;
const MAX_AGE_DAYS = 30; // a feed shows only recent items, so removing one brings an old one back in

const env = process.env;
const list = (s = "") => s.split(/\s+/).filter(Boolean);

const unescape = (s) => s.replace(/&(#x[\da-f]+|#\d+|lt|gt|quot|amp|apos);/gi, (_, c) =>
	({ lt: "<", gt: ">", quot: '"', amp: "&", apos: "'" })[c.toLowerCase()] ??
	String.fromCodePoint(c[1].toLowerCase() === "x" ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10)));

// Address without scheme, www or trailing slash, so moving a site between those does not repost it.
export const keyFor = (url) => url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");

// Newest first, as in the feed. Reads Atom and RSS.
export function parseFeed(xml) {
	const clean = (s = "") => unescape(s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")).replace(/\s+/g, " ").trim();
	return [...xml.matchAll(/<(entry|item)[\s>][\s\S]*?<\/\1>/g)].map(([item]) => ({
		title: clean(item.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1]),
		url: clean(item.match(/<link[^>]*\shref=(["'])(.*?)\1/)?.[2] ?? item.match(/<link>([\s\S]*?)<\/link>/)?.[1]),
		date: clean(item.match(/<(published|updated|pubDate)>([\s\S]*?)<\/\1>/)?.[2])
	})).filter((i) => i.title && /^https?:\/\//.test(i.url));
}

// An item without a readable date counts as recent.
export const isRecent = ({ date }, now = Date.now()) => !(now - Date.parse(date) > MAX_AGE_DAYS * 864e5);

// Adds new items to the end of the queue and drops the ones every network already has, here or in a peer's record.
export function updateQueue(state, items, networks, peers = []) {
	const has = (net, key) => [state, ...peers].some((s) => s[net]?.[key]);
	const queue = new Map([...state.queue, ...items].map((i) => [keyFor(i.url), i]));
	state.queue = [...queue].filter(([key]) => networks.some((net) => !has(net, key))).map(([, item]) => item);
	if (state.queue.length >= CATCH_UP_AT) state.catchUp = true;
	if (!state.queue.length) state.catchUp = false;
	return has;
}

const graphemes = (text) => [...new Intl.Segmenter("en").segment(text)].length;
// Mastodon counts every link as 23 characters.
export const lengths = { bluesky: graphemes, mastodon: (text) => graphemes(text.replace(/https?:\/\/\S+/g, "x".repeat(23))) };
const limits = { bluesky: 300, mastodon: 500 };

// Title, link and hashtags. A long title is cut between words so the rest always fits.
export function textFor(network, { title, url }, { before = "", tags = "" } = {}) {
	const end = `\n\n${url}${tags && `\n\n${tags}`}`;
	const fits = (s) => lengths[network](s + end) <= limits[network];
	let text = before + title;
	if (fits(text)) return text + end;
	while (/\s/.test(text) && !fits(`${text}…`)) text = text.replace(/\s+\S*$/, "");
	return fits(`${text}…`) ? `${text}…${end}` : url;
}

// Bluesky needs explicit facets for links and hashtags to be clickable.
export function facets(text) {
	const byte = (i) => Buffer.byteLength(text.slice(0, i));
	const facet = (m, feature) => ({ index: { byteStart: byte(m.index), byteEnd: byte(m.index + m[0].length) }, features: [feature] });
	return [
		...[...text.matchAll(/https?:\/\/\S+[^\s.,;:!?)]/g)].map((m) => facet(m, { $type: "app.bsky.richtext.facet#link", uri: m[0] })),
		...[...text.matchAll(/(?<=^|\s)#([A-Za-z]\w*)/g)].map((m) => facet(m, { $type: "app.bsky.richtext.facet#tag", tag: m[1] }))
	];
}

// og: values, whichever way round the attributes are and with or without quotes.
export function ogTags(html) {
	const og = {};
	for (const [tag] of html.matchAll(/<meta\s(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
		const attr = (name) => {
			const m = tag.match(new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
			return m && unescape(m[1] ?? m[2] ?? m[3]);
		};
		const name = attr("property")?.match(/^og:(.+)/)?.[1];
		if (name) og[name] ??= attr("content");
	}
	return og;
}

const feeds = list(env.FEEDS);
const ownHosts = new Set(feeds.map((f) => new URL(f).host));

// Cloudflare sometimes answers 403 to GitHub's runners. For our own sites, ask xmit directly then.
function get(url) {
	if (!/^https?:\/\//i.test(url)) throw new Error(`Not a web address: ${url}`);
	const curl = (...extra) => {
		const r = spawnSync("curl", ["-sSL", "--proto", "=http,https", "--max-time", "30", "-w", "%{stderr}\n%{http_code} %{content_type}", ...extra, "--", url], { maxBuffer: 2e7 });
		const [, status, type] = r.stderr?.toString().match(/(\d{3}) (.*)$/) ?? [];
		return { status: r.status === 0 ? status : "failed", type, body: r.stdout };
	};
	let res = curl();
	if (res.status === "403" && ownHosts.has(new URL(url).host)) res = curl("--connect-to", "::268.xmit.co:");
	return res;
}

function getOk(url) {
	const res = get(url);
	if (res.status !== "200") throw new Error(`${url}: ${res.status}`);
	return res;
}

// Another repository's record for the same accounts. It is missing until that repository's first run.
function peerState(url) {
	const res = get(url);
	if (res.status === "404") return {};
	if (res.status !== "200") throw new Error(`${url}: ${res.status}, so nothing was posted in case it was posted already`);
	return JSON.parse(res.body.toString());
}

async function send(url, headers, body, what) {
	const res = await fetch(url, {
		method: "POST", signal: AbortSignal.timeout(60_000),
		headers: { "Content-Type": "application/json", ...headers },
		body: body instanceof Buffer ? body : JSON.stringify(body)
	});
	const reply = await res.json().catch(() => null);
	if (!res.ok) throw new Error(`${what}: ${res.status} ${JSON.stringify(reply)}`);
	return reply;
}

let session;
async function blueskySession() {
	const s = await send("https://bsky.social/xrpc/com.atproto.server.createSession", {},
		{ identifier: env.BLUESKY_HANDLE, password: env.BLUESKY_APP_PASSWORD }, "Bluesky login");
	const pds = s.didDoc?.service?.find((x) => x.id === "#atproto_pds")?.serviceEndpoint || "https://bsky.social";
	return { pds, did: s.did, auth: { Authorization: `Bearer ${s.accessJwt}` } };
}

const networks = {
	async bluesky(item, text) {
		const s = (session ??= await blueskySession());
		const external = { uri: item.url, title: item.title, description: "" };
		// A page or picture that can't be read costs the card its details, not the post.
		try {
			const og = ogTags(getOk(item.url).body.toString());
			external.description = og.description ?? "";
			if (og.image) {
				const image = getOk(new URL(og.image, item.url).href);
				if (image.type.startsWith("image/") && image.body.length < 976_000) {
					external.thumb = (await send(`${s.pds}/xrpc/com.atproto.repo.uploadBlob`, { ...s.auth, "Content-Type": image.type }, image.body, "Bluesky upload")).blob;
				}
			}
		} catch (error) {
			console.warn(`Card for ${item.url}: ${error.message}`);
		}
		const { uri } = await send(`${s.pds}/xrpc/com.atproto.repo.createRecord`, s.auth, {
			repo: s.did,
			collection: "app.bsky.feed.post",
			record: {
				$type: "app.bsky.feed.post", text, facets: facets(text), langs: ["en"], createdAt: new Date().toISOString(),
				embed: { $type: "app.bsky.embed.external", external }
			}
		}, "Bluesky post");
		return `https://bsky.app/profile/${s.did}/post/${uri.split("/").pop()}`;
	},
	mastodon: async (item, text) => (await send(`${env.MASTODON_SERVER}/api/v1/statuses`,
		{ Authorization: `Bearer ${env.MASTODON_TOKEN}`, "Idempotency-Key": keyFor(item.url) },
		{ status: text, visibility: "public", language: "en" }, "Mastodon post")).url
};
const styles = {
	bluesky: { before: env.BLUESKY_BEFORE, tags: env.BLUESKY_TAGS },
	mastodon: { tags: env.MASTODON_TAGS }
};

async function main() {
	const dryRun = process.argv.includes("--dry-run");
	const names = Object.keys(networks);
	const save = (state) => dryRun || writeFile(STATE_FILE, `${JSON.stringify(state, null, "\t")}\n`);
	const state = JSON.parse(await readFile(STATE_FILE, "utf8").catch((e) => {
		if (e.code === "ENOENT") return "null";
		throw e;
	}));
	if (env.CATCH_UP_RUN === "true" && !state?.catchUp) return console.log("No backlog to clear.");

	// One per address, oldest first.
	const items = feeds.flatMap((url) => {
		const found = parseFeed(getOk(url).body.toString());
		if (!found.length) throw new Error(`${url}: no items`);
		return found.reverse();
	});

	if (!state) {
		const seeded = Object.fromEntries(items.map((i) => [keyFor(i.url), "seeded"]));
		console.log(`First run: recording ${Object.keys(seeded).length} items without posting.`);
		return save({ catchUp: false, queue: [], bluesky: seeded, mastodon: seeded });
	}
	if (!dryRun) for (const name of ["BLUESKY_APP_PASSWORD", "MASTODON_TOKEN"]) if (!env[name]) throw new Error(`${name} is not set`);

	const has = updateQueue(state, items.filter((i) => isRecent(i)).map(({ title, url }) => ({ title, url })), names, list(env.PEER_STATE).map(peerState));
	await save(state);
	const batch = state.queue.slice(0, MAX_ITEMS);
	console.log(`${state.queue.length} waiting, posting ${batch.length}.`);

	for (const [i, item] of batch.entries()) {
		if (i && !dryRun) await sleep(Math.random() * MAX_WAIT_SECONDS * 1000);
		const key = keyFor(item.url);
		for (const net of names.filter((n) => !has(n, key))) {
			const text = textFor(net, item, styles[net]);
			if (dryRun) { console.log(`--- ${net}\n${text}\n`); continue; }
			try {
				state[net][key] = await networks[net](item, text);
				console.log(`Posted ${state[net][key]}`);
			} catch (error) {
				process.exitCode = 1;
				console.error(`::error::${net}: ${item.url}: ${error.message}`);
			}
			await save(state);
		}
		// A failed item goes to the back, so it is tried again without holding up the rest.
		state.queue = state.queue.filter((q) => q !== item);
		if (names.some((n) => !has(n, key))) state.queue.push(item);
		if (!state.queue.length) state.catchUp = false;
		await save(state);
	}
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
