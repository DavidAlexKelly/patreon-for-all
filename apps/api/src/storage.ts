import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client, UploadPartCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "./env";

export interface Part { number: number; etag: string }
export interface Storage {
  start(key: string): Promise<string>;
  partUrls(key: string, uploadId: string, numbers: number[]): Promise<string[]>;
  finish(key: string, uploadId: string, parts: Part[]): Promise<void>;
  cancel(key: string, uploadId: string): Promise<void>;
  /** The stored size and first bytes, for checking what really arrived. */
  inspect(key: string): Promise<{ size: number; head: Buffer }>;
  /** A link that stops working after a few minutes. */
  link(key: string, name: string, type: string | null): Promise<string>;
  remove(key: string): Promise<void>;
}

const UPLOAD_SECONDS = 6 * 60 * 60;
const VIEW_SECONDS = 10 * 60;
const HEAD = 64;
export const disposition = (name: string, type: string | null) => `${type ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/* Local disk, for development. Links are signed the same way object storage does it. */
const root = path.resolve(env.STORAGE_DIR);
const secret = createHmac("sha256", env.AUTH_SECRET).update("storage links").digest();
const sign = (text: string) => createHmac("sha256", secret).update(text).digest("base64url");
export function signed(kind: "part" | "view", data: Record<string, string | number>, seconds: number) {
  const token = Buffer.from(JSON.stringify({ ...data, kind, until: Date.now() + seconds * 1000 })).toString("base64url");
  return `/api/blob?token=${token}.${sign(token)}`;
}
export function readToken(token: string, kind: "part" | "view"): Record<string, string> | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const a = Buffer.from(mac), b = Buffer.from(sign(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const data = JSON.parse(Buffer.from(body, "base64url").toString());
  return data.kind === kind && data.until > Date.now() ? data : null;
}
export const localFile = (key: string) => path.join(root, "files", key);
export const localPart = (uploadId: string, n: string | number) => path.join(root, "parts", uploadId, String(n));

const local: Storage = {
  async start() {
    const id = randomBytes(16).toString("hex");
    await mkdir(path.dirname(localPart(id, 1)), { recursive: true });
    return id;
  },
  partUrls: async (_key, uploadId, numbers) => numbers.map((number) => signed("part", { uploadId, number }, UPLOAD_SECONDS)),
  async finish(key, uploadId, parts) {
    const target = localFile(key), partial = `${target}.partial`;
    await mkdir(path.dirname(target), { recursive: true });
    await rm(partial, { force: true });
    for (const p of [...parts].sort((a, b) => a.number - b.number)) await pipeline(createReadStream(localPart(uploadId, p.number)), createWriteStream(partial, { flags: "a" }));
    await rename(partial, target);
    await local.cancel(key, uploadId);
  },
  cancel: (_key, uploadId) => rm(path.dirname(localPart(uploadId, 1)), { recursive: true, force: true }),
  async inspect(key) {
    const f = await open(localFile(key));
    try {
      const { bytesRead, buffer } = await f.read(Buffer.alloc(HEAD), 0, HEAD, 0);
      return { size: (await stat(localFile(key))).size, head: buffer.subarray(0, bytesRead) };
    } finally {
      await f.close();
    }
  },
  link: async (key, name, type) => signed("view", { key, name, type: type ?? "" }, VIEW_SECONDS),
  remove: (key) => rm(localFile(key), { force: true }),
};

function s3(): Storage {
  const Bucket = env.S3_BUCKET!;
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT, region: env.S3_REGION, forcePathStyle: true, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
  });
  return {
    async start(Key) { return (await client.send(new CreateMultipartUploadCommand({ Bucket, Key }))).UploadId!; },
    partUrls: (Key, UploadId, numbers) => Promise.all(numbers.map((PartNumber) => getSignedUrl(client, new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), { expiresIn: UPLOAD_SECONDS }))),
    async finish(Key, UploadId, parts) { await client.send(new CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts: [...parts].sort((a, b) => a.number - b.number).map((p) => ({ PartNumber: p.number, ETag: p.etag })) } })); },
    async cancel(Key, UploadId) { await client.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId })).catch(() => {}); },
    async inspect(Key) {
      const [meta, body] = await Promise.all([client.send(new HeadObjectCommand({ Bucket, Key })), client.send(new GetObjectCommand({ Bucket, Key, Range: `bytes=0-${HEAD - 1}` }))]);
      return { size: meta.ContentLength ?? 0, head: Buffer.from(await body.Body!.transformToByteArray()) };
    },
    link: (Key, name, type) => getSignedUrl(client, new GetObjectCommand({ Bucket, Key, ResponseContentDisposition: disposition(name, type), ResponseContentType: type ?? "application/octet-stream" }), { expiresIn: VIEW_SECONDS }),
    async remove(Key) { await client.send(new DeleteObjectCommand({ Bucket, Key })); },
  };
}
export const storage: Storage = env.STORAGE === "s3" ? s3() : local;

/**
 * Works out the type from the file's own first bytes. The name and the type the
 * browser claims are never trusted, so a web page can't be served as a picture.
 */
export function sniff(b: Buffer): string | null {
  const t = (from: number, text: string) => b.subarray(from, from + text.length).toString("latin1") === text;
  if (t(0, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (t(0, "GIF87a") || t(0, "GIF89a")) return "image/gif";
  if (t(0, "RIFF") && t(8, "WEBP")) return "image/webp";
  if (t(0, "RIFF") && t(8, "WAVE")) return "audio/wav";
  if (t(0, "ID3") || (b[0] === 0xff && [0xfb, 0xf3, 0xf2].includes(b[1]))) return "audio/mpeg";
  if (t(0, "fLaC")) return "audio/flac";
  if (t(0, "OggS")) return "audio/ogg";
  if (t(4, "ftyp")) return t(8, "avif") || t(8, "avis") ? "image/avif" : t(8, "M4A") ? "audio/mp4" : t(8, "qt") ? "video/quicktime" : t(8, "hei") || t(8, "mif1") ? null : "video/mp4";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  return null;
}
export const kindOfType = (type: string | null) => (type?.startsWith("image/") ? "image" : type?.startsWith("audio/") ? "audio" : type?.startsWith("video/") ? "video" : "file");
