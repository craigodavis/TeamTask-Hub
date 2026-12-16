/**
 * Reservation health watch — email management when the ResOS setup has quietly
 * stopped taking bookings it was meant to take.
 *
 * Why this exists: on 15 Dec a seating area was enabled in ResOS and nothing
 * appeared on the website, because every table inside it was still switched off
 * for online booking. Nothing was broken and nothing errored — the area was
 * simply empty as far as the booking flow was concerned. Finding that out took
 * a developer and an afternoon.
 *
 * The same shape of fault had already cost real money twice over:
 *
 *   - the Wine Club Release stopped at 13 bookings, because the sitting drew on
 *     one area of twelve tables and small parties took one each
 *   - parties of 9 and more were accepted online for months, because the event
 *     area's tables were set to seat 30
 *
 * Each of those is a setting that reads as fine on its own and only misbehaves
 * in combination with another. So this looks for the combinations, not for
 * anything that announces itself as an error:
 *
 *   1. an area open for online booking whose tables are all switched off
 *   2. tables switched on inside an area that is switched off
 *   3. an upcoming sitting whose areas hold no online table at all
 *   4. an online table that seats more than the website lets anyone book
 *   5. a published event with no sitting at its start and no outside ticket link
 *
 * CAUTION, TIERS: an event sold at a club price and a public price is two
 * opening-hours blocks over the same tables, on purpose. Check 3 therefore
 * reports per sitting, grouped the way eventCapacityWatch groups them, so one
 * misconfigured night is one email rather than one per price.
 *
 * Each finding is emailed once and remembered, so a fault that nobody has got
 * to yet does not land every two hours. Fixing it clears the memory, so if it
 * ever comes back it is reported again.
 *
 * Manual: DB_HOST=localhost node lib/reservationHealthWatch.js --dry
 */
import { query } from '../db.js';
import { sendMail } from '../mail.js';
import { renderEmail } from './email/render.js';

const TZ = 'America/Denver';
const SETTING_KEY = 'reservation_health_alerted';
const SETTING_RECIPIENTS = 'event_capacity_alert_emails'; // same people as the capacity watch
const SETTING_MAX_PARTY = 'reservation_max_party';
const DEFAULT_MAX_PARTY = 8;
const HORIZON_DAYS = 60;

const auth = (apiKey) => `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`;
const apiRoot = (base) => `${(base || 'https://api.resos.com').replace(/\/+$/, '').replace(/\/v1$/i, '')}/v1`;

async function resos(cfg, path) {
  const r = await fetch(apiRoot(cfg.api_base) + path, {
    headers: { Authorization: auth(cfg.api_key), Accept: 'application/json' },
  });
  if (!r.ok) throw new Error(`ResOS ${path} → ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const asList = (d) => (Array.isArray(d) ? d : d?.data || []);

/**
 * The local calendar day an instant belongs to.
 *
 * ResOS stores a single-date block as an instant, and for an evening sitting in
 * Mountain time that instant falls on the NEXT day in UTC — 7:30pm on 7 Nov is
 * 02:30Z on the 8th. Reading the date off the front of the ISO string puts the
 * sitting on the wrong day, which is how a full evening once looked empty.
 */
function localDay(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  const g = (t) => p.find((x) => x.type === t)?.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}

const hhmm = (n) => `${String(Math.floor(n / 100)).padStart(2, '0')}:${String(n % 100).padStart(2, '0')}`;
const onlineTables = (area) => (area.tables || []).filter((t) => t.bookableOnline);
const dayName = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US',
  { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Upcoming single-date sittings, tiers grouped — same rule as the capacity watch. */
function sittings(blocks) {
  const today = localDay(new Date().toISOString());
  const horizon = new Date(Date.now() + HORIZON_DAYS * 86400000).toISOString().slice(0, 10);
  const byKey = new Map();
  for (const b of blocks) {
    if (b.active === false || !b.date) continue;
    const day = localDay(b.date);
    if (!day || day < today || day > horizon) continue;
    const key = `${day}|${b.open}|${b.close}|${[...(b.areas || [])].sort().join(',')}`;
    if (!byKey.has(key)) byKey.set(key, { day, open: b.open, close: b.close, areas: b.areas || [], tiers: [] });
    byKey.get(key).tiers.push(b);
  }
  // Identify a sitting by its blocks, not by its areas: editing the areas is the
  // usual fix, and keying on them would orphan the "already told you" entry and
  // swallow the next fault.
  for (const s of byKey.values()) s.memKey = `${s.day}|${s.tiers.map((t) => t._id).sort().join(',')}`;
  return [...byKey.values()];
}

async function maxParty() {
  try {
    const r = await query(`SELECT value FROM kindred_web.settings WHERE key = $1`, [SETTING_MAX_PARTY]);
    const n = Number(r.rows[0]?.value);
    if (Number.isFinite(n) && n > 0) return n;
  } catch { /* fall through */ }
  return DEFAULT_MAX_PARTY;
}

/* ------------------------------------------------------------- the checks */

/**
 * @returns {Array<{key:string, title:string, detail:string, fix:string}>}
 */
function checkAreas(areas, limit) {
  const out = [];

  for (const a of areas) {
    const on = onlineTables(a);

    // 1. The 15 Dec fault: area open online, every table inside it switched off.
    //    The booking flow shows nothing and reports no error.
    if (a.bookableOnline && on.length === 0) {
      const total = (a.tables || []).length;
      out.push({
        key: `area-empty|${a._id}`,
        title: `“${a.name}” is open for online booking but nothing in it can be booked`,
        detail: (total
          ? `The area is switched on, and all ${total} of its tables are switched off for online booking.`
          : `The area is switched on but has no tables in it at all.`)
          + ` Guests on the website see nothing from this area and get no error — it simply does not exist to them.`,
        fix: total
          ? `ResOS → Tables → ${a.name} → switch each table on for online booking.`
          : `ResOS → Tables → ${a.name} → add its tables, or switch the area off.`,
      });
    }

    // 2. The inverse: tables left on inside an area that is off. Harmless today,
    //    but it means switching the area on would change capacity unexpectedly.
    if (!a.bookableOnline && on.length > 0) {
      out.push({
        key: `area-off-tables-on|${a._id}`,
        title: `“${a.name}” is closed to online booking but ${on.length} of its tables are switched on`,
        detail: `Those tables cannot be booked online while the area is off. If the area is ever switched on they become bookable at once.`,
        fix: `ResOS → Tables → ${a.name} → either switch the area on, or switch those tables off.`,
      });
    }

    // 4. The >8 fault: a table set to seat more than the website lets anyone
    //    book is how parties of 9+ got in for months. Only counts where the
    //    area is actually open online — otherwise it repeats the finding above
    //    and reads as a second, separate problem when it is the same one.
    const oversized = a.bookableOnline ? on.filter((t) => Number(t.seatsMax) > limit) : [];
    if (oversized.length) {
      out.push({
        key: `oversized|${a._id}|${oversized.map((t) => t._id).sort().join(',')}`,
        title: `${oversized.length} online table${oversized.length === 1 ? '' : 's'} in “${a.name}” seat more than ${limit}`,
        detail: oversized.map((t) => `${t.name} seats up to ${t.seatsMax}`).join(', ')
          + `. The website offers parties up to ${limit}; a table seating more lets a larger booking through.`,
        fix: `ResOS → Tables → ${a.name} → set Max seats to ${limit} on those tables.`,
      });
    }
  }

  return out;
}

/** 3. An upcoming sitting that cannot seat anybody online. */
function checkSittings(blocks, areas) {
  const byId = new Map(areas.map((a) => [a._id, a]));
  const anyOnline = areas.reduce((n, a) => n + (a.bookableOnline ? onlineTables(a).length : 0), 0);
  const out = [];

  for (const s of sittings(blocks)) {
    // No areas set means "draw on all of them", which is only a fault if the
    // venue has no online tables at all — a different, louder problem.
    if (!s.areas.length) continue;

    const reachable = s.areas.reduce(
      (n, id) => n + (byId.get(id)?.bookableOnline ? onlineTables(byId.get(id)).length : 0), 0);
    if (reachable > 0) continue;

    const names = [...new Set(s.tiers.map((t) => t.name))].join(' / ');
    const areaNames = s.areas.map((id) => byId.get(id)?.name || id).join(', ');
    out.push({
      key: `sitting-unbookable|${s.memKey}`,
      title: `“${names}” on ${dayName(s.day)} has no bookable table`,
      detail: `The sitting runs ${hhmm(s.open)}–${hhmm(s.close)} and is assigned to ${areaNames}, which between them hold no table that is open for online booking. `
        + `It will show times on the website and refuse every one of them.`
        + (anyOnline ? '' : ` No area at this venue has an online table, so nothing can be booked online at all.`),
      fix: `ResOS → Opening hours → ${names} → add an area that has online tables, or switch the tables on in ${areaNames}.`,
    });
  }

  return out;
}

/** 5. A published event the public cannot book or buy a ticket for. */
async function checkEvents(venue) {
  const { rows } = await query(
    `SELECT id, title, slug, start_at, booking_url, resos_experience_url
       FROM teamtask_hub.events
      WHERE location_id = $1
        AND status = 'published'
        AND start_at >= NOW()
        AND start_at < NOW() + ($2 || ' days')::interval
      ORDER BY start_at`, [venue.id, String(HORIZON_DAYS)]);
  return rows;
}

function checkEventsAgainstBlocks(events, blocks) {
  const out = [];
  // Days that have a sitting at all. An event sold through Square or a ResOS
  // experience does not need one, so those are skipped before we get here.
  const days = new Set();
  for (const b of blocks) {
    if (b.active === false) continue;
    if (b.date) { const d = localDay(b.date); if (d) days.add(d); }
  }
  // Weekly blocks cover every matching weekday, so a venue with regular hours
  // has a sitting most days; only flag where neither a dated nor a weekly block
  // lands on the event's day.
  const weekdays = new Set(blocks.filter((b) => b.active !== false && b.day != null).map((b) => Number(b.day)));

  for (const e of events) {
    if (e.booking_url || e.resos_experience_url) continue; // ticketed elsewhere
    const day = localDay(e.start_at);
    if (!day) continue;
    // ISO weekday 1..7 (Mon..Sun), matching ResOS's `day`.
    const dow = ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    if (days.has(day) || weekdays.has(dow)) continue;
    out.push({
      key: `event-unbookable|${e.id}`,
      title: `“${e.title}” on ${dayName(day)} cannot be booked`,
      detail: `The event is published on the website, but there is no sitting in ResOS on that day and no ticket link on the event. `
        + `Anyone who clicks through finds nothing to book.`,
      fix: `Either add an opening-hours block in ResOS for ${dayName(day)}, or put a ticket link on the event in Team.`,
    });
  }
  return out;
}

/* ----------------------------------------------------------------- runner */

/**
 * @param {object} [opts]
 * @param {boolean} [opts.dryRun] report what would be emailed, send nothing and
 *   remember nothing — so it can be run by hand without burning the one alert
 *   each finding gets.
 */
export async function runReservationHealth({ dryRun = false } = {}) {
  const venues = (await query(
    `SELECT l.id, l.name, l.web_slug, c.api_key, c.api_base, l.company_id
       FROM kindred_web.resos_config c
       JOIN locations l ON l.id = c.location_id
      WHERE c.api_key IS NOT NULL AND c.active IS NOT FALSE`)).rows;

  const alerted = await readAlerted();
  const nowIso = new Date().toISOString();
  const limit = await maxParty();
  let changed = false;
  const drafts = [];
  // A venue we could not read leaves a hole, and a hole must not be mistaken
  // for "that fault is fixed".
  const seen = new Set();
  let allRead = true;

  for (const v of venues) {
    let blocks, areas;
    try {
      blocks = asList(await resos(v, '/openingHours'));
      areas = asList(await resos(v, '/tables'));
    } catch (e) {
      console.warn(`[resv-health] ${v.web_slug}: ResOS unreachable — ${e.message}`);
      allRead = false;
      continue;
    }

    let events = [];
    try { events = await checkEvents(v); }
    catch (e) { console.warn(`[resv-health] ${v.web_slug}: events unreadable — ${e.message}`); allRead = false; }

    const findings = [
      ...checkAreas(areas, limit),
      ...checkSittings(blocks, areas),
      ...checkEventsAgainstBlocks(events, blocks),
    ].map((f) => ({ ...f, key: `${v.web_slug}|${f.key}` }));

    for (const f of findings) seen.add(f.key);

    const fresh = findings.filter((f) => !alerted[f.key]);
    for (const f of findings) {
      if (!alerted[f.key]) { alerted[f.key] = nowIso; changed = true; }
    }

    if (fresh.length) {
      try { drafts.push(await emailFindings(v, fresh, { dryRun })); }
      catch (e) { console.error('[resv-health] email failed:', e.message); }
    }
  }

  // Forget anything that has been put right, so it is reported again if it
  // comes back. Only sweep when every venue was read, or a ResOS outage would
  // clear the lot and re-send everything next time.
  if (allRead) {
    for (const k of Object.keys(alerted)) {
      if (!seen.has(k)) { delete alerted[k]; changed = true; }
    }
  }

  if (changed && !dryRun) await writeAlerted(alerted);
  const n = drafts.filter(Boolean).length;
  console.log(`[resv-health] checked ${venues.length} venue(s); ${n} email(s).${dryRun ? ' (dry run)' : ''}`);
  return { drafts: drafts.filter(Boolean) };
}

/* ------------------------------------------------------------ alert state */
/* Kept in settings rather than a table: a handful of keys whose only job is
   stopping the same email going out every six hours. */

async function readAlerted() {
  try {
    const r = await query(`SELECT value FROM kindred_web.settings WHERE key = $1`, [SETTING_KEY]);
    const v = r.rows[0]?.value;
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

async function writeAlerted(obj) {
  try {
    await query(
      `INSERT INTO kindred_web.settings (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [SETTING_KEY, JSON.stringify(obj)]);
  } catch (e) { console.warn('[resv-health] could not save alert state:', e.message); }
}

/* --------------------------------------------------------------- the email */

async function recipients(companyId) {
  try {
    const r = await query(`SELECT value FROM kindred_web.settings WHERE key = $1`, [SETTING_RECIPIENTS]);
    const v = r.rows[0]?.value;
    if (Array.isArray(v) && v.length) return v;
  } catch { /* fall through */ }
  const { rows } = await query(
    `SELECT email FROM teamtask_hub.users
      WHERE company_id = $1 AND role IN ('owner','manager')
        AND email IS NOT NULL AND email <> '' ORDER BY role, display_name`, [companyId]);
  return rows.map((r) => r.email);
}

async function emailFindings(venue, findings, { dryRun = false } = {}) {
  const to = await recipients(venue.company_id);
  if (!to.length) { console.warn('[resv-health] nobody to email'); return null; }

  const lead = findings.length === 1
    ? `One reservation setting at ${venue.name} is stopping bookings that were meant to be taken.`
    : `${findings.length} reservation settings at ${venue.name} are stopping bookings that were meant to be taken.`;

  // `letter` escapes its body and splits on blank lines, so this is plain text
  // in paragraphs — no markup, nothing to escape by hand.
  const body = [lead, ...findings.map((f) => `${f.title}\n${f.detail}\nFix: ${f.fix}`)].join('\n\n');

  const html = renderEmail([
    {
      type: 'hero',
      eyebrow: venue.name,
      heading: findings.length === 1 ? 'A reservation setting needs attention' : 'Reservation settings need attention',
      sub: findings[0].title,
    },
    { type: 'letter', body },
  ], {
    subject: `Reservations: ${findings[0].title}`,
    preheader: lead.slice(0, 120),
  });

  const text = [lead, '', ...findings.map((f) => `• ${f.title}\n  ${f.detail}\n  Fix: ${f.fix}`)].join('\n\n');

  const msg = {
    to: to.join(', '),
    subject: findings.length === 1
      ? `Reservations: ${findings[0].title}`
      : `Reservations: ${findings.length} settings need attention — ${venue.name}`,
    text,
    html,
  };
  if (dryRun) return msg;
  await sendMail(msg, venue.company_id);
  console.log(`[resv-health] emailed ${to.length} about ${findings.length} finding(s) at ${venue.web_slug}`);
  return msg;
}

/* --------------------------------------------------------------- schedule */

let started = false;
export function startReservationHealthWatch() {
  if (started) return;
  started = true;
  const run = () => runReservationHealth().catch((e) => console.error('Reservation health watch failed:', e.message));
  setTimeout(run, 120 * 1000);          // after boot settles, behind the capacity watch
  setInterval(run, 6 * 60 * 60 * 1000); // every 6h — these are settings, not sales
  console.log('Reservation health watch started (every 6h).');
}

// CLI: `node lib/reservationHealthWatch.js --dry` reports without sending.
if (process.argv[1]?.endsWith('reservationHealthWatch.js')) {
  const dryRun = process.argv.includes('--dry');
  runReservationHealth({ dryRun })
    .then((r) => {
      if (!r.drafts.length) console.log('\nNothing to report — the reservation setup looks healthy.');
      for (const d of r.drafts) console.log(`\n--- to: ${d.to}\nsubject: ${d.subject}\n\n${d.text}`);
      process.exit(0);
    })
    .catch((e) => { console.error(e); process.exit(1); });
}
