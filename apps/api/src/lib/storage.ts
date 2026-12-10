import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { config } from '../config.ts';

/**
 * File storage for attachments: a folder on disk by default (a Docker volume
 * in Compose), or any S3-compatible bucket when S3_BUCKET is set. Keys look
 * like `<workspaceId>/<attachmentId>`.
 */
export interface Storage {
  /** Stores the stream; returns its size. Throws TooLarge past the limit. */
  put(key: string, body: Readable, contentType: string): Promise<number>;
  get(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
}

export class TooLarge extends Error {}

/** Counts bytes and stops the upload once it passes the limit. */
function limit(max: number) {
  let n = 0;
  const t = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      n += chunk.length;
      if (n > max) return cb(new TooLarge(`Files can be at most ${config.storage.maxUploadMb} MB`));
      cb(null, chunk);
    },
  });
  return { stream: t, size: () => n };
}

function diskStorage(root: string): Storage {
  const base = resolve(root);
  const pathOf = (key: string) => {
    const p = resolve(base, key);
    if (!p.startsWith(base + sep)) throw new Error('Bad storage key');
    return p;
  };
  return {
    async put(key, body) {
      const p = pathOf(key);
      await mkdir(dirname(p), { recursive: true });
      const l = limit(config.storage.maxUploadMb * 1024 * 1024);
      try {
        await pipeline(body, l.stream, createWriteStream(p));
      } catch (err) {
        await rm(p, { force: true });
        throw err;
      }
      return l.size();
    },
    async get(key) {
      const p = pathOf(key);
      await stat(p);
      return createReadStream(p);
    },
    async delete(key) {
      await rm(pathOf(key), { force: true });
    },
  };
}

async function s3Storage(): Promise<Storage> {
  const { S3Client, GetObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
  const { Upload } = await import('@aws-sdk/lib-storage');
  const c = config.storage.s3;
  const client = new S3Client({
    region: c.region,
    ...(c.endpoint ? { endpoint: c.endpoint } : {}),
    forcePathStyle: c.forcePathStyle,
    ...(c.accessKeyId ? { credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey } } : {}),
  });
  return {
    async put(key, body, contentType) {
      const l = limit(config.storage.maxUploadMb * 1024 * 1024);
      const upload = new Upload({ client, params: { Bucket: c.bucket, Key: key, Body: body.pipe(l.stream), ContentType: contentType } });
      try {
        await upload.done();
      } catch (err) {
        await upload.abort().catch(() => {});
        await client.send(new DeleteObjectCommand({ Bucket: c.bucket, Key: key })).catch(() => {});
        throw l.size() > config.storage.maxUploadMb * 1024 * 1024 ? new TooLarge(`Files can be at most ${config.storage.maxUploadMb} MB`) : err;
      }
      return l.size();
    },
    async get(key) {
      const res = await client.send(new GetObjectCommand({ Bucket: c.bucket, Key: key }));
      return res.Body as Readable;
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: c.bucket, Key: key }));
    },
  };
}

let current: Promise<Storage> | undefined;
export const storage = () => (current ??= config.storage.s3.bucket ? s3Storage() : Promise.resolve(diskStorage(config.storage.dir)));
