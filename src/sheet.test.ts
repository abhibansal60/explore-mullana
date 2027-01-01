import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore plain .mjs
import { cleanPhones, parseCoords, slugify, rowToEvent, rowToShop, resolveUrl } from "../scripts/sheet.mjs";

const row = {
  name: "Test Shop", category: "food", about: "x", owner: "y", phones: "9999900001",
  whatsapp: true, location: "30.2766, 77.0477", open: "09:00", close: "21:00", verified: "2026-09", slug: "",
};

test("phones: +91, spaces, leading 0, multiple", () => {
  assert.deepEqual(cleanPhones("+91 99999 00001"), ["9999900001"]);
  assert.deepEqual(cleanPhones("09999900001"), ["9999900001"]);
  assert.deepEqual(cleanPhones("9999900001, 9999900002 / 9999900003"), ["9999900001", "9999900002", "9999900003"]);
  assert.deepEqual(cleanPhones("9999900001 9999900002"), ["9999900001", "9999900002"]);
  assert.deepEqual(cleanPhones("12345"), []);
});

test("coords: !3d!4d beats @, plain lat,lng", () => {
  const url = "https://www.google.com/maps/place/X/@30.1,77.1,17z/data=!3d30.2751478!4d77.0457878";
  assert.deepEqual(parseCoords(url), { lat: 30.2751478, lng: 77.0457878 });
  assert.deepEqual(parseCoords("https://www.google.com/maps/place/X/@30.2,77.04,17z"), { lat: 30.2, lng: 77.04 });
  assert.deepEqual(parseCoords("30.2766, 77.0477"), { lat: 30.2766, lng: 77.0477 });
  assert.equal(parseCoords("nonsense"), null);
});

test("slug derivation", () => {
  assert.equal(slugify("  Bansal Bakery & Sweets! "), "bansal-bakery-sweets");
  assert.equal(rowToShop(row).slug, "test-shop");
  assert.equal(rowToShop({ ...row, slug: "custom" }).slug, "custom");
});

test("rejects bad rows", () => {
  assert.throws(() => rowToShop({ ...row, category: "nope" }), /unknown category/);
  assert.throws(() => rowToShop({ ...row, location: "28.6, 77.2" }), /outside Mullana/);
  assert.throws(() => rowToShop({ ...row, phones: "123" }), /phone/);
  assert.throws(() => rowToShop({ ...row, open: "9am" }), /HH:MM/);
});

test("by: trimmed credit, empty when absent", () => {
  assert.equal(rowToShop({ ...row, by: "  Rohit " }).by, "Rohit");
  assert.equal(rowToShop(row).by, "");
});

const ev = { title: " Mata ka jagran ", kind: "religious", date: "2026-10-17", end: "", time: "21:00", place: "Shiv Mandir", link: "", by: "Rohit" };

test("event rows become events", () => {
  assert.deepEqual(rowToEvent(ev), {
    id: "mata-ka-jagran-2026-10-17", title: "Mata ka jagran", date: "2026-10-17", time: "21:00",
    place: "Shiv Mandir", kind: "religious", by: "Rohit",
  });
  const multi = rowToEvent({ ...ev, end: "2026-10-19", time: "", link: "https://www.instagram.com/p/x/" });
  assert.equal(multi.endDate, "2026-10-19");
  assert.equal(multi.time, undefined);
  assert.deepEqual(multi.source, { name: "Details", url: "https://www.instagram.com/p/x/" });
});

test("rejects bad event rows", () => {
  assert.throws(() => rowToEvent({ ...ev, kind: "party" }), /unknown kind/);
  assert.throws(() => rowToEvent({ ...ev, date: "17/10/2026" }), /YYYY-MM-DD/);
  assert.throws(() => rowToEvent({ ...ev, end: "2026-10-01" }), /last day/);
  assert.throws(() => rowToEvent({ ...ev, link: "javascript:alert(1)" }), /https/);
  assert.throws(() => rowToEvent({ ...ev, place: " " }), /place/);
});

test("rowToShop rejects a slug that would break page paths and tap counts", () => {
  assert.throws(() => rowToShop({ ...row, slug: "Raju Chai" }), /bad slug/);
});

test("resolveUrl only follows Google Maps links", async () => {
  await assert.rejects(resolveUrl("http://169.254.169.254/latest"), /not a Google Maps link/);
});

test("resolveUrl rejects look-alike hosts that only start with google.", async () => {
  for (const url of ["https://google.evil.example/x", "https://maps.google.attacker.net/x", "https://www.google.com.evil.example/x"]) {
    await assert.rejects(resolveUrl(url), /not a Google Maps link/, url);
  }
  // Real Google Maps hosts still go through (fetch stubbed, no network).
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string) => ({ url: u, status: 200, headers: new Headers() })) as any;
  try {
    for (const url of ["https://maps.app.goo.gl/abc", "https://www.google.com/maps/x", "https://www.google.co.in/maps/x", "https://maps.google.com/?q=x"]) {
      assert.equal(await resolveUrl(url), url);
    }
  } finally {
    globalThis.fetch = real;
  }
});

test("resolveUrl checks every redirect hop, not just the first host", async () => {
  const real = globalThis.fetch;
  const seen: string[] = [];
  const hops: Record<string, string> = {
    "https://maps.app.goo.gl/ok": "https://www.google.com/maps/place/x/@30.2,77.0,17z",
    "https://goo.gl/bad": "http://169.254.169.254/latest",
  };
  globalThis.fetch = (async (u: string) => {
    seen.push(u);
    return hops[u] ? { url: u, status: 302, headers: new Headers({ location: hops[u] }) } : { url: u, status: 200, headers: new Headers() };
  }) as any;
  try {
    assert.equal(await resolveUrl("https://maps.app.goo.gl/ok"), "https://www.google.com/maps/place/x/@30.2,77.0,17z");
    await assert.rejects(resolveUrl("https://goo.gl/bad"), /not a Google Maps link/);
    assert.ok(!seen.includes("http://169.254.169.254/latest"), "fetched the off-site redirect target");
  } finally {
    globalThis.fetch = real;
  }
});

test("resolveUrl accepts only domains Google owns, not every google.<country> name", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string) => ({ url: u, status: 200, headers: new Headers() })) as any;
  try {
    // Not Google's: on 2027-01-02 these pointed at 192.168.1.1, 127.0.0.1, a parking page and another company's server.
    for (const host of ["google.com.si", "google.co.mn", "google.com.in", "www.google.co.cz", "maps.google.su"]) {
      await assert.rejects(resolveUrl(`http://${host}/maps`), /not a Google Maps link/, host);
    }
    for (const host of ["maps.google.co.in", "www.google.com.au", "www.google.de", "google.co.uk", "www.google.cat", "WWW.GOOGLE.COM"]) {
      assert.ok(await resolveUrl(`https://${host}/maps`), host);
    }
  } finally {
    globalThis.fetch = real;
  }
});
