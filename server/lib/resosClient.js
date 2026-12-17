/**
 * Minimal ResOS API client. Mirrors clubsteward's proven integration:
 * Basic auth with `base64(apiKey + ":")`, base https://api.resos.com.
 * Used server-side only (the API key never leaves Team).
 */

// Both venues are Mountain time. ResOS reads naive date-times as the venue's
// own clock, so anything we send it has to be built in this zone.
const VENUE_TZ = 'America/Denver';

const authHeader = (apiKey) => `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`;

// ResOS endpoints live under /v1. Normalize whatever base is stored so we always
// hit https://api.resos.com/v1 (a bare base returns ResOS's HTML landing page).
const apiRoot = (base) => `${base.replace(/\/+$/, '').replace(/\/v1$/i, '')}/v1`;

async function resosFetch(base, apiKey, pathWithQuery, { method = 'GET', body } = {}) {
  const res = await fetch(`${apiRoot(base)}${pathWithQuery}`, {
    method,
    headers: {
      Authorization: authHeader(apiKey),
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

/** Validate a key by making a tiny authenticated request. */
export async function ping(base, apiKey) {
  try {
    const r = await resosFetch(base, apiKey, '/bookings?skip=0&limit=1');
    if (r.ok) return { ok: true };
    return { ok: false, status: r.status, message: typeof r.data === 'string' ? r.data.slice(0, 160) : (r.data?.message || `HTTP ${r.status}`) };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

/**
 * Bookable times for a date + party size, straight from ResOS.
 *
 * ResOS already owns all of this: its own opening hours, seating interval,
 * booking duration (including per-party-size durations), max bookings/guests,
 * and which times are bookable online. Asking it directly means we stop keeping
 * a second, drifting copy of the schedule in kindred_web.hours and stop
 * inventing rules like "the last booking is one slot before closing".
 *
 * Returns { times, closed }: `closed` distinguishes "no opening hours that day"
 * from "open but nothing left", which the picker words differently.
 */
/**
 * Custom booking questions configured in ResOS (e.g. "Receive Newsletter?"),
 * for the slot being booked. Only fields whose activeFlows include 'booking'
 * come back; others exist for ResOS's own flows and don't belong on our form.
 *
 * Pass date (and time, if known) to get the questions that actually apply —
 * see below for why the flag-based shortcut doesn't work.
 */
export async function customFields(base, apiKey, { date, time, people = 2 } = {}) {
  // ResOS attaches a custom field to opening hours, not to the restaurant. A
  // field can therefore apply to Saturday brunch and not to Tuesday lunch, and
  // the only place that mapping is exposed is `activeCustomFields` on each
  // opening hour in the booking flow. So ask about the actual slot being booked.
  //
  // The /customFields list below cannot answer this: it carries
  // `defaultOnAllOpeningHours`, which is true only when someone ticked "all
  // opening hours" at creation. We filtered on that flag, and it silently hid
  // every field attached to specific hours instead — which is how the Creek's
  // two questions, correctly configured, never appeared on the site.
  if (date) {
    const r = await resosFetch(base, apiKey, `/bookingFlow/times?date=${date}&people=${people}`);
    if (r.ok && Array.isArray(r.data)) {
      // A date can run several opening hours at once. If we know the time, take
      // the ones actually offering it; otherwise union them, since showing a
      // question that turns out not to apply beats dropping one that does.
      const matching = time ? r.data.filter((oh) => (oh.availableTimes || []).includes(time)) : [];
      const hours = matching.length ? matching : r.data;
      const byId = new Map();
      for (const oh of hours) for (const f of oh.activeCustomFields || []) byId.set(f._id, f);
      return shapeFields([...byId.values()]);
    }
    // Fall through on a failed lookup: stale questions beat none.
  }

  const r = await resosFetch(base, apiKey, '/customFields');
  if (!r.ok) throw new Error(`ResOS customFields HTTP ${r.status}`);
  return shapeFields((Array.isArray(r.data) ? r.data : []).filter((f) => f.defaultOnAllOpeningHours));
}

function shapeFields(all) {
  return all
    .filter((f) => (f.activeFlows || []).includes('booking'))
    .sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))
    .map((f) => ({
      id: f._id,
      name: f.name,
      label: f.label || f.name,
      helptext: f.helptext || null,
      type: f.type,                       // 'radio' | 'checkbox'
      required: !!f.isRequired,
      options: (f.multipleChoiceSelections || []).map((o) => ({ id: o._id, name: o.name })),
    }));
}

// HHMM integer (e.g. 1200, 1630) → "12 PM", "4:30 PM".
function fmtHM(hhmm) {
  const n = Number(hhmm);
  if (!Number.isFinite(n)) return '';
  const h = Math.floor(n / 100), m = n % 100;
  const ap = h < 12 ? 'AM' : 'PM';
  const hh = (h % 12) || 12;
  return m ? `${hh}:${String(m).padStart(2, '0')} ${ap}` : `${hh} ${ap}`;
}
function hoursRange(def) {
  const o = fmtHM(def?.open), c = fmtHM(def?.close);
  return o && c ? `${o} – ${c}` : '';
}

// /openingHours defs, cached briefly per API key — carries the native `special`
// (date-specific override) flag that /bookingFlow/times leaves off each block.
const _ohCache = new Map();
export async function openingHoursDefs(base, apiKey) {
  const hit = _ohCache.get(apiKey);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.defs;
  const r = await resosFetch(base, apiKey, '/openingHours');
  const arr = r.ok && Array.isArray(r.data) ? r.data : (r.data?.data || []);
  const defs = new Map(arr.map((x) => [x._id, x]));
  _ohCache.set(apiKey, { at: Date.now(), defs });
  return defs;
}

function sortTimes(arr) {
  return [...new Set((arr || []).filter((t) => /^\d{1,2}:\d{2}$/.test(t)))]
    .sort((a, b) => {
      const [ah, am] = a.split(':').map(Number);
      const [bh, bm] = b.split(':').map(Number);
      return ah * 60 + am - (bh * 60 + bm);
    })
    .map((t) => (t.length === 4 ? `0${t}` : t));
}

/* ------------------------------------------------- ResOS "experiences" ----
 *
 * An experience is a ticketed sitting with its own prepayment, and
 * /bookingFlow/times does not return one — with or without onlyBookableOnline,
 * and there is no /experiences endpoint. That is not a gap we can shrug at:
 * every ticketed evening we run is an experience, and the reservation page was
 * showing those nights as if nothing were on, with the last slot at whatever
 * time the tasting room shuts.
 *
 * ResOS's own booking page obviously knows about them, and it is served by a
 * second, unauthenticated API on the restaurant's booking host rather than
 * api.resos.com:
 *
 *   /api/booking/getBookableAreas?restaurantId&date&people&experienceId
 *   /api/booking/getAvailableTimesAtDate?restaurantId&people&date&areaId&openingHourId
 *
 * The second takes the EXPERIENCE id as openingHourId and answers with the
 * block, its availableTimes and its payment terms. That is what the widget
 * itself asks, so the answer is the same one a guest gets.
 *
 * It is undocumented, so everything here fails soft: any error and the date
 * simply comes back without its experiences, exactly as before.
 */

/**
 * The restaurant's own booking-host slug, e.g. "kindred-vineyards-winery".
 *
 * Not exposed by any endpoint directly, but every booking carries the
 * restaurant it belongs to — so one booking answers it, and the answer is
 * cached for the life of the process because it never changes.
 */
const _slugCache = new Map();
export async function restaurantSlug(base, apiKey) {
  if (_slugCache.has(apiKey)) return _slugCache.get(apiKey);
  let slug = null;
  try {
    const r = await resosFetch(base, apiKey, '/bookings?skip=0&limit=1');
    const list = Array.isArray(r.data) ? r.data : (r.data?.data || []);
    slug = list[0]?.restaurant?.slug || null;
  } catch { /* leave null — experiences just stay hidden */ }
  _slugCache.set(apiKey, slug);
  return slug;
}

/** The restaurant's booking host, e.g. https://kindred.resos.com. */
const widgetHost = (slug) => `https://${String(slug).replace(/[^a-z0-9-]/gi, '')}.resos.com`;

async function widgetJson(host, path) {
  const r = await fetch(host + path, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`ResOS widget ${path.split('?')[0]} → ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

/**
 * For each slot, is the noted area the ONLY place left to sit?
 *
 * ResOS seats by area priority: Inside is 10 and the Firepit Patio 5, so while
 * a single indoor table is free that is where the guest goes. Warning them
 * about outdoor seating in that case is simply wrong, and a warning that cries
 * wolf on every ordinary night is one nobody reads on the night it is true.
 *
 * So the warning is earned per TIME, not per sitting: it applies only to slots
 * where every non-noted table is taken and the booking must therefore land
 * outside. Worked out from the day's bookings rather than from
 * availableTables, whose `booked` flag cannot be trusted (see
 * candidateTablesInAreas).
 *
 * @returns {Promise<Map<string, Set<string>>>} area id → the slot times at
 *   which that area is the only option. Empty map if we cannot tell, which
 *   leaves the warning off rather than guessing.
 */
async function slotsOnlyInArea(base, apiKey, { date, people, areaIds, slotsByArea, siblingsByArea, durationMins }) {
  const out = new Map();
  if (!areaIds.length) return out;
  let areas = [];
  try {
    const r = await resosFetch(base, apiKey, '/tables');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    areas = Array.isArray(r.data) ? r.data : r.data?.data || [];
  } catch (e) {
    console.warn('[resos] tables unreadable, no area warnings:', e.message);
    return out;
  }

  const live = [];
  try {
    const days = [date, new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)];
    for (const d of days) {
      const r = await resosFetch(base, apiKey, `/bookings?fromDateTime=${d}T00:00&toDateTime=${d}T23:59&limit=100`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      for (const b of (Array.isArray(r.data) ? r.data : r.data?.data || [])) {
        if (['deleted', 'canceled', 'cancelled', 'noShow'].includes(String(b?.status))) continue;
        live.push(b);
      }
    }
  } catch (e) {
    console.warn('[resos] bookings unreadable, no area warnings:', e.message);
    return out;
  }

  const fits = (t) => t.bookableOnline && Number(t.seatsMax) >= Number(people);
  for (const areaId of areaIds) {
    const noted = (areas.find((a) => a._id === areaId)?.tables || []).filter(fits);
    if (!noted.length) continue;
    // Everywhere else the SITTING could seat them. This has to come from the
    // sitting's own areas: filtering by the areas we are warning about left
    // Inside out of the comparison entirely, so every slot looked
    // outside-only and the warning fired on nights with a dozen free indoor
    // tables.
    const siblings = siblingsByArea.get(areaId) || new Set();
    const elsewhere = areas
      .filter((a) => a._id !== areaId && a.bookableOnline && siblings.has(a._id))
      .flatMap((a) => (a.tables || []).filter(fits));

    const hits = new Set();
    for (const time of (slotsByArea.get(areaId) || [])) {
      const start = localToEpoch(date, time);
      if (!Number.isFinite(start)) continue;
      const end = start + durationMins * 60000;
      const taken = new Set();
      for (const b of live) {
        const bs = Date.parse(b?.dateTime) || localToEpoch(String(b?.date || '').slice(0, 10), b?.time);
        if (!Number.isFinite(bs)) continue;
        const be = bs + (Number(b?.duration) || durationMins) * 60000;
        if (be <= start || bs >= end) continue;
        for (const t of (b.tables || [])) taken.add(t?._id || t);
      }
      const insideFree = elsewhere.some((t) => !taken.has(t._id));
      const notedFree = noted.some((t) => !taken.has(t._id));
      if (!insideFree && notedFree) hits.add(time);
    }
    if (hits.size) out.set(areaId, hits);
  }
  return out;
}

/**
 * Guest-facing notes for each seating area, by area id.
 *
 * Only the widget's own endpoint carries these. The authenticated `/tables`
 * returns `internalNote`, which is for staff and is empty here — the text a
 * guest needs ("This is OUTSIDE heated Seating... Seats cannot be substituted
 * with indoor seating") lives solely on the widget's getBookableAreas.
 *
 * Why it matters: a sitting is not restricted to one area. The Creek's weekly
 * "Wine Lounge" blocks draw on Inside AND Firepit Patio, so a guest booking an
 * ordinary night can be seated outdoors in December having been told nothing.
 * Four parties were on firepit tables on 17 Dec for exactly that reason. The
 * note belongs to the AREA, so it has to be pulled in and shown against every
 * sitting that can reach that area, not only the one sitting named after it.
 *
 * Cached for five minutes: it changes about as often as the furniture.
 */
const _areaNoteCache = new Map();
export async function areaNotes(base, apiKey) {
  const hit = _areaNoteCache.get(apiKey);
  if (hit && hit.until > Date.now()) return hit.map;
  const map = new Map();
  try {
    const slug = await restaurantSlug(base, apiKey);
    if (slug) {
      const r = await resosFetch(base, apiKey, '/bookings?skip=0&limit=1');
      const list = Array.isArray(r.data) ? r.data : (r.data?.data || []);
      const restaurantId = list[0]?.restaurantId;
      if (restaurantId) {
        const today = localDay(new Date().toISOString());
        const areas = await widgetJson(widgetHost(slug),
          `/api/booking/getBookableAreas?restaurantId=${encodeURIComponent(restaurantId)}`
          + `&date=${encodeURIComponent(today)}&people=2`);
        // Priorities come from the authenticated side; the widget omits them.
        let prio = new Map();
        try {
          const t = await resosFetch(base, apiKey, '/tables');
          for (const a of (Array.isArray(t.data) ? t.data : t.data?.data || []))
            if (a.bookableOnline) prio.set(a._id, Number(a.bookingPriority) || 0);
        } catch { /* priorities are a nicety; the notes still work without */ }
        const top = Math.max(0, ...prio.values());
        for (const a of (Array.isArray(areas) ? areas : [])) {
          const note = String(a?.note || '').replace(/\s+/g, ' ').trim();
          if (!a?._id || !note) continue;
          map.set(a._id, {
            id: a._id,
            name: String(a.name || '').trim(),
            note,
            // ResOS fills the highest-priority area first, so that is simply
            // where people sit: its note is ordinary information ("All
            // Reservations are for 90 minutes"), not a warning. A note on any
            // other area describes somewhere a guest gets put only once the
            // first is full, which is the case worth shouting about.
            everyday: prio.has(a._id) && prio.get(a._id) === top,
          });
        }
      }
    }
  } catch (e) {
    // A missing note must never stop times being offered.
    console.warn('[resos] area notes unavailable:', e.message);
  }
  _areaNoteCache.set(apiKey, { map, until: Date.now() + 5 * 60 * 1000 });
  return map;
}

/** The local calendar day a stored instant falls on, in the vineyard's zone. */
function localDay(iso, tz = 'America/Denver') {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

/**
 * Experience sittings bookable on a date, as sections shaped like the ordinary
 * ones so the website can render them side by side.
 *
 * `bookUrl` is the difference: an experience takes a prepayment, which our own
 * booking form cannot collect, so these slots send the guest to ResOS to pay
 * rather than into our form.
 */
export async function experienceTimes(base, apiKey, { people, date, slug }) {
  if (!slug) return [];
  const host = widgetHost(slug);
  const defs = await openingHoursDefs(base, apiKey);

  // Candidates: active blocks carrying an experience, on this calendar day.
  const seen = new Set();
  const candidates = [];
  for (const o of defs.values()) {
    const expId = o?.experience?.id;
    if (!expId || o.active === false || o.experience.active === false) continue;
    if (!o.date || localDay(o.date) !== date) continue;
    if (seen.has(expId)) continue;          // tiers share one experience listing
    seen.add(expId);
    candidates.push({ expId, restaurantId: o.restaurantId });
  }
  if (!candidates.length) return [];

  const out = [];
  for (const c of candidates) {
    try {
      const areas = await widgetJson(host,
        `/api/booking/getBookableAreas?restaurantId=${encodeURIComponent(c.restaurantId)}` +
        `&date=${encodeURIComponent(date)}&people=${encodeURIComponent(people)}` +
        `&experienceId=${encodeURIComponent(c.expId)}`);
      for (const area of (Array.isArray(areas) ? areas : [])) {
        const blocks = await widgetJson(host,
          `/api/booking/getAvailableTimesAtDate?restaurantId=${encodeURIComponent(c.restaurantId)}` +
          `&people=${encodeURIComponent(people)}&date=${encodeURIComponent(date)}` +
          `&areaId=${encodeURIComponent(area._id)}&openingHourId=${encodeURIComponent(c.expId)}`);
        for (const b of (Array.isArray(blocks) ? blocks : [])) {
          const slots = sortTimes(b.availableTimes);
          if (!slots.length) continue;
          const def = defs.get(b._id) || {};
          const pay = b.payment?.active ? b.payment : null;
          out.push({
            title: String(b.name || '').trim(),
            special: true,
            experience: true,
            hours: hoursRange(def),
            note: String(b.note || def.note || '').trim(),
            slots,
            // Per guest, so the page can say what a table of four actually costs.
            price: pay ? { amount: pay.amount, per: pay.amountPer || 'guest' } : null,
            bookUrl: `${host}/booking/people/${encodeURIComponent(people)}/date/${encodeURIComponent(date)}?experience=${encodeURIComponent(c.expId)}`,
          });
        }
      }
    } catch (e) {
      console.warn(`[resos] experience ${c.expId} on ${date}: ${e.message}`);
    }
  }
  return out;
}

export async function availableTimes(base, apiKey, { people, date }) {
  const q = `/bookingFlow/times?people=${encodeURIComponent(people)}` +
    `&date=${encodeURIComponent(date)}&onlyBookableOnline=true`;
  const r = await resosFetch(base, apiKey, q);
  if (!r.ok) throw new Error(`ResOS availableTimes HTTP ${r.status}`);
  const blocks = Array.isArray(r.data) ? r.data : (r.data?.data || []);

  // Each opening-hours block is its own section with its own bookable slots — its
  // interval and capacity differ, so a day can offer "Regular Reservations" every
  // 30 min AND a "Wine Club Release" at just 4:00 & 5:30. Keep them separate for
  // display; the merged `times` is only for the "any time bookable?" checks.
  let defs;
  try { defs = await openingHoursDefs(base, apiKey); } catch { defs = new Map(); }
  // Notes that belong to the SEATING AREAS a sitting can draw on, not to the
  // sitting itself. Without these a guest booking an ordinary Creek night can
  // be put at a firepit table in December having been warned of nothing, which
  // is what happened to four parties on 17 Dec.
  let notes;
  try { notes = await areaNotes(base, apiKey); } catch { notes = new Map(); }
  const sections = blocks
    .map((b) => {
      const def = defs.get(b?._id) || {};
      // An empty `areas` means the sitting draws on every area, so every note
      // applies. Named areas narrow it to those.
      const ids = (def.areas || []).length ? def.areas : [...notes.keys()];
      const warnings = ids
        .map((id) => notes.get(id))
        .filter(Boolean)
        .map((a) => ({
          areaId: a.id,
          area: a.name,
          note: a.note,
          // 'info' sits quietly under the sitting; 'warn' gets the loud box.
          level: a.everyday ? 'info' : 'warn',
          // Whether the note covers the whole sitting or only part of it. A
          // sitting restricted to one noted area seats everyone there; one that
          // also reaches Inside only *might*, and saying "you will be outside"
          // when they may well be indoors is its own kind of wrong.
          all: ids.length === 1,
        }));
      return {
        areaNotes: warnings,
        // The website sends this back when a guest books, so we can file the
        // booking under the sitting they actually chose and seat them in that
        // sitting's area. Without it two sittings at the same time are
        // indistinguishable and ResOS seats by area priority instead.
        id: String(b?._id || ''),
        title: String(b?.name || '').trim(),
        special: def.special === true,
        hours: hoursRange(def),
        note: String(b?.note || '').trim() || String(def.note || '').trim(),
        slots: sortTimes(b?.availableTimes),
      };
    })
    .filter((s) => s.slots.length);

  // Keep a warning only for the times it is actually true of. ResOS fills the
  // higher-priority area first, so while an indoor table is free that is where
  // the guest goes and the outdoor note is simply wrong. A warning shown on
  // every ordinary night is one nobody reads on the night it matters.
  if (sections.some((s) => s.areaNotes.length)) {
    const slotsByArea = new Map();
    const duration = Math.max(60, ...sections.map((s) =>
      Number(defs.get(s.id)?.seating?.duration) || 0)) || 120;
    const siblingsByArea = new Map();
    for (const sec of sections) {
      const secAreas = (defs.get(sec.id)?.areas || []);
      for (const w of sec.areaNotes) {
        if (w.level === 'info') continue;  // always shown, never timed
        if (w.all) continue;            // the whole sitting is in that area
        const prev = slotsByArea.get(w.areaId) || [];
        slotsByArea.set(w.areaId, [...prev, ...sec.slots]);
        const sib = siblingsByArea.get(w.areaId) || new Set();
        for (const id of secAreas) if (id !== w.areaId) sib.add(id);
        siblingsByArea.set(w.areaId, sib);
      }
    }
    let onlyIn = new Map();
    if (slotsByArea.size) {
      try {
        onlyIn = await slotsOnlyInArea(base, apiKey, {
          date, people, durationMins: duration,
          areaIds: [...slotsByArea.keys()], siblingsByArea,
          slotsByArea: new Map([...slotsByArea].map(([k, v]) => [k, [...new Set(v)]])),
        });
      } catch (e) { console.warn('[resos] could not time the area warnings:', e.message); }
    }
    for (const sec of sections) {
      sec.areaNotes = sec.areaNotes
        .map((w) => {
          if (w.level === 'info' || w.all) return w;
          const hits = onlyIn.get(w.areaId);
          if (!hits) return null;       // indoors is free throughout — no warning
          const when = sec.slots.filter((t) => hits.has(t));
          return when.length ? { ...w, slots: when, all: when.length === sec.slots.length } : null;
        })
        .filter(Boolean);
    }
  }

  const times = sortTimes(sections.flatMap((s) => s.slots));
  const seenTitle = new Set();
  const specials = sections
    .filter((s) => s.special && s.title && !seenTitle.has(s.title) && seenTitle.add(s.title))
    .map((s) => ({ title: s.title, hours: s.hours, note: s.note }));

  return { times, closed: blocks.length === 0, sections, specials };
}

/** Tables free for a party size within a datetime window. Returns [] on failure. */
export async function availableTables(base, apiKey, { people, fromDateTime, toDateTime }) {
  const q = `/bookingFlow/availableTables?people=${encodeURIComponent(people)}` +
    `&fromDateTime=${encodeURIComponent(fromDateTime)}&toDateTime=${encodeURIComponent(toDateTime)}&returnAllTables=false`;
  const r = await resosFetch(base, apiKey, q);
  if (!r.ok) throw new Error(`ResOS availableTables HTTP ${r.status}`);
  const d = r.data;
  const list = Array.isArray(d) ? d : (d?.availableTables || d?.available || d?.tables || d?.data || []);
  // A table is bookable if not explicitly flagged booked/unavailable.
  return list.filter((t) => t && t.booked !== true && t.available !== false);
}

/**
 * An instant from a venue-local wall clock, DST and all.
 *
 * Needed because ResOS speaks two different dialects of time: the booking and
 * availability endpoints read naive strings as the VENUE'S local clock, while
 * the booking records they return carry real UTC instants. Mixing the two is
 * how an evening of bookings once read as empty.
 */
function localToEpoch(date, time, tz = VENUE_TZ) {
  const naive = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(naive)) return NaN;
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const readBack = (ms) => {
    const p = Object.fromEntries(dtf.formatToParts(new Date(ms))
      .filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}:${p.second}Z`);
  };
  // Two passes settle it either side of a DST boundary.
  let guess = naive;
  for (let i = 0; i < 3; i++) guess = naive + (guess - readBack(guess));
  return guess;
}

/** An instant back as the venue's own `YYYY-MM-DDTHH:MM:SS`, which is what ResOS wants. */
function epochToLocalNaive(ms, tz = VENUE_TZ) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}:${p.second}`;
}

/**
 * Tables inside a sitting's own areas that could seat this party, best fit
 * first. An ORDERED LIST rather than a single pick, because the caller has to
 * be able to try the next one.
 *
 * Why any of this is needed: ResOS assigns a table itself, by AREA PRIORITY,
 * and pays no attention to the areas the sitting is restricted to. The Creek
 * has Inside at priority 10 and Firepit Patio at 5, so a booking filed under
 * "New Year's Eve Firepit Seating" was seated at B2 Inside — verified against
 * live bookings on 15 Dec. The sitting was right and the seat was wrong, which
 * is worse than offering no choice at all when the firepit note promises
 * outdoor seating that "cannot be substituted with indoor seating".
 *
 * `areaId` on the booking does not help: the API accepts it, stores nothing and
 * changes nothing. Naming the table is the only thing that holds it.
 *
 * TWO TRAPS, both of which clubsteward hit first and documented:
 *
 *   - the window is the VENUE'S clock, not UTC. Sent as UTC it lands outside
 *     service hours, finds nothing booked there and reports every table free.
 *   - `availableTables` does not exclude tables that already have an
 *     overlapping booking; it answers "what could seat this party" only. Its
 *     `booked` flag read false for a table booked for that very window, tested
 *     on 15 Dec. The bookings are the only reliable account of what is taken,
 *     so they are what we check.
 *
 * ResOS does refuse a clash outright — 422 "table not available at time" — so a
 * table taken in the moment between this call and the booking cannot be
 * double-sold. It surfaces as a rejected booking, which is why the caller gets
 * a list and works down it.
 *
 * @param {string[]} areas area ids the sitting is restricted to; [] means the
 *   sitting draws on every area, where ResOS's own choice is already right.
 * @returns {Promise<string[]>} table ids, best fit first; empty to let ResOS seat.
 */
export async function candidateTablesInAreas(base, apiKey, { people, date, time, areas, durationMins = 120 }) {
  if (!Array.isArray(areas) || !areas.length) return [];
  const want = new Set(areas);
  const startMs = localToEpoch(date, time);
  if (!Number.isFinite(startMs)) return [];
  const endMs = startMs + durationMins * 60000;
  const from = `${date}T${time}:00`;                 // venue-local, as ResOS reads it
  const to = epochToLocalNaive(endMs);

  let list;
  try {
    const r = await resosFetch(base, apiKey,
      `/bookingFlow/availableTables?people=${encodeURIComponent(people)}`
      + `&fromDateTime=${encodeURIComponent(from)}&toDateTime=${encodeURIComponent(to)}`
      + `&returnAllTables=false`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    list = Array.isArray(r.data) ? r.data : r.data?.data || [];
  } catch (e) {
    console.warn('[resos] availableTables failed, letting ResOS seat:', e.message);
    return [];
  }

  // What is actually occupied over this window. Both UTC days are read: an
  // evening sitting in Mountain time falls on the next day in UTC — 7:30pm on
  // 7 Nov is 02:30Z on the 8th — and reading one day misses the whole evening.
  const taken = new Set();
  try {
    const days = [date, new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)];
    for (const d of days) {
      const r = await resosFetch(base, apiKey,
        `/bookings?fromDateTime=${d}T00:00&toDateTime=${d}T23:59&limit=100`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      for (const b of (Array.isArray(r.data) ? r.data : r.data?.data || [])) {
        if (['deleted', 'canceled', 'cancelled', 'noShow'].includes(String(b?.status))) continue;
        const bStart = Date.parse(b?.dateTime) || localToEpoch(b?.date?.slice?.(0, 10), b?.time);
        if (!Number.isFinite(bStart)) continue;
        const bEnd = bStart + (Number(b?.duration) || durationMins) * 60000;
        if (bEnd <= startMs || bStart >= endMs) continue;   // no overlap
        for (const t of (b.tables || [])) taken.add(t?._id || t);
      }
    }
  } catch (e) {
    // Without this we cannot tell what is occupied, and handing out a taken
    // table means the guest meets a refusal. Better to let ResOS seat them.
    console.warn('[resos] bookings unreadable, letting ResOS seat:', e.message);
    return [];
  }

  return list
    .filter((t) => want.has(t.area?._id)
      && t.bookableOnline !== false
      && !taken.has(t._id)
      && Number(t.seatsMax) >= Number(people))
    .sort((a, b) => Number(a.seatsMax) - Number(b.seatsMax)
      || Number(a.bookingPriority || 0) - Number(b.bookingPriority || 0))
    .map((t) => t._id);
}

/** Create a booking. payload: { people, date 'YYYY-MM-DD', time 'HH:MM', guest:{name,email,phone}, comment } */
export async function createBooking(base, apiKey, payload) {
  const r = await resosFetch(base, apiKey, '/bookings', { method: 'POST', body: payload });
  if (!r.ok) {
    const msg = typeof r.data === 'string' ? r.data.slice(0, 200) : (r.data?.message || `HTTP ${r.status}`);
    const err = new Error(`ResOS booking failed: ${msg}`);
    err.status = r.status;
    throw err;
  }
  return r.data;
}

/**
 * Every booking in a date range, with its custom-field answers.
 *
 * Two quirks of the ResOS bookings endpoint are worth knowing, because both
 * fail quietly rather than erroring:
 *
 *  - `fromDateTime` and `toDateTime` only take effect TOGETHER. Send one alone
 *    and the filter is ignored entirely — you get the oldest bookings in the
 *    account and no indication that your range was thrown away.
 *  - `limit` is capped at 100 (that one does error), so a range wider than a
 *    week or so has to be paged.
 *
 * Paging stops on a short page, and also on a page cap, so a filter that isn't
 * doing what we think can't turn into an unbounded crawl of 4,000 bookings.
 */
export async function listBookings(base, apiKey, { from, to, maxPages = 30 } = {}) {
  const out = [];
  for (let page = 0; page < maxPages; page++) {
    const q = `/bookings?fromDateTime=${from}T00:00:00&toDateTime=${to}T23:59:59&skip=${page * 100}&limit=100`;
    const r = await resosFetch(base, apiKey, q);
    if (!r.ok) throw new Error(`ResOS bookings HTTP ${r.status}`);
    const batch = Array.isArray(r.data) ? r.data : r.data?.bookings || [];
    out.push(...batch);
    if (batch.length < 100) return out;
  }
  return out;
}

/**
 * Render one custom-field answer as something a person can read.
 *
 * ResOS stores the two field types differently, and neither is display-ready:
 * a single-choice answer is the bare option id with the resolved name alongside
 * it, and a checkbox is an array of the selections that were ticked.
 */
/**
 * Is this the newsletter question? Matched on both names because ResOS calls it
 * "Newsletter" internally and "Receive Newsletter/Event Notifications" on the
 * form, and only the label is stable across venues.
 */
export const isNewsletter = (f) => /newsletter/i.test(`${f.name || ''} ${f.label || ''}`);

/**
 * "No" is the only answer that isn't consent; blank means they were never asked.
 * Kept here beside answerText so the screen, the export and the sync cannot
 * drift into three different opinions about what a guest agreed to.
 */
export const optedIn = (text) => Boolean(text) && !/^no$/i.test(String(text).trim());

export function answerText(field) {
  const clean = (s) => String(s || '').replace(/\s*:\s*$/, '').trim();

  if (typeof field.value === 'string') return field.multipleChoiceValueName || field.value;
  if (typeof field.value === 'boolean') return field.value ? 'Yes' : 'No';

  if (Array.isArray(field.value)) {
    const ticked = field.value.filter((v) => v && v.value !== false);
    if (!ticked.length) return 'No';
    const names = ticked.map((v) => clean(v.name)).filter(Boolean);
    // A lone selection that just restates its own question means "yes" — showing
    // "Wine Club Member" under a heading of "Wine Club Member" reads as noise.
    if (names.length === 1 && clean(field.label || field.name).toLowerCase() === names[0].toLowerCase()) return 'Yes';
    return names.join(', ') || 'Yes';
  }
  return field.value == null ? '' : String(field.value);
}
