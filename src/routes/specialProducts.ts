import { Router, Request, Response } from 'express';
import { db } from '../data/db.js';

export const specialProductsRouter = Router();

function cleanBody(body: any) {
  return {
    grade: String(body.grade || '').trim(),
    name: String(body.name || '').trim(),
    code: String(body.code || '').trim(),
    grainLength: String(body.grainLength || '').trim(),
    purity: String(body.purity || '').trim(),
    moisture: String(body.moisture || '').trim(),
    broken: String(body.broken || '').trim(),
    description: String(body.description || '').trim(),
    image: String(body.image || '').trim(),
  };
}

// GET /api/special-products
specialProductsRouter.get('/', (_req: Request, res: Response) => {
  let products = db.getSpecialProducts();
  // If the list is empty, restore the 6 default rice grades so buyer and admin always match.
  if (products.length === 0) products = db.seedSpecialDefaults();
  res.json({ success: true, total: products.length, data: products });
});

// POST /api/special-products/seed-defaults - add any missing default rice grades
specialProductsRouter.post('/seed-defaults', (_req: Request, res: Response) => {
  const products = db.seedSpecialDefaults();
  res.json({ success: true, total: products.length, data: products });
});

// POST /api/special-products
specialProductsRouter.post('/', (req: Request, res: Response) => {
  const data = cleanBody(req.body || {});
  if (!data.name || !data.grade || !data.code) {
    return res.status(400).json({
      success: false,
      message: 'Product name, grade and code are required.'
    });
  }
  const created = db.createSpecialProduct(data);
  res.status(201).json({ success: true, data: created });
});

// PUT /api/special-products/:id
specialProductsRouter.put('/:id', (req: Request, res: Response) => {
  const data = cleanBody(req.body || {});
  const updated = db.updateSpecialProduct(req.params.id, data);
  if (!updated) {
    return res.status(404).json({ success: false, message: 'Special product not found.' });
  }
  res.json({ success: true, data: updated });
});

// DELETE /api/special-products/:id
specialProductsRouter.delete('/:id', (req: Request, res: Response) => {
  const deleted = db.deleteSpecialProduct(req.params.id);
  if (!deleted) {
    return res.status(404).json({ success: false, message: 'Special product not found.' });
  }
  res.json({ success: true, message: 'Special product removed.' });
});
