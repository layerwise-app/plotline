import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex
} from 'drizzle-orm/sqlite-core';
import type { Chart, Column, Filter, MetricDef } from '~/core/types';

// Better Auth tables. After adding an auth plugin, run
// `pnpm run auth:generate --yes`, copy only its new tables and columns from the
// generated `auth-schema.ts` into this section, then delete that file.

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' })
    .notNull()
    .default(false),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  role: text('role'),
  banned: integer('banned', { mode: 'boolean' }).default(false),
  banReason: text('ban_reason'),
  banExpires: integer('ban_expires', { mode: 'timestamp' })
});

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  impersonatedBy: text('impersonated_by')
});

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', {
    mode: 'timestamp'
  }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', {
    mode: 'timestamp'
  }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull()
});

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(
    () => new Date()
  ),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(
    () => new Date()
  )
});

// Plotline tables. Every record belongs to a workspace, and everything except
// rows and daily summaries is removed with it by a cascade.

const id = () => text('id').primaryKey();
const workspaceId = () =>
  text('workspace_id')
    .notNull()
    .references(() => workspace.id, { onDelete: 'cascade' });
/** Milliseconds, so times sort and compare as numbers. */
const createdAt = () =>
  integer('created_at')
    .notNull()
    .$defaultFn(() => Date.now());

export const workspace = sqliteTable('workspace', {
  id: id(),
  name: text('name').notNull(),
  timeZone: text('time_zone').notNull(),
  weekStart: integer('week_start').notNull(),
  createdAt: createdAt()
});

export const member = sqliteTable(
  'member',
  {
    workspaceId: workspaceId(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['owner', 'editor', 'viewer'] }).notNull(),
    createdAt: createdAt()
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index('member_user_idx').on(t.userId)
  ]
);

export const invitation = sqliteTable(
  'invitation',
  {
    id: id(),
    workspaceId: workspaceId(),
    email: text('email').notNull(),
    role: text('role', { enum: ['owner', 'editor', 'viewer'] }).notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: text('invited_by').notNull(),
    expiresAt: integer('expires_at').notNull(),
    acceptedAt: integer('accepted_at'),
    createdAt: createdAt()
  },
  (t) => [index('invitation_workspace_idx').on(t.workspaceId)]
);

export const dataTable = sqliteTable(
  'data_table',
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text('name').notNull(),
    dateName: text('date_name').notNull(),
    columns: text('columns', { mode: 'json' }).$type<Column[]>().notNull(),
    keyColumn: text('key_column'),
    partialDay: integer('partial_day'),
    hasHours: integer('has_hours', { mode: 'boolean' }).notNull().default(false),
    /** Made for an upload that isn't finished. Nobody sees it until then. */
    draft: integer('draft', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt()
  },
  (t) => [index('data_table_workspace_idx').on(t.workspaceId)]
);

/**
 * One row of a table. Categories sit in c1–c12 and numbers, as integers, in
 * n1–n12. A row is live while `removed_by` is null; replacing data only sets
 * `removed_by`, so an import can be undone.
 */
export const dataRow = sqliteTable(
  'data_row',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tableId: text('table_id').notNull(),
    importId: text('import_id').notNull(),
    removedBy: text('removed_by'),
    day: integer('day').notNull(),
    hour: integer('hour'),
    at: integer('at'),
    c1: text('c1').notNull().default(''),
    c2: text('c2').notNull().default(''),
    c3: text('c3').notNull().default(''),
    c4: text('c4').notNull().default(''),
    c5: text('c5').notNull().default(''),
    c6: text('c6').notNull().default(''),
    c7: text('c7').notNull().default(''),
    c8: text('c8').notNull().default(''),
    c9: text('c9').notNull().default(''),
    c10: text('c10').notNull().default(''),
    c11: text('c11').notNull().default(''),
    c12: text('c12').notNull().default(''),
    n1: integer('n1'),
    n2: integer('n2'),
    n3: integer('n3'),
    n4: integer('n4'),
    n5: integer('n5'),
    n6: integer('n6'),
    n7: integer('n7'),
    n8: integer('n8'),
    n9: integer('n9'),
    n10: integer('n10'),
    n11: integer('n11'),
    n12: integer('n12'),
  },
  (t) => [
    index('data_row_day_idx').on(t.tableId, t.day),
    index('data_row_import_idx').on(t.importId),
    index('data_row_removed_idx').on(t.removedBy)
  ]
);

/**
 * Daily summaries: for each day, one row for the whole table (`slot` is empty)
 * and one per value of each category. `s` holds sums and `k` counts the cells
 * that aren't empty. Written in the same batch as the rows they summarize.
 */
export const daily = sqliteTable(
  'daily',
  {
    tableId: text('table_id').notNull(),
    slot: text('slot').notNull(),
    day: integer('day').notNull(),
    value: text('value').notNull(),
    rows: integer('rows').notNull(),
    s1: integer('s1').notNull().default(0),
    s2: integer('s2').notNull().default(0),
    s3: integer('s3').notNull().default(0),
    s4: integer('s4').notNull().default(0),
    s5: integer('s5').notNull().default(0),
    s6: integer('s6').notNull().default(0),
    s7: integer('s7').notNull().default(0),
    s8: integer('s8').notNull().default(0),
    s9: integer('s9').notNull().default(0),
    s10: integer('s10').notNull().default(0),
    s11: integer('s11').notNull().default(0),
    s12: integer('s12').notNull().default(0),
    k1: integer('k1').notNull().default(0),
    k2: integer('k2').notNull().default(0),
    k3: integer('k3').notNull().default(0),
    k4: integer('k4').notNull().default(0),
    k5: integer('k5').notNull().default(0),
    k6: integer('k6').notNull().default(0),
    k7: integer('k7').notNull().default(0),
    k8: integer('k8').notNull().default(0),
    k9: integer('k9').notNull().default(0),
    k10: integer('k10').notNull().default(0),
    k11: integer('k11').notNull().default(0),
    k12: integer('k12').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tableId, t.slot, t.day, t.value] })]
);

export const dataImport = sqliteTable(
  'data_import',
  {
    id: id(),
    workspaceId: workspaceId(),
    tableId: text('table_id')
      .notNull()
      .references(() => dataTable.id, { onDelete: 'cascade' }),
    mode: text('mode', { enum: ['add', 'replace', 'update', 'delete'] }).notNull(),
    source: text('source', { enum: ['csv', 'api', 'sample', 'app'] }).notNull(),
    fileName: text('file_name').notNull().default(''),
    status: text('status', { enum: ['open', 'done', 'undone'] }).notNull(),
    added: integer('added').notNull().default(0),
    removed: integer('removed').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    /** Slots the upload filled in; "update" keeps the others. */
    mapped: text('mapped', { mode: 'json' }).$type<string[]>().notNull(),
    batchId: text('batch_id'),
    /** How many parts and rows an upload sends. */
    parts: integer('parts').notNull().default(0),
    total: integer('total').notNull().default(0),
    /** A hash of its rows and settings: the same upload is found, not repeated. */
    fingerprint: text('fingerprint'),
    /** The time zone its days were worked out in. */
    zone: text('zone'),
    /** How the browser read the file, so the same file can finish it later. */
    plan: text('plan'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt()
  },
  (t) => [
    index('data_import_workspace_idx').on(t.workspaceId, t.createdAt),
    uniqueIndex('data_import_batch_idx').on(t.tableId, t.batchId)
  ]
);

/** The parts of an upload that have arrived. Its key makes each count once. */
export const importPart = sqliteTable(
  'import_part',
  {
    importId: text('import_id')
      .notNull()
      .references(() => dataImport.id, { onDelete: 'cascade' }),
    part: integer('part').notNull()
  },
  (t) => [primaryKey({ columns: [t.importId, t.part] })]
);

/** Here only while the sample loads. A workspace can load it once at a time. */
export const sampleLoad = sqliteTable('sample_load', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => workspace.id, { onDelete: 'cascade' }),
  id: text('id').notNull(),
  /** Changes with the sample, so 2 versions never mix. */
  version: text('version').notNull(),
  createdAt: createdAt()
});

export const metric = sqliteTable(
  'metric',
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text('name').notNull(),
    meaning: text('meaning').notNull(),
    unit: text('unit', { enum: ['number', 'money', 'percent'] }).notNull(),
    upIsGood: integer('up_is_good', { mode: 'boolean' }).notNull(),
    followed: integer('followed', { mode: 'boolean' }).notNull(),
    position: integer('position').notNull(),
    def: text('def', { mode: 'json' }).$type<MetricDef>().notNull()
  },
  (t) => [index('metric_workspace_idx').on(t.workspaceId)]
);

export const dashboard = sqliteTable(
  'dashboard',
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text('name').notNull(),
    about: text('about').notNull().default(''),
    position: integer('position').notNull()
  },
  (t) => [index('dashboard_workspace_idx').on(t.workspaceId)]
);

export const chart = sqliteTable(
  'chart',
  {
    id: id(),
    workspaceId: workspaceId(),
    dashboardId: text('dashboard_id')
      .notNull()
      .references(() => dashboard.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    config: text('config', { mode: 'json' }).$type<Omit<Chart, 'id'>>().notNull()
  },
  (t) => [
    index('chart_workspace_idx').on(t.workspaceId),
    index('chart_dashboard_idx').on(t.dashboardId)
  ]
);

export const note = sqliteTable(
  'note',
  {
    id: id(),
    workspaceId: workspaceId(),
    fromDay: integer('from_day').notNull(),
    toDay: integer('to_day').notNull(),
    text: text('text').notNull(),
    author: text('author').notNull(),
    createdAt: createdAt()
  },
  (t) => [index('note_workspace_idx').on(t.workspaceId)]
);

/** Keys that may send rows. Only a hash is stored. */
export const apiKey = sqliteTable(
  'api_key',
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text('name').notNull(),
    hash: text('hash').notNull().unique(),
    hint: text('hint').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    lastUsedAt: integer('last_used_at'),
    minute: integer('minute').notNull().default(0),
    hits: integer('hits').notNull().default(0)
  },
  (t) => [index('api_key_workspace_idx').on(t.workspaceId)]
);

export const share = sqliteTable(
  'share',
  {
    id: id(),
    workspaceId: workspaceId(),
    dashboardId: text('dashboard_id')
      .notNull()
      .references(() => dashboard.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    passwordHash: text('password_hash'),
    /** Signs the pass a visitor gets after entering the password. */
    secret: text('secret').notNull(),
    expiresAt: integer('expires_at'),
    revokedAt: integer('revoked_at'),
    /** Category names a visitor may filter by, and filters that always apply. */
    allowed: text('allowed', { mode: 'json' }).$type<string[]>().notNull(),
    fixed: text('fixed', { mode: 'json' }).$type<Filter[]>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    minute: integer('minute').notNull().default(0),
    tries: integer('tries').notNull().default(0)
  },
  (t) => [index('share_dashboard_idx').on(t.dashboardId), index('share_workspace_idx').on(t.workspaceId)]
);

/** Counts email against the daily limit. */
export const emailLog = sqliteTable(
  'email_log',
  {
    id: id(),
    workspaceId: workspaceId(),
    kind: text('kind', { enum: ['invitation', 'dashboard'] }).notNull(),
    recipient: text('recipient').notNull(),
    day: integer('day').notNull()
  },
  (t) => [index('email_log_day_idx').on(t.workspaceId, t.day)]
);

/** Dashboard pictures in Storage that emails link to. The ID is unguessable. */
export const picture = sqliteTable(
  'picture',
  { id: id(), workspaceId: workspaceId(), createdAt: createdAt() },
  (t) => [index('picture_workspace_idx').on(t.workspaceId)]
);
