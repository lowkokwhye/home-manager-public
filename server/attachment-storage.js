import { mkdir, writeFile, readFile, unlink, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export const MAX_LOCAL_ATTACHMENT = 10 * 1024 * 1024;
export const MAX_VERCEL_ATTACHMENT = 4 * 1024 * 1024;
const keyFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missing = () => Object.assign(new Error('File not found'), {code: 'ENOENT'});

export function createAttachmentStorage(kind, { privateBlob = false, token = process.env.BLOB_READ_WRITE_TOKEN } = {}) {
  if (kind !== 'announcements' && kind !== 'howtos') throw new Error('Invalid attachment storage');
  const root = path.resolve((kind === 'announcements' ? process.env.ANNOUNCEMENT_UPLOAD_DIR : process.env.HOWTO_UPLOAD_DIR) || '/app/uploads/' + kind);
  const prefix = 'home-manager/' + kind + '/';
  function checked(key, base) {
    if (!keyFormat.test(key)) throw missing();
    return base + key;
  }
  if (privateBlob) {
    if (!token) throw new Error('Private attachment storage is not configured');
    return {
      maxFile: MAX_VERCEL_ATTACHMENT,
      async write(key, bytes) {
        const { put } = await import('@vercel/blob');
        await put(checked(key, prefix), bytes, { token, access:'private', addRandomSuffix:false, allowOverwrite:false,
          contentType:'application/octet-stream', cacheControlMaxAge:60 });
      },
      async read(key) {
        const { get } = await import('@vercel/blob');
        const response = await get(checked(key, prefix), { token, access:'private' });
        if (!response || response.statusCode !== 200 || !response.stream) throw missing();
        return Buffer.from(await new Response(response.stream).arrayBuffer());
      },
      async delete(key) {
        const { del } = await import('@vercel/blob');
        await del(checked(key, prefix), { token });
      },
      async *olderThan(cutoff, maxPages = 2) {
        const { list } = await import('@vercel/blob');
        let cursor;
        for (let page = 0; page < maxPages; page++) {
          const result = await list({ token, prefix, cursor, limit:100 });
          for (const blob of result.blobs) {
            const key = blob.pathname.slice(prefix.length);
            if (keyFormat.test(key) && new Date(blob.uploadedAt).getTime() < cutoff) yield key;
          }
          if (!result.hasMore || !result.cursor) return;
          cursor = result.cursor;
        }
      },
    };
  }

  const filename = key => checked(key, root + path.sep);
  return {
    maxFile: MAX_LOCAL_ATTACHMENT,
    async write(key, bytes) {
      await mkdir(root, {recursive:true, mode:0o700});
      await writeFile(filename(key), bytes, {flag:'wx', mode:0o600});
    },
    read: key => readFile(filename(key)),
    delete: key => unlink(filename(key)),
    async *olderThan(cutoff) {
      let names;
      try { names = await readdir(root); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
      for (const name of names) {
        if (!keyFormat.test(name)) continue;
        let info;
        try { info = await stat(filename(name)); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
        if (info.isFile() && info.mtimeMs < cutoff) yield name;
      }
    },
  };
}
