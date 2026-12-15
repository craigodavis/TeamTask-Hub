/**
 * The permissions catalogue: what can be granted, and what each role grants.
 *
 * See docs/PERMISSIONS.md for the design. Two rules matter most here:
 *
 * 1. A role is a PRESET, not a live link. Choosing one stamps its capabilities
 *    onto the person; editing a preset later does not retroactively change
 *    anyone. `isCustomized()` is how the UI shows that someone has drifted.
 *
 * 2. Container menus are DERIVED, never granted. Kitchen, Wine, Marketing and
 *    Tasting Room are headers with no page behind them, so they carry no
 *    capability -- `visibleContainers()` works them out from the children a
 *    person holds. That is what lets a submenu be granted without its parent
 *    while staying reachable in the nav.
 *
 * This file is the single source of truth for both the server guards and the
 * matrix UI. It deliberately lives in code rather than a table: a capability
 * only means something because a route checks it, so the list must not be able
 * to drift away from the code that enforces it.
 */

/** Containers. Not grantable -- shown when any child is held. */
export const CONTAINERS = {
  kitchen:     { label: 'Kitchen' },
  wine:        { label: 'Wine' },
  marketing:   { label: 'Marketing' },
  tastingroom: { label: 'Tasting Room' },
};

/**
 * Every grantable capability, in menu order.
 * `container` names the parent header; absent means top level.
 */
export const CAPABILITIES = [
  { key: 'dashboard.view',           label: 'Dashboard',          path: '/dashboard' },
  { key: 'tasks.own',                label: 'Tasks',              path: '/' },
  { key: 'tasks.manage',             label: 'Manage Tasks',       path: '/manage?tab=tasks' },
  { key: 'announcements.manage',     label: 'Announcements',      path: '/manage?tab=announcements' },
  { key: 'policies.read',            label: 'Policies',           path: '/policies' },
  { key: 'crew.profile',             label: 'The Crew',           path: '/crew' },
  { key: 'scheduling.manage',        label: 'Scheduling',         path: '/scheduling' },
  { key: 'ai.use',                   label: 'Kindred AI',         path: '/square' },
  { key: 'kindredapp.manage',        label: 'Kindred App',        path: '/kindred-app' },
  { key: 'skynet.view',              label: 'Skynet',             path: '/skynet' },

  // Private Events (inquiry -> proposal -> contract -> deposit -> the day).
  //
  // Deliberately NOT `marketing.private_events` and deliberately container-less.
  // The URL says marketing, the app switcher puts the screen in Floor, and
  // docs/APPS.md leaves "who works the inquiries" open. A key naming either one
  // would have to be renamed -- and its grant rows migrated -- the day that is
  // settled, so this names the thing itself and stays true whichever way it goes.
  //
  // ONE capability for all 38 routes, which is exactly what `requireManager`
  // meant here. There is a real seam inside it -- working an inquiry vs editing
  // the contract templates, terms and setup tasks -- but splitting it would
  // change who can do what, which is a decision, not a conversion.
  { key: 'events.private',           label: 'Private Events',     path: '/marketing/private-events' },

  { key: 'marketing.events',         label: 'Experiences',        path: '/events',              container: 'marketing' },
  { key: 'marketing.campaigns',      label: 'Campaigns',          path: '/marketing/campaigns', container: 'marketing' },
  { key: 'marketing.media',          label: 'Media Library',      path: '/marketing/media',     container: 'marketing' },
  { key: 'marketing.hours',          label: 'Store Hours',        path: '/marketing/hours',     container: 'marketing' },
  { key: 'marketing.loyalty',        label: 'Loyalty',            path: '/marketing/loyalty',   container: 'marketing' },
  { key: 'marketing.website',        label: 'Website Settings',   path: '/marketing/settings',  container: 'marketing' },

  { key: 'kitchen.receipts.scan',    label: 'Scan Receipt',       path: '/recipes/scan',        container: 'kitchen' },
  { key: 'kitchen.receipts',         label: 'Receipts',           path: '/quickbooks',          container: 'kitchen' },
  { key: 'kitchen.receipt_sources',  label: 'Receipt Sources',    path: '/kitchen/sources',     container: 'kitchen' },
  { key: 'kitchen.catalog',          label: 'Item Catalog',       path: '/recipes/catalog',     container: 'kitchen' },
  { key: 'kitchen.ingredients',      label: 'Ingredients',        path: '/recipes/ingredients', container: 'kitchen' },
  { key: 'kitchen.inventory',        label: 'Kitchen Inventory',  path: '/kitchen/inventory',   container: 'kitchen' },
  { key: 'kitchen.recipes',          label: 'Recipes',            path: '/recipes/list',        container: 'kitchen' },
  // Par levels and kitchen settings. Separate from kitchen.inventory because
  // the old rules let an inventory user COUNT stock but not set the targets
  // they are counted against -- folding the two together would have quietly
  // handed Tristan and Zoë the par levels.
  { key: 'kitchen.settings',         label: 'Par Levels & Kitchen Settings', path: '/kitchen/inventory', container: 'kitchen' },
  { key: 'kitchen.shopping',         label: 'Shopping',           path: '/food',                container: 'kitchen' },

  { key: 'tastingroom.menus',        label: 'Menus',              path: '/tasting-room/menus',        container: 'tastingroom' },
  { key: 'tastingroom.reservations', label: 'Reservations',       path: '/tasting-room/reservations', container: 'tastingroom' },

  { key: 'wine.lines',               label: 'Product Lines',      path: '/product-lines',              container: 'wine' },
  { key: 'wine.products',            label: 'Products',           path: '/products',                   container: 'wine' },
  { key: 'wine.inventory',           label: 'Wine Inventory',     path: '/products/inventory',         container: 'wine' },
  { key: 'wine.reports',             label: 'Wine Reports',       path: '/products/inventory/report',  container: 'wine' },
  // Other wineries' public ABC reports (GET /api/abc/market and the
  // area_winery_* connector tools). API only for now, so it points at the ABC
  // page it sits beside.
  { key: 'wine.market',              label: 'Area Winery Sales (ABC)', path: '/abc',               container: 'wine' },

  { key: 'betty.use',                label: 'Betty Bookkeeper',   path: '/betty' },
  { key: 'gateway.use',              label: 'Gateway',            path: '/gateway' },
  { key: 'groundcontrol.use',        label: 'Ground Control',     path: '/ground-control' },
  { key: 'reports.scheduled',        label: 'Scheduled Reports',  path: '/manage?tab=reports' },
  { key: 'reports.operational',      label: 'Operational Reports (waste, tasks, debt, AI usage)', path: '/manage?tab=reports' },
  { key: 'sms.send',                 label: 'SMS Send',           path: '/manage?tab=integrations' },
  // Two levels, because they were always two things. A manager fixing a
  // display name or sending a password reset is ordinary supervision; deciding
  // what somebody may DO is the owner's alone.
  { key: 'users.assist',             label: 'Users: names, passwords, locations', path: '/settings?tab=users' },
  { key: 'users.manage',             label: 'Users: roles & permissions',         path: '/settings?tab=users' },
];

export const ALL_CAPABILITIES = CAPABILITIES.map((c) => c.key);

/** Owner-only. Never in another preset, even admin's. */
export const OWNER_ONLY = ['kitchen.receipt_sources', 'users.manage'];

/** What everyone gets, including a brand-new user. Carly's world today. */
const MEMBER = ['tasks.own', 'policies.read', 'crew.profile', 'kitchen.shopping'];

const MARKETING = [
  ...MEMBER,
  'marketing.events', 'marketing.campaigns', 'marketing.media',
  'marketing.hours', 'marketing.loyalty', 'marketing.website',
  'announcements.manage', 'kindredapp.manage', 'ai.use', 'reports.scheduled',
];

const OPERATIONAL = ALL_CAPABILITIES.filter((k) => !OWNER_ONLY.includes(k));

export const PRESETS = {
  member:    MEMBER,
  marketing: MARKETING,
  manager:   OPERATIONAL,
  admin:     OPERATIONAL,
  owner:     ALL_CAPABILITIES,
};

/**
 * The legacy role map is GONE (9 Nov 2026).
 *
 * It existed so `requireCapability` could fall back to a person's old role while
 * routes were converted one batch at a time. That fallback is deleted: migration
 * 825 wrote every person's effective access into real grants first, so removing
 * it took nothing from anyone, and the two `inventory`-role users became plain
 * members holding their seven explicit grants.
 *
 * The roles that only ever existed in that map -- `inventory`, `schedule`, `gc`
 * -- are no longer roles at all. Nothing keys on them: the four role guards that
 * did are deleted, and the last client gate reading `user.role === 'inventory'`
 * (FoodLayout) now reads the capability. A row still carrying one of those
 * strings gets the member baseline from `capabilitiesForRole`, which is what it
 * would have had anyway.
 *
 * Frozen copies of the map live in migration 824, where they belong: a migration
 * must mean the same thing forever, so it carries its own copy rather than
 * importing one that can change underneath it.
 */
export function capabilitiesForRole(role) {
  return PRESETS[role] || MEMBER;
}

/** Has this person been edited away from their role's preset? */
export function isCustomized(role, grants) {
  const preset = new Set(capabilitiesForRole(role));
  const held = new Set(grants);
  if (preset.size !== held.size) return true;
  for (const k of preset) if (!held.has(k)) return true;
  return false;
}

/** Container headers to render, worked out from the children held. */
export function visibleContainers(grants) {
  const held = new Set(grants);
  const out = new Set();
  for (const c of CAPABILITIES) {
    if (c.container && held.has(c.key)) out.add(c.container);
  }
  return [...out];
}
