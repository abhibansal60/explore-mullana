// Pulls approved shop rows from the Apps Script web app and writes src/data/shops.json.
// Usage: npm run sheet   (URL from SHEET_URL or .sheet-url; optional OUT for the output path)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { categories, kinds } from "../src/data/index.ts";

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const slugify = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const clean10 = (s) => {
  let d = s.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d.length === 10 ? d : "";
};

// "+91 99999 00001 / 99999 00002" -> ["9999900001", "9999900002"]
export const cleanPhones = (raw) =>
  String(raw ?? "")
    .split(/[,/;]+/)
    .flatMap((part) => {
      const whole = clean10(part);
      return whole ? [whole] : part.trim().split(/\s+/).map(clean10);
    })
    .filter(Boolean);

// Place pin (!3d..!4d..) beats viewport (@lat,lng). Also accepts plain "lat, lng" and ?q=lat,lng.
export const parseCoords = (text) => {
  const s = String(text).trim();
  const m =
    s.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/) ||
    s.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ||
    s.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/) ||
    s.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?)(?:,|%2C)(-?\d+(?:\.\d+)?)/);
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
};

const isUrl = (s) => /^https?:\/\//i.test(s.trim());

// Follows short-link redirects; returns the final URL text (HTML body is not needed). Only Google Maps links:
// a contributor's Location must not make this machine fetch an arbitrary URL.
// Google's own domains, from https://www.google.com/supported_domains (2027-01-02). A pattern such as
// google.co.<country> is not enough: google.com.si points at 192.168.1.1 and others belong to strangers.
const GOOGLE_SUFFIXES = new Set(`
  com ad ae com.af com.ag al am co.ao com.ar as at com.au az ba com.bd be bf bg com.bh bi bj com.bn com.bo
  com.br bs bt co.bw by com.bz ca cd cf cg ch ci co.ck cl cm cn com.co co.cr com.cu cv com.cy cz de dj dk dm
  com.do dz com.ec ee com.eg es com.et fi com.fj fm fr ga ge gg com.gh com.gi gl gm gr com.gt gy com.hk hn hr ht
  hu co.id ie co.il im co.in iq is it je com.jm jo co.jp co.ke com.kh ki kg co.kr com.kw kz la com.lb li lk
  co.ls lt lu lv com.ly co.ma md me mg mk ml com.mm mn com.mt mu mv mw com.mx com.my co.mz com.na com.ng com.ni
  ne nl no com.np nr nu co.nz com.om com.pa com.pe com.pg com.ph com.pk pl pn com.pr ps pt com.py com.qa ro ru
  rw com.sa com.sb sc se com.sg sh si sk com.sl sn so sm sr st com.sv td tg co.th com.tj tl tm tn to com.tr tt
  com.tw co.tz com.ua co.ug co.uk com.uy co.uz com.vc co.ve co.vi com.vn vu ws rs co.za co.zm co.zw cat
`.trim().split(/\s+/));
const isMapsHost = (host) =>
  host === "maps.app.goo.gl" || host === "goo.gl" || GOOGLE_SUFFIXES.has(host.match(/^(?:www\.|maps\.)?google\.(.+)$/)?.[1]);
// Each redirect hop is checked too: a short link or a Google redirect could otherwise send the fetch anywhere.
export const resolveUrl = async (url) => {
  for (let hop = 0; hop < 6; hop++) {
    if (!isMapsHost(new URL(url).hostname)) throw new Error(`location link is not a Google Maps link: ${url}`);
    const res = await fetch(url, { redirect: "manual", headers: { "user-agent": UA } });
    const next = res.status >= 300 && res.status < 400 && res.headers.get("location");
    if (!next) return res.url || url;
    url = new URL(next, url).href;
  }
  throw new Error(`too many redirects: ${url}`);
};

// Pure: row + the location text to parse (a resolved URL or plain coords) -> Shop. Throws on the first problem.
export const rowToShop = (row, location = row.location) => {
  const name = String(row.name ?? "").trim();
  if (!name) throw new Error("missing name");
  if (!Object.hasOwn(categories, row.category)) throw new Error(`unknown category "${row.category}"`);
  const phones = cleanPhones(row.phones);
  if (!phones.length) throw new Error(`no valid 10-digit phone in "${row.phones}"`);
  const c = parseCoords(location);
  if (!c) throw new Error(`no coordinates in location "${row.location}"`);
  if (!(c.lat >= 30.2 && c.lat <= 30.35 && c.lng >= 76.95 && c.lng <= 77.15))
    throw new Error(`coordinates ${c.lat}, ${c.lng} are outside Mullana`);
  if (!HHMM.test(row.open ?? "") || !HHMM.test(row.close ?? "")) throw new Error(`hours must be HH:MM (got "${row.open}"-"${row.close}")`);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.verified ?? "")) throw new Error(`verified must be YYYY-MM (got "${row.verified}")`);
  const slug = String(row.slug ?? "").trim() || slugify(name);
  // Same rule as functions/api/tap.ts, so a hand-typed slug can't break the page path or tap counts.
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw new Error(`bad slug "${slug}" (use a-z, 0-9 and -)`);
  return {
    slug,
    name,
    category: row.category,
    about: String(row.about ?? "").trim(),
    owner: String(row.owner ?? "").trim(),
    phones,
    whatsapp: row.whatsapp === true || String(row.whatsapp).toLowerCase() === "true",
    lat: c.lat,
    lng: c.lng,
    hours: { open: row.open, close: row.close },
    googleMaps: isUrl(String(row.location)) ? String(row.location).trim() : "",
    verified: row.verified,
    by: String(row.by ?? "").trim(),
  };
};

const YMD = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

// Pure: an approved event row -> Event (the shape of src/data/events.json). Throws on the first problem.
export const rowToEvent = (row) => {
  const title = String(row.title ?? "").trim();
  if (!title) throw new Error("missing title");
  if (!(row.kind in kinds)) throw new Error(`unknown kind "${row.kind}"`);
  if (!YMD.test(row.date ?? "")) throw new Error(`date must be YYYY-MM-DD (got "${row.date}")`);
  if (row.end && (!YMD.test(row.end) || row.end < row.date)) throw new Error(`bad last day "${row.end}"`);
  if (row.time && !HHMM.test(row.time)) throw new Error(`time must be HH:MM (got "${row.time}")`);
  const place = String(row.place ?? "").trim();
  if (!place) throw new Error("missing place");
  const link = String(row.link ?? "").trim();
  if (link && !/^https:\/\//i.test(link)) throw new Error(`link must start with https:// (got "${link}")`);
  const by = String(row.by ?? "").trim();
  return {
    id: `${slugify(title)}-${row.date}`,
    title,
    date: row.date,
    ...(row.end && row.end !== row.date ? { endDate: row.end } : {}),
    ...(row.time ? { time: row.time } : {}),
    place,
    kind: row.kind,
    ...(link ? { source: { name: "Details", url: link } } : {}),
    ...(by ? { by } : {}),
  };
};

const main = async () => {
  const url = process.env.SHEET_URL || (existsSync(".sheet-url") ? readFileSync(".sheet-url", "utf8").trim() : "");
  if (!url) throw new Error("Set SHEET_URL or put the web app URL in .sheet-url");
  const res = await fetch(url, { redirect: "follow", headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`Sheet request failed: HTTP ${res.status}`);
  const body = await res.json();
  const rows = body.shops;
  if (!Array.isArray(rows)) throw new Error('Response has no "shops" array');

  const shops = [];
  const errors = [];
  for (const row of rows) {
    try {
      const loc = String(row.location ?? "");
      const resolved = isUrl(loc) && !parseCoords(loc) ? await resolveUrl(loc.trim()) : loc;
      shops.push(rowToShop(row, resolved));
    } catch (e) {
      errors.push(`${row.name || "(no name)"}: ${e.message}`);
    }
  }
  const seen = new Set();
  for (const s of shops) {
    if (seen.has(s.slug)) errors.push(`${s.name}: duplicate slug "${s.slug}"`);
    seen.add(s.slug);
  }
  if (errors.length) {
    console.error(errors.map((e) => `  - ${e}`).join("\n"));
    throw new Error(`${errors.length} bad row(s); not writing`);
  }
  const out = process.env.OUT || "src/data/shops.json";
  // A shrinking list usually means an unticked box or a broken sheet, not closed shops.
  const before = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")).length : 0;
  if (shops.length < before && !process.env.FORCE) {
    throw new Error(`Sheet has ${shops.length} approved shops but ${out} has ${before}; not writing. Rerun with FORCE=1 if shops really were removed.`);
  }
  writeFileSync(out, JSON.stringify(shops, null, 2) + "\n");
  console.log(`${shops.length} shops -> ${out.replace(/^.*\/(src\/data\/)/, "$1")}`);

  // Events from the second Form, once setupEvents() has run. A bad row stops only the events.
  if (!Array.isArray(body.events)) return;
  const bad = [];
  const events = body.events.flatMap((row) => {
    try {
      return [rowToEvent(row)];
    } catch (e) {
      bad.push(`${row.title || "(no title)"}: ${e.message}`);
      return [];
    }
  });
  if (bad.length) {
    console.error(bad.map((e) => `  - ${e}`).join("\n"));
    throw new Error(`${bad.length} bad event row(s); events not written`);
  }
  writeFileSync("src/data/events-community.json", JSON.stringify(events, null, 2) + "\n");
  console.log(`${events.length} events -> src/data/events-community.json`);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
