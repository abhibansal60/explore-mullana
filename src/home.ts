// The home page's client script: Today in Mullana, search, filters and the map. Reads everything from the DOM.
import { isOpen, istDate, markOpenBadges, time12 } from "./open";
import { distLabel, metres } from "./geo";
import { airBand, loadWeather } from "./weather";
import { panchang, tithiName } from "./panchang";
import { filterMap, initMap, set3D, showMe, showPin, showTown } from "./map";

const $ = (id: string) => document.getElementById(id)!;

// Today in Mullana: all dates in IST. Past events hide.
// Runs again when the app comes back to the front, so an app left open overnight moves on to the new day.
function renderToday() {
  const ist = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...o });
  const now = new Date();
  const today = istDate(now);
  const day = (s: string) => Date.parse(s + "T00:00:00Z") / 864e5;
  const hhmm = ist(now, { hour: "2-digit", minute: "2-digit", hour12: false }).replace(/^24/, "00");
  let shown = 0;
  document.querySelectorAll<HTMLElement>(".tcard").forEach((c) => {
    const { date, end, time, timeLabel } = c.dataset;
    // A timed event stays up for two hours after it starts.
    const [h, m] = (time ?? "23:59").split(":").map(Number);
    const cutoff = `${String(Math.min(h + 2, 23)).padStart(2, "0")}:${h + 2 > 23 ? "59" : String(m).padStart(2, "0")}`;
    const past = end! < today || (end! === today && date === end && hhmm > cutoff);
    // The next two weeks only; the festivals page has the rest of the year.
    const n = Math.max(0, day(date!) - day(today));
    c.hidden = past || n > 14 || shown >= 6;
    if (c.hidden) return;
    shown++;
    const at = timeLabel ? `, ${timeLabel}` : "";
    const d = new Date(Date.parse(date! + "T06:00:00Z"));
    const label = n === 0 ? (date! < today ? "On now" : "Today") : n === 1 ? "Tomorrow" : n < 7 ? ist(d, { weekday: "long" }) : ist(d, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
    c.querySelector(".twhen")!.textContent = label + at;
  });
  // Tithi for the day: the section always has this, so it never hides.
  const p = panchang(today);
  const t = tithiName(p.tithi);
  $("pc-hi").textContent = t.hi;
  $("pc-en").textContent = t.en;
  const short = (s: string) => ist(new Date(Date.parse(s + "T06:00:00Z")), { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  const coming = ([["Ekadashi", p.ekadashi], ["Amavasya", p.amavasya], ["Purnima", p.purnima]] as [string, string | undefined][])
    .filter((x): x is [string, string] => !!x[1])
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([n, d]) => `${n} ${short(d)}`);
  $("pc-next").textContent = `Next: ${coming.join(", ")}`;
  const share = () => {
    const lines = [`Today in Mullana, ${$("today-date").textContent}`];
    if (!$("wx").hidden) lines.push(`${$("wx-t").textContent} ${$("wx-sky").textContent}. ${$("wx-air").textContent}`.trim());
    lines.push(`${t.hi} (${t.en})`);
    const next = [...document.querySelectorAll<HTMLElement>(".tcard:not([hidden])")].slice(0, 3)
      .map((c) => `${c.querySelector("h3")!.textContent} ${c.querySelector(".twhen")!.textContent}`);
    if (next.length) lines.push(`Coming up: ${next.join("; ")}`);
    lines.push(location.origin + "/");
    ($("tshare") as HTMLAnchorElement).href = `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
  };
  $("today").hidden = false;
  loadWeather()
    .then((w) => {
      $("wx-t").textContent = `${w.temp}°`;
      $("wx-unit").textContent = "";
      $("wx-sky").textContent = w.rain ? `${w.sky}, rain likely around ${time12(w.rain)}` : w.sky;
      $("wx-more").textContent = `High ${w.max}°, low ${w.min}°. Sunrise ${time12(w.sunrise)}, sunset ${time12(w.sunset)}`;
      if (w.pm25 != null) $("wx-air").textContent = `Air ${airBand(w.pm25).toLowerCase()}, PM2.5 ${w.pm25}`;
      $("wx").hidden = false;
      share();
    })
    .catch(() => {});
  $("today-date").textContent = ist(now, { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
  share();
}
renderToday();
// "Open now" moves on too: badges, tile counts and the Open now filter.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  renderToday();
  apply();
});
const q = $("q") as HTMLInputElement;
const moreH = $("more-h");
const rows = [...document.querySelectorAll<HTMLElement>(".row")];
const order = new Map(rows.map((r, i) => [r, i]));
const empty = $("empty");
const stoneN = $("stone-n");
const stoneOpen = $("stone-open");
const openBtn = $("open-now") as HTMLButtonElement;
const nearBtn = $("near-me") as HTMLButtonElement;
const nearLabel = nearBtn.querySelector("span")!;
const homeView = $("home-view");
const listView = $("list-view");
// Category names come from the tiles, so the client never imports the data module.
const categories: Record<string, { en: string; hi: string }> = {};
document.querySelectorAll<HTMLElement>(".tile").forEach((t) => {
  categories[t.dataset.cat!] = { en: t.querySelector(".en")!.textContent!, hi: t.querySelector(".hi")!.textContent! };
});
let cat = "";
let openOnly = false;
let me: [number, number] | undefined;
let map: Awaited<ReturnType<typeof initMap>> | undefined;
let inList = false;

// Unchecked places have no hours, so they never count as open.
const rowOpen = (r: HTMLElement) => {
  const b = r.querySelector<HTMLElement>(".open-badge");
  return !!b && isOpen(b.dataset.open!, b.dataset.close!);
};

// Open counts on the category tiles.
function markTiles() {
  document.querySelectorAll<HTMLElement>(".tile").forEach((t) => {
    const n = rows.filter((r) => r.dataset.cat === t.dataset.cat && rowOpen(r)).length;
    t.querySelector(".tile-open")!.textContent = n ? `, ${n} open now` : "";
  });
}

function apply() {
  // Every open/closed label moves together, so a badge never disagrees with the Open now filter.
  markOpenBadges();
  markTiles();
  const term = q.value.trim();
  const terms = term.toLowerCase().split(/\s+/).filter(Boolean);
  const visible: string[] = [];
  let openCount = 0;
  for (const r of rows) {
    const open = rowOpen(r);
    const show =
      (!cat || r.dataset.cat === cat) && (!openOnly || open) && terms.every((t) => r.dataset.search!.includes(t));
    r.hidden = !show;
    if (show) {
      visible.push(r.dataset.slug!);
      if (open) openCount++;
    }
  }
  // Guide pages answer searches like "train" or "112" that no shop does.
  let guideHits = 0;
  document.querySelectorAll<HTMLElement>(".gm").forEach((g) => {
    const words = g.dataset.search!.split(/\s+/);
    g.hidden = term.length < 2 || !terms.every((t) => words.some((w) => w.startsWith(t)));
    if (!g.hidden) guideHits++;
  });
  empty.hidden = visible.length > 0 || guideHits > 0;
  moreH.hidden = !rows.some((r) => r.classList.contains("place") && !r.hidden);
  stoneN.textContent = `${visible.length} ${visible.length === 1 ? "place" : "places"}`;
  stoneOpen.textContent = openCount ? `${openCount} open now` : "";
  if (map) filterMap(map, visible);

  // Grid until there is a category, a search or a filter; then the list.
  const list = !!(cat || term || openOnly || me);
  homeView.hidden = list;
  listView.hidden = !list;
  // Inside one category its name on every row is noise.
  listView.classList.toggle("in-cat", !!cat);
  if (list) {
    const c = categories[cat];
    const title = $("l-title");
    title.textContent = term ? `Results for “${term}”` : c ? c.en : openOnly ? "Open now" : "Nearest first";
    if (!term && c) {
      const hi = document.createElement("span");
      hi.lang = "hi";
      hi.textContent = c.hi;
      title.append(hi);
    }
    $("l-count").textContent = `${visible.length} ${visible.length === 1 ? "place" : "places"}`;
  }
  if (list !== inList) {
    inList = list;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function sortByDistance() {
  const d = me ? new Map(rows.map((r) => [r, metres(me!, [+r.dataset.lat!, +r.dataset.lng!])])) : undefined;
  for (const r of rows) {
    const el = r.querySelector<HTMLElement>(".dist")!;
    el.textContent = d ? distLabel(d.get(r)!) : "";
    el.hidden = !d;
  }
  [...rows].sort((a, b) => (d ? d.get(a)! - d.get(b)! : order.get(a)! - order.get(b)!)).forEach((r) => r.parentElement!.append(r));
}

function setNear(on: boolean) {
  nearBtn.setAttribute("aria-pressed", String(on));
  nearLabel.textContent = on ? "Nearest first" : "Near me";
  if (!on) me = undefined;
  sortByDistance();
  apply();
}

// The hash is the category: #food opens it, no hash is the grid.
function fromHash() {
  const h = location.hash.slice(1);
  cat = Object.hasOwn(categories, h) ? h : "";
  apply();
}
addEventListener("hashchange", fromHash);
// Also drops ?q=, so a reload after reset doesn't bring an old search back.
const clearHash = () => history.pushState(null, "", location.pathname);

q.addEventListener("input", apply);
openBtn.addEventListener("click", () => {
  openOnly = !openOnly;
  openBtn.setAttribute("aria-pressed", String(openOnly));
  apply();
});
nearBtn.addEventListener("click", () => {
  if (me) return setNear(false);
  nearLabel.textContent = "Finding you…";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      me = [pos.coords.latitude, pos.coords.longitude];
      setNear(true);
      if (map) showMe(map, me[1], me[0]);
    },
    () => (nearLabel.textContent = "Location is off"),
    { enableHighAccuracy: true, timeout: 10000 },
  );
});

// Reset everything back to the grid. The stone also looks at the whole town again.
function reset() {
  q.value = "";
  cat = "";
  openOnly = false;
  openBtn.setAttribute("aria-pressed", "false");
  rows.forEach((r) => r.classList.remove("picked"));
  if (location.hash || location.search) clearHash();
  setNear(false);
}
$("back").addEventListener("click", (e) => {
  e.preventDefault();
  reset();
});
$("home").addEventListener("click", () => {
  reset();
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (map) showTown(map);
});

// /?q=sim opens with that search, so guide pages can link straight to a search.
q.value = new URLSearchParams(location.search).get("q") ?? "";
fromHash();

// Tapping a pin closes the map (on phones) and opens that place's row.
function pick(slug: string) {
  const row = document.querySelector<HTMLElement>(`.row[data-slug="${slug}"]`);
  if (!row) return;
  const fromMap = app.classList.contains("map-on");
  app.classList.remove("map-on");
  // From the grid, open the pin's category first so its row exists on screen.
  // The map's own history entry is replaced, so Back goes where it did before the map.
  if (listView.hidden) {
    cat = row.dataset.cat!;
    history[fromMap ? "replaceState" : "pushState"](null, "", `#${cat}`);
    apply();
  } else if (fromMap) history.replaceState(null, "", location.href);
  rows.forEach((r) => r.classList.toggle("picked", r === row));
  row.scrollIntoView({ behavior: "smooth", block: "start" });
}

// The map downloads only when first needed: always on wide screens, on phones when opened.
const app = $("app");
const el = $("map");
const wide = matchMedia("(min-width: 900px)");
let loading: Promise<Awaited<ReturnType<typeof initMap>> | undefined> | undefined;
function ensureMap() {
  loading ??= initMap(el, JSON.parse(el.dataset.points!), pick)
    .then((m) => {
      map = m;
      m.on("load", apply);
      // 3D pulls ~1 MB of buildings, so only offer it on phones that can take it.
      const mem = (navigator as any).deviceMemory;
      const three = $("three") as HTMLButtonElement;
      if (!mem || mem >= 3) {
        three.hidden = false;
        three.setAttribute("aria-pressed", "false");
        three.addEventListener("click", () => {
          const on = three.getAttribute("aria-pressed") !== "true";
          set3D(m, on);
          three.setAttribute("aria-pressed", String(on));
          three.querySelector("span")!.textContent = on ? "2D" : "3D";
        });
      }
      return m;
    })
    .catch((e) => {
      console.error(e);
      el.innerHTML = '<p style="padding:90px 20px 0;color:var(--muted)">The map needs a newer browser. Every place is in the list.</p>';
      return undefined;
    });
  return loading;
}
// Opening the map adds a history entry, so the phone's Back button closes it.
function openMap() {
  if (wide.matches) return ensureMap();
  if (!app.classList.contains("map-on")) {
    app.classList.add("map-on");
    history.pushState({ map: 1 }, "", location.href);
  }
  return ensureMap().then((m) => (m?.resize(), m));
}
const closeMap = () => history.state?.map ? history.back() : app.classList.remove("map-on");
addEventListener("popstate", () => !history.state?.map && app.classList.remove("map-on"));
$("map-open").addEventListener("click", () => openMap());
$("map-close").addEventListener("click", closeMap);
addEventListener("keydown", (e) => e.key === "Escape" && app.classList.contains("map-on") && closeMap());
if (wide.matches) ensureMap();
wide.addEventListener("change", (e) => e.matches && ensureMap());

document.querySelectorAll<HTMLElement>(".tmap").forEach((b) =>
  b.addEventListener("click", async () => {
    const m = await openMap();
    const at = () => showPin(m!, b.dataset.pin!, +b.dataset.lng!, +b.dataset.lat!);
    if (!m) pick(b.dataset.pin!);
    else if (!at()) m.once("load", at);
  }),
);
