import { exportSnapshot, restoreSnapshot, snapshotDatabase } from '../server/snapshot.js';

const [mode,file,confirmation,...extra] = process.argv.slice(2);
if (!file || extra.length || !['backup','restore'].includes(mode) ||
    (mode==='restore' ? confirmation!=='--empty-staging' : confirmation!==undefined)) {
  console.error('Usage: node scripts/portable-snapshot.js backup <new.zip>, or restore <snapshot.zip> --empty-staging');
  process.exitCode=1;
} else {
  let db;
  try {
    db=snapshotDatabase();
    const options={file,db,privateBlob:process.env.HM_SNAPSHOT_STORAGE==='blob'};
    const counts=mode==='restore'?await restoreSnapshot(options):await exportSnapshot(options);
    console.log(JSON.stringify(counts,null,2));
  } catch(error) {
    // Do not log database details that could include data values or passwords.
    const safe = typeof error.code==='string' ? ' (database or storage error '+error.code+')' : '';
    console.error('Snapshot command failed'+safe+'. Check the PostgreSQL config, schema, archive and attachment storage.');
    process.exitCode=1;
  } finally { if(db)await db.end(); }
}
