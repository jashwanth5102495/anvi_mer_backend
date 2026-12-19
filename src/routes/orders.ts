import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../data/db.js';
import { whatsappService } from '../services/whatsapp.service.js';
import { makeDocument, sanitizeOrder } from '../utils/documents.js';
import { DocumentFile } from '../types/index.js';

export const ordersRouter = Router();

const createOrderSchema = z.object({
  orderId: z.string().optional(),
  buyerId: z.string().optional(),
  commodityId: z.string().optional(),
  commodityName: z.string().optional(),
  items: z.array(z.any()).optional(),
  orderType: z.enum(['bulk', 'sample']).default('bulk'),
  volume: z.string().optional(),
  bagSize: z.string().default('25 kg'),
  destinationPort: z.string().optional(),
  contactName: z.string().optional(),
  contactEmail: z.string().optional(),
  contactPhone: z.string().optional(),
  companyName: z.string().optional(),
  totalAmount: z.union([z.number(), z.string()]).optional(),
  shippingFee: z.union([z.number(), z.string()]).optional(),
  paymentMethod: z.string().optional(),
  assignedContainer: z.string().optional(),
  userRole: z.enum(['buyer', 'farmer']).optional(),
  notes: z.string().optional(),
  destinationAddress: z.string().optional(),
  deliveryContact: z.string().optional(),
  buyerNotes: z.string().optional(),
  // Order compliance / shipping details
  consigneeName: z.string().optional(),
  consigneeAddress: z.string().optional(),
  consigneePhone: z.string().optional(),
  consigneeEmail: z.string().optional(),
  notifyParty: z.string().optional(),
  warehouseAddress: z.string().optional(),
  paymentTerms: z.string().optional(),
  incoterms: z.string().optional(),
  demurrageTerms: z.string().optional(),
  jurisdiction: z.string().optional(),
  orderDocuments: z.record(z.any()).optional(),
  status: z.string().optional(),
  paymentStatus: z.string().optional(),
  paymentReference: z.string().optional()
});

const REQUIRED_ORDER_FIELDS: Array<{ key: keyof typeof orderFieldLabels; label: string }> = [
  { key: 'consigneeName', label: 'Consignee legal name' },
  { key: 'consigneeAddress', label: 'Consignee address' },
  { key: 'consigneePhone', label: 'Consignee phone' },
  { key: 'consigneeEmail', label: 'Consignee email' },
  { key: 'notifyParty', label: 'Notify party at destination port' },
  { key: 'warehouseAddress', label: 'Destination port and warehouse address' },
  { key: 'paymentTerms', label: 'Payment terms' },
  { key: 'incoterms', label: 'Delivery terms (Incoterms)' },
  { key: 'demurrageTerms', label: 'Demurrage terms' },
  { key: 'jurisdiction', label: 'Jurisdiction' }
];

const orderFieldLabels = {
  consigneeName: '',
  consigneeAddress: '',
  consigneePhone: '',
  consigneeEmail: '',
  notifyParty: '',
  warehouseAddress: '',
  paymentTerms: '',
  incoterms: '',
  demurrageTerms: '',
  jurisdiction: ''
};

const REQUIRED_ORDER_DOCS: Array<{ key: string; label: string }> = [
  { key: 'bankDetails', label: 'Bank Details (Cancelled Cheque / Bank Letter)' },
  { key: 'bankReference', label: 'Bank Reference Letter / Trade References' },
  { key: 'purchaseOrder', label: 'Signed Purchase Order' },
  { key: 'salesContract', label: 'Signed Sales Contract' }
];

// GET: List all orders
ordersRouter.get('/', (_req: Request, res: Response) => {
  const orders = db.getOrders();
  res.json({
    success: true,
    total: orders.length,
    data: orders.map(o => sanitizeOrder(o))
  });
});

// POST: Create Proforma Quote Request / Container Booking / Mobile App Checkout
ordersRouter.post('/', async (req: Request, res: Response) => {
  const parseResult = createOrderSchema.safeParse(req.body);

  if (!parseResult.success) {
    return res.status(400).json({
      success: false,
      errors: parseResult.error.flatten().fieldErrors
    });
  }

  const orderData = parseResult.data;
  const isFarmerOrder = orderData.userRole === 'farmer';
  let orderDocuments: Record<string, DocumentFile> = {};

  if (!isFarmerOrder) {
    // Buyer orders: only approved buyers can place orders, and order documents are mandatory
    const buyer = orderData.buyerId ? db.getUserById(orderData.buyerId) : undefined;
    if (!buyer || buyer.role !== 'buyer') {
      return res.status(403).json({
        success: false,
        message: 'Please log in with an approved buyer account to place an order.'
      });
    }
    if (buyer.status !== 'ACTIVE' || (buyer.verificationStatus && buyer.verificationStatus !== 'APPROVED')) {
      return res.status(403).json({
        success: false,
        message: 'Your buyer account is not approved yet. You can place orders after admin approval.'
      });
    }

    const missingFields = REQUIRED_ORDER_FIELDS
      .filter(({ key }) => !String(orderData[key as keyof typeof orderData] || '').trim())
      .map(({ label }) => label);

    const uploaded = orderData.orderDocuments || {};
    const missingDocs = REQUIRED_ORDER_DOCS
      .filter(({ key }) => !uploaded[key] || !uploaded[key]?.dataUrl)
      .map(({ label }) => label);

    if (missingFields.length > 0 || missingDocs.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Order cannot be confirmed. Missing details: ${[...missingFields, ...missingDocs].join(', ')}.`,
        missingFields,
        missingDocuments: missingDocs
      });
    }

    try {
      const requiredDocLabels: Array<{ key: string; label: string }> = [
        ...REQUIRED_ORDER_DOCS,
        { key: 'creditReport', label: 'Credit Report (Dun & Bradstreet number)' }
      ];
      for (const { key, label } of requiredDocLabels) {
        const doc = await makeDocument(label, uploaded[key], REQUIRED_ORDER_DOCS.some(d => d.key === key));
        if (doc) orderDocuments[key] = doc;
      }
    } catch (err: any) {
      return res.status(400).json({ success: false, message: err?.message || 'Order document upload failed.' });
    }
  }

  const newOrder = db.createOrder({
    ...orderData,
    orderDocuments: undefined,
    documents: orderDocuments,
    commodityName: orderData.commodityName || (orderData.items && orderData.items.length > 0 ? orderData.items.map((i: any) => i.name).join(', ') : 'Wholesale Commodity Lot'),
    volume: orderData.volume || `${(orderData.items?.length || 1) * 20} MT FCL`,
    destinationPort: orderData.destinationPort || 'Jebel Ali Port (Dubai, UAE)',
    companyName: orderData.companyName || 'Import Trade Desk Partner',
    contactName: orderData.contactName || 'Trade Operations Manager',
    contactEmail: orderData.contactEmail || 'orders@anvimercantile.com',
    contactPhone: orderData.contactPhone || '+971 50 884 1029',
    totalAmount: orderData.totalAmount || 101.00,
    status: orderData.status === 'PAYMENT_PENDING' ? 'PAYMENT_PENDING' : 'PENDING_REVIEW',
    paymentStatus: orderData.paymentStatus || (orderData.status === 'PAYMENT_PENDING' ? 'PENDING' : undefined)
  } as any);

  // Dispatch automated WhatsApp alert to +91 8328246413
  whatsappService.sendOrderAlert(newOrder, 'default', '8328246413').catch((err) => {
    console.error('[Orders] WhatsApp order dispatch failed (caught safely):', err);
  });

  res.status(201).json({
    success: true,
    message: 'Order Placed Successfully! Synced to Anvi Mercantile Admin Desk in Real-Time.',
    data: sanitizeOrder(newOrder)
  });
});

// GET order by ID
ordersRouter.get('/:id', (req: Request, res: Response) => {
  const order = db.getOrders().find((o) => o.id === req.params.id || o.orderId === req.params.id);

  if (!order) {
    return res.status(404).json({
      success: false,
      message: 'Order not found'
    });
  }

  res.json({
    success: true,
    data: sanitizeOrder(order)
  });
});

// POST /:id/payment-proof - Buyer uploads bank transfer screenshot / payment slip
ordersRouter.post('/:id/payment-proof', async (req: Request, res: Response) => {
  const order = db.getOrders().find((o) => o.id === req.params.id || o.orderId === req.params.id);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }

  const files = Array.isArray(req.body?.files) ? req.body.files : [];
  if (files.length === 0) {
    return res.status(400).json({ success: false, message: 'Attach at least one payment screenshot or payment slip.' });
  }
  if (files.length > 6) {
    return res.status(400).json({ success: false, message: 'You can attach up to 6 files.' });
  }

  try {
    const paymentDocuments: Record<string, any> = {};
    for (let i = 0; i < files.length; i += 1) {
      const doc = await makeDocument(`Payment Proof ${i + 1}`, files[i], true);
      if (doc) paymentDocuments[`paymentProof_${Date.now()}_${i}`] = doc;
    }
    const updated = db.updateOrder(order.id, {
      paymentDocuments,
      paymentStatus: 'SUBMITTED',
      status: 'PAYMENT_SUBMITTED',
      paymentSubmittedAt: new Date().toISOString(),
      paymentReference: String(req.body?.reference || order.paymentReference || '').trim()
    });
    return res.json({
      success: true,
      message: 'Payment proof submitted. Admin will verify your payment.',
      data: sanitizeOrder(updated as any)
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || 'Payment proof upload failed.' });
  }
});

// PUT /:id/payment/verify - Admin verifies payment and starts the order
ordersRouter.put('/:id/payment/verify', (req: Request, res: Response) => {
  const order = db.getOrders().find((o) => o.id === req.params.id || o.orderId === req.params.id);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found' });
  }
  const updated = db.updateOrder(order.id, {
    paymentStatus: 'VERIFIED',
    paymentVerifiedAt: new Date().toISOString(),
    status: 'CONFIRMED',
    stageIndex: 0,
    confirmedAt: new Date().toISOString(),
    rejectionReason: undefined
  } as any);
  return res.json({
    success: true,
    message: `Payment verified for order "${order.id}". Order started.`,
    data: sanitizeOrder(updated as any)
  });
});

// PUT /:id/status - Update order status (Approve proforma, confirm procurement, dispatch, etc.)
ordersRouter.put('/:id/status', (req: Request, res: Response) => {
  const { status, rejectionReason, stageIndex, stage } = req.body;
  const allowed = ['PAYMENT_PENDING', 'PAYMENT_SUBMITTED', 'PENDING_REVIEW', 'PROFORMA_ISSUED', 'CONFIRMED', 'DISPATCHED', 'CANCELLED'];

  const existingOrder = db.getOrders().find((o) => o.id === req.params.id || o.orderId === req.params.id);
  if (existingOrder && existingOrder.paymentStatus && existingOrder.paymentStatus !== 'VERIFIED') {
    const isPaymentStatusOnly = status === 'PAYMENT_PENDING' || status === 'PAYMENT_SUBMITTED' || status === 'CANCELLED';
    if (!isPaymentStatusOnly) {
      return res.status(400).json({
        success: false,
        message: 'Verify the buyer payment first, then start the order status.'
      });
    }
  }

  const updates: any = {};
  if (typeof stageIndex === 'number') {
    const bounded = Math.max(0, Math.min(12, Math.floor(stageIndex)));
    updates.stageIndex = bounded;
    if (stage) updates.status = String(stage);
    else if (status && allowed.includes(status)) updates.status = status;
  } else if (status) {
    if (!allowed.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid order status. Allowed: ${allowed.join(', ')}`
      });
    }
    updates.status = status;
  }
  if (updates.status === 'CONFIRMED') {
    updates.confirmedAt = new Date().toISOString();
    updates.rejectionReason = undefined;
  }
  if (updates.status === 'CANCELLED' && rejectionReason) {
    updates.rejectionReason = String(rejectionReason);
  }
  if (!updates.status) updates.status = status || 'PENDING_REVIEW';

  const updated = db.updateOrder(req.params.id, updates);

  if (!updated) {
    return res.status(404).json({
      success: false,
      message: 'Order not found'
    });
  }

  res.json({
    success: true,
    message: status === 'CONFIRMED'
      ? `Order "${req.params.id}" confirmed. Procurement started.`
      : `Order "${req.params.id}" status updated to ${status}.`,
    data: sanitizeOrder(updated)
  });
});

// DELETE /:id - Delete order
ordersRouter.delete('/:id', (req: Request, res: Response) => {
  const deleted = db.deleteOrder(req.params.id);

  if (!deleted) {
    return res.status(404).json({
      success: false,
      message: 'Order not found'
    });
  }

  res.json({
    success: true,
    message: `Order "${req.params.id}" deleted successfully.`
  });
});
