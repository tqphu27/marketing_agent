import { HeadObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import { createReadStream } from 'node:fs';

export interface S3Settings {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export function s3Client({ endpoint, region, accessKeyId, secretAccessKey }: S3Settings) {
  return new S3Client({
    endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey },
    // R2 and other S3-compatible services do not all accept the SDK's newer default checksums.
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: { connectionTimeout: 10_000, socketTimeout: 120_000 },
  });
}

export function s3Status(error: unknown) {
  return error instanceof S3ServiceException ? error.$metadata.httpStatusCode : undefined;
}

/** Uploads a file from disk; returns false, leaving the stored object alone, when the key is already taken. */
export async function putNewObject(client: S3Client, bucket: string, key: string, path: string, size: number, mime: string) {
  const body = createReadStream(path);
  try {
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: body, ContentLength: size, ContentType: mime, IfNoneMatch: '*',
    }));
    return true;
  } catch (error) {
    if (s3Status(error) === 412) return false;
    throw error;
  } finally {
    body.destroy();
  }
}

/** The stored size, or null when there is no such object. */
export async function objectSize(client: S3Client, bucket: string, key: string) {
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return head.ContentLength ?? null;
  } catch (error) {
    if (s3Status(error) === 404) return null;
    throw error;
  }
}
