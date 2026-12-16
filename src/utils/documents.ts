import crypto from 'crypto';
import { DocumentFile } from '../types/index.js';

export interface DocumentInput {
  fileName?: string;
  mimeType?: string;
  dataUrl?: string;
  data?: string;
}

export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024; // 8 MB per file

/**
 * Convert an uploaded document payload (data URL or raw base64) into a stored DocumentFile.
 * Throws an Error with a user-readable message when the file is missing or too large.
 */
export function makeDocument(label: string, input: DocumentInput | undefined, required = true): DocumentFile | undefined {
  if (!input || (!input.dataUrl && !input.data)) {
    if (required) throw new Error(`${label} is required.`);
    return undefined;
  }

  const raw = input.dataUrl || input.data || '';
  let mimeType = input.mimeType || 'application/octet-stream';
  let base64 = raw;

  const match = raw.match(/^data:([^;]+);base64,(.*)$/s);
  if (match) {
    mimeType = match[1] || mimeType;
    base64 = match[2] || '';
  }

  base64 = base64.replace(/\s+/g, '');
  if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
    throw new Error(`${label} is not a valid file.`);
  }

  const size = Buffer.from(base64, 'base64').length;
  if (size > MAX_DOCUMENT_BYTES) {
    throw new Error(`${label} is too large. Maximum size is 8 MB.`);
  }

  return {
    id: `doc_${crypto.randomUUID()}`,
    label,
    fileName: (input.fileName || `${label}.pdf`).slice(0, 160),
    mimeType,
    size,
    data: base64,
    uploadedAt: new Date().toISOString()
  };
}

/** Remove base64 bytes before sending documents to a client. */
export function documentMeta(doc: DocumentFile) {
  return {
    id: doc.id,
    label: doc.label,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    size: doc.size,
    uploadedAt: doc.uploadedAt,
    url: `/api/documents/${doc.id}`
  };
}

export function sanitizeDocuments(docs?: Record<string, DocumentFile>) {
  if (!docs) return {};
  const out: Record<string, ReturnType<typeof documentMeta>> = {};
  for (const key of Object.keys(docs)) {
    if (docs[key]) out[key] = documentMeta(docs[key]);
  }
  return out;
}

export function sanitizeOrder<T extends { documents?: Record<string, DocumentFile> }>(order: T) {
  const { documents, ...rest } = order;
  return { ...rest, documents: sanitizeDocuments(documents) };
}

export function sanitizeUser<T extends { password?: string; documents?: Record<string, DocumentFile> }>(user: T) {
  const { password, documents, ...rest } = user;
  return { ...rest, documents: sanitizeDocuments(documents) };
}
