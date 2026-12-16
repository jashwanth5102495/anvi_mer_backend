import { Router, Request, Response } from 'express';
import { db } from '../data/db.js';

export const documentsRouter = Router();

// GET /api/documents/:id - Stream a stored document (PDF/image) inline so the admin app can view it
documentsRouter.get('/:id', (req: Request, res: Response) => {
  const doc = db.getDocument(req.params.id);
  if (!doc) {
    return res.status(404).json({ success: false, message: 'Document not found.' });
  }

  const buffer = Buffer.from(doc.data, 'base64');
  const safeName = (doc.fileName || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Cache-Control', 'private, max-age=300');
  return res.send(buffer);
});
