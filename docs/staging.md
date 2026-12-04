# Home Manager verification and backups

See [deployment instructions](../README.md). Use isolated test data and a separate database and storage for staging.

## Verification checklist

- Use the PostgreSQL Compose stack (both Compose paths use identical services and volumes), or a protected Vercel Preview with Neon and private Blob.
- Check `/api/health`, user sign-in, shopping and calendar data.
- Verify attachment upload/download in Announcements and How-To Guides. Recreate just the app service in a test Docker stack and ensure existing files remain accessible.
- Check job scheduling independently if configured on Vercel Preview.

## Portable backups

Pause writes during a backup to keep database records and attachments in sync. Run from the approved release checkout or the app image. Use PostgreSQL and the two upload volumes. Mount a private, writable backup destination (not an upload volume). Export with `node scripts/portable-snapshot.js backup /private-backup/new.zip`.

To restore, apply the PostgreSQL baseline on a fresh isolated stack, stop its app, mount the new volumes and the backup, and run `node scripts/portable-snapshot.js restore /private-backup/snapshot.zip --empty-staging`. Verify row counts and both attachment types. The restore refuses a populated database. Existing sign-in sessions are not copied. Set `HM_SNAPSHOT_STORAGE=blob` only for backups involving a private Vercel Blob store, with its own private token. If restore outcome is uncertain, inspect the destination before retrying.

This ZIP is unencrypted, includes private data, and is limited to 128 MiB compressed / 192 MiB expanded. Keep it off Git and in restricted backup storage. For larger deployments use consistent native PostgreSQL and volume backups, and test restoration.
