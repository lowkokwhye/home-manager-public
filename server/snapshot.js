import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import AdmZip from 'adm-zip';
import { createAttachmentStorage } from './attachment-storage.js';
import { createPostgresDatabase } from './postgres.js';

const FORMAT = 'home-manager-portable-v1';
const MAX_ARCHIVE = 128 * 1024 * 1024;
const MAX_EXPANDED = 192 * 1024 * 1024;
const MAX_ROWS_PER_TABLE = 100_000;
const tables = [
  'users','households','household_memberships','shopping_catalog','shopping_list_items',
  'calendar_sources','calendar_events','announcements','announcement_comments',
  'announcement_reactions','announcement_attachments','important_contacts','howto_guides',
  'howto_links','howto_attachments',
];
const attachments = { announcements:'announcement_attachments', howtos:'howto_attachments' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const entryFor = (kind,key) => 'files/'+kind+'/'+key;
const archiveLimit = count => {
  if (count > MAX_EXPANDED) throw new Error('Snapshot exceeds its expanded size limit');
};

async function readTables(query) {
  const data = {};
  for (const table of tables) {
    const rows = await query('SELECT * FROM '+table+' LIMIT '+(MAX_ROWS_PER_TABLE+1));
    if (rows.length > MAX_ROWS_PER_TABLE) throw new Error('Too many rows for this portable snapshot');
    data[table] = rows;
  }
  return data;
}

async function postgresData(db) {
  return db.withMigrationClient(async client => {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      // JSON text from PostgreSQL preserves DATE and naive UTC TIMESTAMP fields
      // without inheriting the workstation's timezone from node-postgres.
      const data = await readTables(async source => {
        const { rows } = await client.query('SELECT row_to_json(t)::text AS data FROM ('+source+') t');
        return rows.map(row => JSON.parse(row.data));
      });
      await client.query('COMMIT');
      return data;
    } catch (e) { await client.query('ROLLBACK'); throw e; }
  });
}

export async function exportSnapshot({ file, db, privateBlob = false }) {
  const data = await postgresData(db);
  const zip = new AdmZip();
  const files = {};
  let expanded = Buffer.byteLength(JSON.stringify(data));
  archiveLimit(expanded);
  for (const [kind,table] of Object.entries(attachments)) {
    const storage = createAttachmentStorage(kind,{privateBlob});
    for (const row of data[table]) {
      if (!uuid.test(row.storage_key)) throw new Error('Invalid attachment key in source database');
      const name = entryFor(kind,row.storage_key);
      if (Object.hasOwn(files,name)) throw new Error('Duplicate attachment key in source database');
      const bytes = await storage.read(row.storage_key);
      if (bytes.length !== Number(row.byte_size)) throw new Error('Attachment length differs from source metadata');
      expanded += bytes.length; archiveLimit(expanded);
      files[name] = hash(bytes);
      zip.addFile(name,bytes);
    }
  }
  zip.addFile('manifest.json',Buffer.from(JSON.stringify({format:FORMAT,data,files}),'utf8'));
  const bytes = zip.toBuffer();
  if (bytes.length > MAX_ARCHIVE) throw new Error('Compressed snapshot exceeds its size limit');
  await writeFile(file,bytes,{flag:'wx',mode:0o600});
  return Object.fromEntries(tables.map(table => [table,data[table].length]));
}

async function loadSnapshot(file) {
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_ARCHIVE) throw new Error('Invalid or oversized snapshot archive');
  const zip = new AdmZip(await readFile(file));
  const entries = new Map();
  let size = 0;
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory || entries.has(entry.entryName) ||
        (entry.entryName!=='manifest.json'&&!/^files\/(announcements|howtos)\/[0-9a-f-]{36}$/i.test(entry.entryName))) {
      throw new Error('Unrecognized snapshot archive entry');
    }
    size += entry.header.size;
    archiveLimit(size);
    entries.set(entry.entryName,entry);
  }
  const doc = JSON.parse(entries.get('manifest.json')?.getData().toString('utf8') ?? 'null');
  if (doc?.format !== FORMAT || Object.keys(doc.data??{}).length!==tables.length ||
      !tables.every(table=>Array.isArray(doc.data[table]) && doc.data[table].length<=MAX_ROWS_PER_TABLE)) {
    throw new Error('Invalid snapshot manifest');
  }
  const files = [];
  for (const [kind,table] of Object.entries(attachments)) {
    for (const row of doc.data[table]) {
      if (!uuid.test(row.storage_key)) throw new Error('Invalid snapshot file key');
      const name = entryFor(kind,row.storage_key);
      const entry = entries.get(name);
      if (!entry) throw new Error('Snapshot attachment is missing or duplicated');
      const bytes = entry.getData();
      if (bytes.length!==Number(row.byte_size) || hash(bytes)!==doc.files?.[name]) {
        throw new Error('Snapshot attachment checksum mismatch');
      }
      entries.delete(name);
      files.push({kind,key:row.storage_key,bytes});
    }
  }
  if (entries.size!==1 || Object.keys(doc.files??{}).length!==files.length) throw new Error('Unexpected files in snapshot');
  return {data:doc.data,files};
}

export async function restoreSnapshot({file,db,privateBlob=false}) {
  const {data,files} = await loadSnapshot(file);
  const storage = Object.fromEntries(Object.keys(attachments).map(kind=>[kind,createAttachmentStorage(kind,{privateBlob})]));
  if (files.some(f=>f.bytes.length>storage[f.kind].maxFile)) throw new Error('An attachment exceeds this destination\'s supported file size');
  const written = [];
  return db.withMigrationClient(async client => {
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL search_path TO public');
      await client.query('SELECT pg_advisory_xact_lock(204550, 1502)');
      // Restore can only populate a clean staging database and never deletes existing records.
      for (const table of [...tables,'auth_sessions']) {
        const {rows:[{used}]} = await client.query('SELECT EXISTS(SELECT 1 FROM '+table+') AS used');
        if (used) throw new Error('Restore requires an empty destination database');
      }
      for (const table of tables) {
        const rows=data[table];
        for (let i=0;i<rows.length;i+=500) {
          await client.query('INSERT INTO '+table+' SELECT * FROM json_populate_recordset(NULL::'+table+', $1::json)',[JSON.stringify(rows.slice(i,i+500))]);
        }
        if(table!=='announcement_reactions') {
          await client.query("SELECT setval(pg_get_serial_sequence($1,'id'),COALESCE(MAX(id),1),COUNT(*)>0) FROM "+table,[table]);
        }
      }
      for (const f of files) {
        await storage[f.kind].write(f.key,f.bytes);
        written.push(f);
      }
    } catch(error) {
      await client.query('ROLLBACK').catch(()=>{});
      await Promise.allSettled(written.map(f=>storage[f.kind].delete(f.key)));
      throw error;
    }
    // If the connection drops during COMMIT, do not delete files: the database
    // may already reference them. The operator should inspect the destination.
    await client.query('COMMIT');
    return Object.fromEntries(tables.map(table=>[table,data[table].length]));
  });
}

export function snapshotDatabase() {
  return createPostgresDatabase({connectionString:process.env.DATABASE_MIGRATION_URL||process.env.DATABASE_URL,max:1});
}
