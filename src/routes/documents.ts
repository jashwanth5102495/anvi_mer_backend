import { Router, Request, Response } from 'express';
import { db } from '../data/db.js';
import { storageService } from '../services/storage.service.js';

export const documentsRouter = Router();

// GET /api/documents/:id - Stream a stored document (PDF/image) inline so the admin app can view it
documentsRouter.get('/:id', async (req: Request, res: Response) => {
  const doc = db.getDocument(req.params.id);
  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found.' });
  }

  const safeName = (doc.fileName || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');

  // Stored in MinIO: stream from object storage (or redirect to a presigned URL)
  if (doc.storageKey && storageService.isConfigured()) {
    try {
      const { stream, metaData } = await storageService.getStream(doc.storageKey);
      res.setHeader('Content-Type', doc.mimeType || metaData?.metaData?.['content-type'] || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
      if (metaData?.size) res.setHeader('Content-Length', String(metaData.size));
      res.setHeader('Cache-Control', 'private, max-age=300');
      stream.on('error', (err) => {
        console.error('[DOCUMENTS] MinIO stream error:', err);
        if (!res.headersSent) res.status(500).end();
      });
      return stream.pipe(res);
    } catch (err) {
      console.warn('[DOCUMENTS] MinIO fetch failed, trying base64 fallback:', err);
    }
  }

  // Inline base64 storage fallback
  if (!doc.data) {
    return res.status(404).json({ success: false, message: 'Document data not available.' });
  }
  const buffer = Buffer.from(doc.data, 'base64');
  res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Cache-Control', 'private, max-age=300');
  return res.send(buffer);
});
