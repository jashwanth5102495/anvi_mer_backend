import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../data/db.js';
import { sanitizeUser } from '../utils/documents.js';
import { whatsappService } from '../services/whatsapp.service.js';
import PDFDocument from 'pdfkit';
import { storageService } from '../services/storage.service.js';

export const adminRouter = Router();

// Validation schema for Admin creating mobile app users
const createMobileUserSchema = z.object({
  userId: z.string().min(3, 'User ID must be at least 3 characters').trim(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  role: z.enum(['buyer', 'farmer'], {
    errorMap: () => ({ message: 'Please select account role: buyer or farmer' })
  }),
  companyName: z.string().min(2, 'Company/Farm name is required'),
  contactName: z.string().min(2, 'Contact person name is required'),
  email: z.string().email('Valid email address is required'),
  phone: z.string().min(7, 'Phone number is required'),
  destinationPort: z.string().min(2, 'Destination port or Mandi hub is required'),
  mandiLocation: z.string().optional(),
  assignedContainer: z.string().optional(),
  allocatedCommodities: z.array(z.string()).optional()
});

// GET /api/admin/mobile-users - List all mobile app users (optionally filtered by ?role=buyer | farmer)
adminRouter.get('/mobile-users', (req: Request, res: Response) => {
  const roleQuery = req.query.role as 'buyer' | 'farmer' | undefined;
  const users = db.getUsers(roleQuery);
  const stats = db.getStats();

  res.json({
    success: true,
    total: users.length,
    buyersCount: stats.buyersCount,
    farmersCount: stats.farmersCount,
    data: users.map((u) => ({
      ...sanitizeUser(u),
      maskedPassword: '•'.repeat(8),
      rawPasswordForAdmin: u.password // Allows Admin to view & copy credentials for provisioned user
    }))
  });
});

// POST /api/admin/mobile-users - Create new buyer or farmer user from web admin dashboard
adminRouter.post('/mobile-users', (req: Request, res: Response) => {
  const result = createMobileUserSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(400).json({
      success: false,
      errors: result.error.flatten().fieldErrors
    });
  }

  const { userId, email, role, companyName } = result.data;

  // Check if user ID or email already exists
  const existingUser = db.getUserByLogin(userId) || db.getUserByLogin(email);

  if (existingUser) {
    return res.status(409).json({
      success: false,
      message: `User with ID "${userId}" or email "${email}" already exists.`
    });
  }

  const newUser = db.createUser({
    userId: result.data.userId,
    password: result.data.password,
    role: result.data.role,
    companyName: result.data.companyName,
    contactName: result.data.contactName,
    email: result.data.email,
    phone: result.data.phone,
    destinationPort: result.data.destinationPort,
    mandiLocation: result.data.mandiLocation || (result.data.role === 'farmer' ? result.data.destinationPort : undefined),
    status: 'ACTIVE',
    assignedContainer: result.data.assignedContainer || (result.data.role === 'farmer' ? undefined : 'AM-8840'),
    allocatedCommodities: result.data.allocatedCommodities || (result.data.role === 'farmer' ? ['sona-masoori-steam'] : ['1121-xxl-basmati-rice'])
  });

  res.status(201).json({
    success: true,
    message: `${role.toUpperCase()} Account for "${companyName}" (${newUser.userId}) provisioned successfully.`,
    data: {
      ...newUser,
      rawPasswordForAdmin: newUser.password
    }
  });
});

// PUT /api/admin/mobile-users/:id - Update status / password / role / details
adminRouter.put('/mobile-users/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const updates = req.body;

  const updatedUser = db.updateUser(id, updates);

  if (!updatedUser) {
    return res.status(404).json({
      success: false,
      message: 'Mobile user not found.'
    });
  }

  res.json({
    success: true,
    message: `Account "${updatedUser.userId}" updated successfully.`,
    data: {
      id: updatedUser.id,
      userId: updatedUser.userId,
      role: updatedUser.role,
      companyName: updatedUser.companyName,
      status: updatedUser.status,
      assignedContainer: updatedUser.assignedContainer,
      destinationPort: updatedUser.destinationPort
    }
  });
});

// DELETE /api/admin/mobile-users/:id - Delete mobile user
adminRouter.delete('/mobile-users/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const deleted = db.deleteUser(id);

  if (!deleted) {
    return res.status(404).json({
      success: false,
      message: 'Mobile user not found.'
    });
  }

  res.json({
    success: true,
    message: `Account "${id}" deleted successfully.`
  });
});

// GET /api/admin/buyer-applications - Buyer self-registration applications with KYC documents
adminRouter.get('/buyer-applications', (req: Request, res: Response) => {
  const statusFilter = String(req.query.status || 'ALL').toUpperCase();
  let buyers = db.getUsers('buyer').filter(b => b.verificationStatus !== 'UNVERIFIED');

  if (statusFilter === 'PENDING') {
    buyers = buyers.filter(b => b.verificationStatus === 'PENDING' || b.status === 'PENDING_APPROVAL');
  } else if (statusFilter === 'APPROVED') {
    buyers = buyers.filter(b => b.status === 'ACTIVE' && (b.verificationStatus === 'APPROVED' || !b.verificationStatus));
  } else if (statusFilter === 'REJECTED') {
    buyers = buyers.filter(b => b.verificationStatus === 'REJECTED' || b.status === 'REJECTED');
  }

  const stats = db.getStats();
  res.json({
    success: true,
    total: buyers.length,
    buyersCount: stats.buyersCount,
    data: buyers.map(b => sanitizeUser(b))
  });
});

// POST /api/admin/buyer-applications/:id/approve - Approve a buyer account
adminRouter.post('/buyer-applications/:id/approve', (req: Request, res: Response) => {
  const user = db.getUserById(req.params.id);
  if (!user || user.role !== 'buyer') {
    return res.status(404).json({ success: false, message: 'Buyer application not found.' });
  }

  const updated = db.updateUser(user.id, {
    status: 'ACTIVE',
    verificationStatus: 'APPROVED',
    verificationReason: undefined,
    approvedAt: new Date().toISOString()
  });

  res.json({
    success: true,
    message: `Buyer account "${user.companyName}" (${user.userId}) approved. The buyer can now log in.`,
    data: updated ? sanitizeUser(updated) : null
  });
});

// POST /api/admin/buyer-applications/:id/reject - Reject a buyer account with reason
adminRouter.post('/buyer-applications/:id/reject', (req: Request, res: Response) => {
  const user = db.getUserById(req.params.id);
  if (!user || user.role !== 'buyer') {
    return res.status(404).json({ success: false, message: 'Buyer application not found.' });
  }

  const reason = String(req.body?.reason || 'Documents did not meet verification requirements.').trim();
  const updated = db.updateUser(user.id, {
    status: 'REJECTED',
    verificationStatus: 'REJECTED',
    verificationReason: reason
  });

  res.json({
    success: true,
    message: `Buyer application "${user.companyName}" (${user.userId}) rejected.`,
    data: updated ? sanitizeUser(updated) : null
  });
});

// GET /api/admin/farmer-applications - Farmer self-registration applications
adminRouter.get('/farmer-applications', (req: Request, res: Response) => {
  const statusFilter = String(req.query.status || 'ALL').toUpperCase();
  let farmers = db.getUsers('farmer');

  if (statusFilter === 'PENDING') {
    farmers = farmers.filter(f => f.verificationStatus === 'PENDING' || f.status === 'PENDING_APPROVAL');
  } else if (statusFilter === 'APPROVED') {
    farmers = farmers.filter(f => f.status === 'ACTIVE' && (f.verificationStatus === 'APPROVED' || !f.verificationStatus));
  } else if (statusFilter === 'REJECTED') {
    farmers = farmers.filter(f => f.verificationStatus === 'REJECTED' || f.status === 'REJECTED');
  }

  const stats = db.getStats();
  res.json({
    success: true,
    total: farmers.length,
    farmersCount: stats.farmersCount,
    data: farmers.map(f => sanitizeUser(f))
  });
});

// POST /api/admin/farmer-applications/:id/approve - Approve a farmer account
adminRouter.post('/farmer-applications/:id/approve', (req: Request, res: Response) => {
  const user = db.getUserById(req.params.id);
  if (!user || user.role !== 'farmer') {
    return res.status(404).json({ success: false, message: 'Farmer application not found.' });
  }

  const updated = db.updateUser(user.id, {
    status: 'ACTIVE',
    verificationStatus: 'APPROVED',
    verificationReason: undefined,
    approvedAt: new Date().toISOString()
  });

  res.json({
    success: true,
    message: `Farmer account "${user.companyName}" (${user.userId}) approved. The farmer can now log in.`,
    data: updated ? sanitizeUser(updated) : null
  });
});

// POST /api/admin/farmer-applications/:id/reject - Reject a farmer account with reason
adminRouter.post('/farmer-applications/:id/reject', (req: Request, res: Response) => {
  const user = db.getUserById(req.params.id);
  if (!user || user.role !== 'farmer') {
    return res.status(404).json({ success: false, message: 'Farmer application not found.' });
  }

  const reason = String(req.body?.reason || 'Documents did not meet verification requirements.').trim();
  const updated = db.updateUser(user.id, {
    status: 'REJECTED',
    verificationStatus: 'REJECTED',
    verificationReason: reason
  });

  res.json({
    success: true,
    message: `Farmer application "${user.companyName}" (${user.userId}) rejected.`,
    data: updated ? sanitizeUser(updated) : null
  });
});

// GET /api/admin/stats and /api/admin/mobile-stats - Overview statistics
adminRouter.get(['/stats', '/mobile-stats'], (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: db.getStats()
  });
});

// GET /api/admin/farmer-listings - Real-time produce listings from farmers// GET /api/admin/farmer-listings - Real-time produce listings from farmers// GET /api/admin/farmer-listings - Real-time produce listings from farmers
adminRouter.get('/farmer-listings', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: db.getFarmerListings()
  });
});

// DELETE /api/admin/farmer-listings/:id - Admin remove farmer product from mobile app
adminRouter.delete('/farmer-listings/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const deleted = db.deleteFarmerListing(id);
  if (!deleted) {
    return res.status(404).json({
      success: false,
      message: `Product "${id}" not found in database.`
    });
  }
  res.json({
    success: true,
    message: `Product "${id}" successfully removed from mobile app & database.`
  });
});

// GET /api/admin/buyer-applications/:id/pdf - Download a complete PDF of a buyer application (details + documents)
adminRouter.get('/buyer-applications/:id/pdf', async (req: Request, res: Response) => {
  const user = db.getUserById(req.params.id);
  if (!user || user.role !== 'buyer') {
    return res.status(404).json({ success: false, message: 'Buyer application not found.' });
  }

  try {
    // Fetch full bytes for each document (MinIO or inline base64)
    const fetched: Array<{ key: string; doc: any; buffer?: Buffer }> = [];
    if (user.documents) {
      for (const key of Object.keys(user.documents)) {
        const d = user.documents[key];
        if (!d) continue;
        let buffer: Buffer | undefined;
        try {
          if (d.storageKey && storageService.isConfigured()) {
            const { stream } = await storageService.getStream(d.storageKey);
            const chunks: Buffer[] = [];
            await new Promise<void>((resolve, reject) => {
              stream.on('data', (c: any) => chunks.push(Buffer.from(c)));
              stream.on('end', () => resolve());
              stream.on('error', reject);
            });
            buffer = Buffer.concat(chunks);
          } else if (d.data) {
            buffer = Buffer.from(d.data, 'base64');
          }
        } catch (e) {
          console.warn('[ADMIN PDF] Failed to fetch document bytes:', e);
        }
        fetched.push({ key, doc: d, buffer });
      }
    }

    const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const pdf = new PDFDocument({ margin: 40, size: 'A4' });
      pdf.on('data', (c: any) => chunks.push(Buffer.from(c)));
      pdf.on('end', () => resolve(Buffer.concat(chunks)));
      pdf.on('error', reject);

      // Header
      pdf.fillColor('#EA580C').fontSize(20).text('ANVI MERCANTILE PVT. LTD.', { align: 'center' });
      pdf.fillColor('#64748B').fontSize(10).text('Buyer Application & KYC Report', { align: 'center' });
      pdf.moveDown(0.5);
      pdf.strokeColor('#E2E8F0').lineWidth(1).moveTo(40, pdf.y).lineTo(555, pdf.y).stroke();
      pdf.moveDown(1);

      pdf.fillColor('#0F172A').fontSize(14).text('Buyer Details', { underline: true });
      pdf.moveDown(0.3);
      const rows: Array<[string, any]> = [
        ['Company Name', user.companyName],
        ['User ID', user.userId],
        ['Contact Person', user.contactName],
        ['Email', user.email],
        ['Phone', user.phone],
        ['Country', user.country || '—'],
        ['Destination Port', user.destinationPort || '—'],
        ['Status', user.status],
        ['Verification Status', user.verificationStatus || '—'],
        ['Registration Source', user.registrationSource === 'SELF' ? 'Self registered' : 'Created by admin'],
        ['Registered At', user.createdAt ? new Date(user.createdAt).toLocaleString() : '—'],
        ['Approved At', user.approvedAt ? new Date(user.approvedAt).toLocaleString() : '—'],
        ['Rejection Reason', user.verificationReason || '—'],
      ];
      pdf.fontSize(10).fillColor('#1E293B');
      for (const [k, v] of rows) {
        pdf.font('Helvetica-Bold').text(`${k}: `, { continued: true });
        pdf.font('Helvetica').text(String(v ?? '—'));
      }
      pdf.moveDown(1);

      pdf.fillColor('#0F172A').fontSize(14).text('KYC Documents', { underline: true });
      pdf.moveDown(0.3);
      if (fetched.length === 0) {
        pdf.fontSize(10).fillColor('#64748B').text('No documents uploaded.');
      } else {
        for (const { doc: d, buffer } of fetched) {
          pdf.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text(d.label);
          pdf.font('Helvetica').fontSize(9).fillColor('#475569');
          pdf.text(`File: ${d.fileName} · Type: ${d.mimeType} · Size: ${Math.max(1, Math.round((d.size || 0) / 1024))} KB`);
          pdf.text(`Uploaded: ${d.uploadedAt ? new Date(d.uploadedAt).toLocaleString() : '—'}`);
          if (buffer && d.mimeType && String(d.mimeType).startsWith('image/')) {
            try {
              pdf.image(buffer, { fit: [220, 160] });
              pdf.moveDown(0.3);
            } catch (e) {
              pdf.fillColor('#B91C1C').text('Could not embed image.');
            }
          } else if (buffer && d.mimeType === 'application/pdf') {
            pdf.fillColor('#64748B').text('(PDF document — view separately via document link)');
          }
          pdf.moveDown(0.6);
          if (pdf.y > 700) pdf.addPage();
        }
      }

      pdf.moveDown(0.5);
      pdf.fillColor('#0F172A').fontSize(12).text('Document Links (for viewing):', { underline: true });
      pdf.fontSize(9).fillColor('#2563EB');
      for (const { doc: d } of fetched) {
        pdf.text(`${d.label}: /api/documents/${d.id}`);
      }

      pdf.moveDown(1);
      pdf.fillColor('#94A3B8').fontSize(8).text('Generated by Anvi Admin Desk · Confidential', { align: 'center' });

      pdf.end();
    });

    const safeCompany = (user.companyName || 'buyer').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Buyer_Application_${safeCompany}_${user.id}.pdf"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    return res.send(pdfBuffer);
  } catch (err: any) {
    console.error('[ADMIN PDF] generation failed:', err);
    return res.status(500).json({ success: false, message: err?.message || 'PDF generation failed.' });
  }
});
