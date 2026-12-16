import { Client } from 'minio';
import { Readable } from 'stream';

export interface StorageConfig {
  endPoint: string;
  port: number;
  useSSL: boolean;
  accessKey: string;
  secretKey: string;
  bucket: string;
}

export function getStorageConfig(): StorageConfig | null {
  const endPoint = process.env.MINIO_ENDPOINT || process.env.S3_ENDPOINT;
  const accessKey = process.env.MINIO_ACCESS_KEY || process.env.S3_ACCESS_KEY;
  const secretKey = process.env.MINIO_SECRET_KEY || process.env.S3_SECRET_KEY;
  if (!endPoint || !accessKey || !secretKey) return null;
  return {
    endPoint,
    port: Number(process.env.MINIO_PORT || process.env.S3_PORT || (process.env.MINIO_USE_SSL === 'true' ? 443 : 9000)),
    useSSL: process.env.MINIO_USE_SSL === 'true' || process.env.S3_USE_SSL === 'true',
    accessKey,
    secretKey,
    bucket: process.env.MINIO_BUCKET || process.env.S3_BUCKET || 'anvi-documents'
  };
}

class StorageService {
  private client: Client | null = null;
  private bucket: string | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;

  isConfigured(): boolean {
    return getStorageConfig() !== null;
  }

  private async ensureReady(): Promise<void> {
    if (this.ready) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const cfg = getStorageConfig();
      if (!cfg) {
        this.ready = true;
        return;
      }
      this.client = new Client({
        endPoint: cfg.endPoint,
        port: cfg.port,
        useSSL: cfg.useSSL,
        accessKey: cfg.accessKey,
        secretKey: cfg.secretKey
      });
      this.bucket = cfg.bucket;
      try {
        const exists = await this.client.bucketExists(cfg.bucket);
        if (!exists) {
          await this.client.makeBucket(cfg.bucket, 'us-east-1');
        }
      } catch (err) {
        console.error('[STORAGE] MinIO bucket init error:', err);
      }
      this.ready = true;
    })();
    return this.initPromise;
  }

  async upload(key: string, buffer: Buffer, mimeType: string): Promise<string> {
    await this.ensureReady();
    if (!this.client || !this.bucket) {
      throw new Error('MinIO is not configured.');
    }
    await this.client.putObject(this.bucket, key, buffer, buffer.length, {
      'Content-Type': mimeType
    });
    return key;
  }

  async getStream(key: string): Promise<{ stream: Readable; metaData?: any }> {
    await this.ensureReady();
    if (!this.client || !this.bucket) {
      throw new Error('MinIO is not configured.');
    }
    const stream = await this.client.getObject(this.bucket, key);
    let metaData: any;
    try {
      metaData = await this.client.statObject(this.bucket, key);
    } catch {
      metaData = undefined;
    }
    return { stream, metaData };
  }

  async getPresignedUrl(key: string, expirySeconds = 3600): Promise<string> {
    await this.ensureReady();
    if (!this.client || !this.bucket) {
      throw new Error('MinIO is not configured.');
    }
    return this.client.presignedGetObject(this.bucket, key, expirySeconds);
  }

  async remove(key: string): Promise<void> {
    await this.ensureReady();
    if (!this.client || !this.bucket) return;
    try {
      await this.client.removeObject(this.bucket, key);
    } catch (err) {
      console.warn('[STORAGE] MinIO remove error:', err);
    }
  }
}

export const storageService = new StorageService();
