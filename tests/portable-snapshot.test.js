import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createPostgresDatabase } from '../server/postgres.js';
import { createAttachmentStorage } from '../server/attachment-storage.js';
import { exportSnapshot,restoreSnapshot } from '../server/snapshot.js';

const source = process.env.HM_TEST_POSTGRES_URL;
const target = process.env.HM_TEST_POSTGRES_RESTORE_URL;
test('portable snapshot restores a household and private attachments, refusing a second restore', {skip:!source||!target},async()=>{
 assert.notEqual(source,target,'test requires separate disposable databases');
 const dir=await mkdtemp(path.join(tmpdir(),'hm-portable-'));
 const from=createPostgresDatabase({connectionString:source}),to=createPostgresDatabase({connectionString:target});
 const id=randomUUID(), howtoId=randomUUID(), archive=path.join(dir,'snapshot.zip');
 process.env.ANNOUNCEMENT_UPLOAD_DIR=path.join(dir,'source');
 process.env.HOWTO_UPLOAD_DIR=path.join(dir,'source-howtos');
 const encoded=Buffer.from('Household document fixture');
 try {
  const [u]=await from.execute('INSERT INTO users(email,display_name,password_hash) VALUES(?,?,?)',
    ['backup-fixture@example.invalid','Backup fixture','not-a-real-hash']);
  const [h]=await from.execute('INSERT INTO households(name,created_by) VALUES(?,?)',['Backup household',u.insertId]);
  await from.execute("INSERT INTO household_memberships(household_id,user_id,role) VALUES(?,?,'admin')",[h.insertId,u.insertId]);
  const [a]=await from.execute('INSERT INTO announcements(household_id,author_id,subject,content,expires_at) VALUES(?,?,?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 12 MONTH))',
    [h.insertId,u.insertId,'Fixture','Snapshot test']);
  await from.execute('INSERT INTO announcement_attachments(announcement_id,storage_key,original_name,mime_type,byte_size,is_image) VALUES(?,?,?,?,?,?)',
    [a.insertId,id,'fixture.txt','text/plain',encoded.length,0]);
  await createAttachmentStorage('announcements').write(id,encoded);
  const [guide]=await from.execute('INSERT INTO howto_guides(household_id,title,instructions,created_by) VALUES(?,?,?,?)',[h.insertId,'Fixture guide','Fixture instructions',u.insertId]);
  const howtoBytes=Buffer.from('Private guide fixture');
  await from.execute('INSERT INTO howto_attachments(guide_id,storage_key,original_name,mime_type,byte_size,is_image) VALUES(?,?,?,?,?,?)',[guide.insertId,howtoId,'guide.txt','text/plain',howtoBytes.length,0]);
  await createAttachmentStorage('howtos').write(howtoId,howtoBytes);
  const counts=await exportSnapshot({file:archive,db:from});
  assert(counts.users>=1);
  process.env.ANNOUNCEMENT_UPLOAD_DIR=path.join(dir,'restored');
  process.env.HOWTO_UPLOAD_DIR=path.join(dir,'restored-howtos');
  const restored=await restoreSnapshot({file:archive,db:to});
  assert.deepEqual(restored,counts);
  assert.deepEqual(await readFile(path.join(dir,'restored',id)),encoded);
  assert.deepEqual(await readFile(path.join(dir,'restored-howtos',howtoId)),howtoBytes);
  await assert.rejects(restoreSnapshot({file:archive,db:to}),/empty destination/);
  const [sessions]=await to.execute('SELECT count(*) AS total FROM auth_sessions');
  assert.equal(sessions[0].total,0);
  const [newUser]=await to.execute('INSERT INTO users(email,display_name,password_hash) VALUES(?,?,?)',
    ['next-fixture@example.invalid','Next fixture','not-a-real-hash']);
  assert(newUser.insertId>u.insertId,'all identity sequences must continue past imported IDs');
 } finally {
  await Promise.all([from.end(),to.end()]);
  await rm(dir,{recursive:true,force:true});
 }
});
