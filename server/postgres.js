import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

const { Pool, types } = pg;
const safeNumber = value => {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError('Database integer exceeds the safe API range');
  return n;
};
const pgTypes = {
  getTypeParser(oid, format) {
    if (format === 'binary') return types.getTypeParser(oid, format);
    if (oid === 20) return safeNumber;
    if (oid === 1082) return value => value; // SQL DATE without a timezone conversion.
    if (oid === 1114) return value => new Date(value.replace(' ', 'T') + 'Z');
    return types.getTypeParser(oid, format);
  },
};

// Temporary compatibility layer: existing routes keep their MySQL result shape
// while communicating with PostgreSQL through parameterized statements.
const special = new Map([
  ['UPDATE users u JOIN household_memberships m ON m.user_id=u.id SET u.mobile_phone=?,u.home_office_phone=?,u.date_of_birth=? WHERE m.household_id=? AND u.id=?',
   'UPDATE users AS u SET mobile_phone=?,home_office_phone=?,date_of_birth=? FROM household_memberships m WHERE m.user_id=u.id AND m.household_id=? AND u.id=?'],
  ['INSERT INTO shopping_catalog(household_id,item_name,normalized_name) VALUES(?,?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)',
   'INSERT INTO shopping_catalog(household_id,item_name,normalized_name) VALUES(?,?,?) ON CONFLICT (household_id,normalized_name) DO NOTHING'],
  ['INSERT INTO shopping_catalog(household_id,item_name,normalized_name,is_common,default_quantity) VALUES(?,?,?,1,?) ON DUPLICATE KEY UPDATE is_common=1,default_quantity=VALUES(default_quantity)',
   'INSERT INTO shopping_catalog(household_id,item_name,normalized_name,is_common,default_quantity) VALUES(?,?,?,1,?) ON CONFLICT (household_id,normalized_name) DO UPDATE SET is_common=1,default_quantity=EXCLUDED.default_quantity'],
  ['INSERT INTO announcement_reactions(announcement_id,user_id,reaction) VALUES(?,?,?) ON DUPLICATE KEY UPDATE reaction=VALUES(reaction)',
   'INSERT INTO announcement_reactions(announcement_id,user_id,reaction) VALUES(?,?,?) ON CONFLICT (announcement_id,user_id) DO UPDATE SET reaction=EXCLUDED.reaction'],
]);
const maybeGeneratedId = new Set([
  'users','households','shopping_list_items','important_contacts','calendar_sources',
  'announcements','announcement_comments','announcement_attachments','howto_guides','howto_attachments',
]);

export function postgresStatement(source, parameterCount) {
  const now = "(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')";
  let text = (special.get(source) ?? source)
    .replace(/DATE_ADD\(UTC_TIMESTAMP\(\), INTERVAL (\d+) (DAY|MONTH)\)/g, (_, n, unit) => now + " + INTERVAL '" + n + ' ' + unit + "'")
    .replace(/UTC_TIMESTAMP\(\)/g, now)
    .replace(/INTERVAL (\d+) (DAY|MINUTE)\b/g, "INTERVAL '$1 $2'")
    .replace(/DATE_FORMAT\((\w+\.\w+),'(%Y-%m-%d(?: %H:%i:%s)?)'\)/g, (_, col, fmt) =>
      "to_char(" + col + ", '" + (fmt.length === 8 ? 'YYYY-MM-DD' : 'YYYY-MM-DD HH24:MI:SS') + "')")
    .replace('IF(l.is_bought=1,l.previous_purchased_on,c.last_purchased_on)', 'CASE WHEN l.is_bought=1 THEN l.previous_purchased_on ELSE c.last_purchased_on END')
    .replace("(?='' OR normalized_name LIKE ?)", "(CAST(? AS text)='' OR normalized_name LIKE ?)");
  if (/\b(?:ON DUPLICATE KEY|GET_LOCK|RELEASE_LOCK|DATE_FORMAT|DATE_ADD)\b/.test(text)) {
    throw new Error('Unported database statement');
  }
  let n = 0;
  // Skip single/double quoted SQL strings; route data only enters via values.
  text = text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\?/g, token =>
    token === '?' ? '$' + ++n : token);
  if (n !== parameterCount) throw new Error('Database parameter count mismatch');
  const table = /^INSERT INTO (\w+)\b/i.exec(text)?.[1];
  if (maybeGeneratedId.has(table)) text += ' RETURNING id';
  return text;
}

function driver(client) {
  const execute = async (source, values = []) => {
    try {
      const result = await client.query({ text: postgresStatement(source, values.length), values, types: pgTypes });
      if (result.command === 'SELECT') return [result.rows];
      return [{ affectedRows: result.rowCount, insertId: result.rows[0]?.id }];
    } catch (err) {
      if (err.code === '23505') err.code = 'ER_DUP_ENTRY';
      throw err;
    }
  };
  return { execute, query: execute };
}

export function createPostgresDatabase({ connectionString = process.env.DATABASE_URL, max = 4 } = {}) {
  if (!connectionString || !/^postgres(?:ql)?:\/\//i.test(connectionString)) {
    throw new Error('Configure DATABASE_URL with a PostgreSQL connection URL');
  }
  const pool = new Pool({ connectionString, max, connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000, allowExitOnIdle: true });
  pool.on('error', err => console.error('Idle database connection failed:', err.code ?? 'unknown'));
  const orm = drizzle(pool);
  return {
    dialect: 'postgresql',
    orm,
    ...driver(pool),
    async getConnection() {
      const client = await pool.connect();
      return { ...driver(client), beginTransaction: () => client.query('BEGIN'),
        commit: () => client.query('COMMIT'), rollback: () => client.query('ROLLBACK'),
        release: () => client.release() };
    },
    async withMigrationClient(fn) {
      const client = await pool.connect();
      try { return await fn(client); } finally { client.release(); }
    },
    end: () => pool.end(),
  };
}
