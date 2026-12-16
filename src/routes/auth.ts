import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../data/db.js';
import { makeDocument } from '../utils/documents.js';
import { DocumentFile } from '../types/index.js';

export const authRouter = Router();

const registerDocumentSchema = z.object({
  fileName: z.string().optional(),
  mimeType: z.string().optional(),
  dataUrl: z.string().min(10, 'Document file is required')
});

const registerBuyerSchema = z.object({
  userId: z.string().min(3, 'User ID must be at least 3 characters').max(40).trim(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  companyName: z.string().min(2, 'Company name is required'),
  contactName: z.string().min(2, 'Contact person name is required'),
  email: z.string().email('Valid email address is required'),
  phone: z.string().min(6, 'Phone number is required'),
  country: z.string().min(2, 'Country is required'),
  destinationPort: z.string().min(2, 'Destination port is required'),
  documents: z.object({
    companyRegistration: registerDocumentSchema,
    taxId: registerDocumentSchema,
    directorPassport: registerDocumentSchema,
    iecCode: registerDocumentSchema,
    addressProof: registerDocumentSchema
  })
});

// Buyer self-registration with KYC documents. Admin must approve before login.
authRouter.post('/register-buyer', async (req: Request, res: Response) => {
  const parsed = registerBuyerSchema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    return res.status(400).json({
      success: false,
      message: 'Please complete all required fields and upload all required documents.',
      errors: fieldErrors
    });
  }

  const body = parsed.data;
  const existing = db.getUserByLogin(body.userId) || db.getUserByLogin(body.email);
  if (existing) {
    return res.status(409).json({
      success: false,
      message: `An account with User ID "${body.userId}" or email "${body.email}" already exists.`
    });
  }

  let documents: Record<string, DocumentFile>;
  try {
    documents = {
      companyRegistration: (await makeDocument('Company Registration Certificate', body.documents.companyRegistration, true)) as DocumentFile,
      taxId: (await makeDocument('Tax ID (GST/VAT/EIN/TIN)', body.documents.taxId, true)) as DocumentFile,
      directorPassport: (await makeDocument('Director / Owner Passport Copy', body.documents.directorPassport, true)) as DocumentFile,
      iecCode: (await makeDocument('IEC Code (Import Export Code)', body.documents.iecCode, true)) as DocumentFile,
      addressProof: (await makeDocument('Proof of Company Address', body.documents.addressProof, true)) as DocumentFile
    };
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || 'Document upload failed.' });
  }

  const newUser = db.createUser({
    userId: body.userId,
    password: body.password,
    role: 'buyer',
    companyName: body.companyName,
    contactName: body.contactName,
    email: body.email.toLowerCase(),
    phone: body.phone,
    country: body.country,
    destinationPort: body.destinationPort,
    status: 'PENDING_APPROVAL',
    verificationStatus: 'PENDING',
    registrationSource: 'SELF',
    documents,
    assignedContainer: undefined,
    allocatedCommodities: []
  });

  res.status(201).json({
    success: true,
    message: 'Buyer account application submitted. Anvi Mercantile admin will verify your documents and approve your account.',
    data: {
      id: newUser.id,
      userId: newUser.userId,
      status: newUser.status,
      verificationStatus: newUser.verificationStatus
    }
  });
});

// Farmer self-registration with farm details. Admin must approve before login.
const registerFarmerSchema = z.object({
  userId: z.string().min(3, 'User ID must be at least 3 characters').max(40).trim(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  farmName: z.string().min(2, 'Farm / FPO name is required'),
  contactName: z.string().min(2, 'Contact person name is required'),
  email: z.string().email('Valid email address is required'),
  phone: z.string().min(6, 'Phone number is required'),
  country: z.string().min(2, 'Country is required'),
  farmLocation: z.string().min(2, 'Farm location is required'),
  mandiHub: z.string().min(2, 'Mandi hub is required')
});

authRouter.post('/register-farmer', async (req: Request, res: Response) => {
  const parsed = registerFarmerSchema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    return res.status(400).json({
      success: false,
      message: 'Please complete all required fields.',
      errors: fieldErrors
    });
  }

  const body = parsed.data;
  const existing = db.getUserByLogin(body.userId) || db.getUserByLogin(body.email);
  if (existing) {
    return res.status(409).json({
      success: false,
      message: `An account with User ID "${body.userId}" or email "${body.email}" already exists.`
    });
  }

  const newUser = db.createUser({
    userId: body.userId,
    password: body.password,
    role: 'farmer',
    companyName: body.farmName,
    contactName: body.contactName,
    email: body.email.toLowerCase(),
    phone: body.phone,
    country: body.country,
    destinationPort: body.mandiHub,
    mandiLocation: body.farmLocation,
    status: 'PENDING_APPROVAL',
    verificationStatus: 'PENDING',
    registrationSource: 'SELF',
    assignedContainer: undefined,
    allocatedCommodities: []
  });

  res.status(201).json({
    success: true,
    message: 'Farmer account application submitted. Anvi Mercantile admin will verify and approve your account.',
    data: {
      id: newUser.id,
      userId: newUser.userId,
      status: newUser.status,
      verificationStatus: newUser.verificationStatus
    }
  });
});

// Check buyer application status while the buyer waits for admin approval
// Requires the buyer's User ID and password so only the applicant can check it.
authRouter.post('/buyer-status', (req: Request, res: Response) => {
  const userId = String(req.body?.userId || '').trim();
  const password = String(req.body?.password || '');

  if (!userId || !password) {
    return res.status(400).json({ success: false, message: 'User ID and password are required.' });
  }

  const user = db.getUserByLogin(userId);
  if (!user || user.role !== 'buyer' || user.password !== password) {
    return res.status(401).json({ success: false, message: 'Invalid User ID or password.' });
  }

  const approved = user.status === 'ACTIVE' && (user.verificationStatus === 'APPROVED' || !user.verificationStatus);
  const rejected = user.status === 'REJECTED' || user.verificationStatus === 'REJECTED';

  return res.json({
    success: true,
    approved,
    rejected,
    status: user.status,
    verificationStatus: user.verificationStatus || 'APPROVED',
    approvedAt: user.approvedAt,
    reason: rejected ? user.verificationReason : undefined
  });
});

// Mobile App Credentials Login (User ID & Password - Provisioned by Admin) & Web Admin Login
authRouter.post('/login', (req: Request, res: Response) => {
  const { userId, password, identifier, email, role } = req.body;

  // Support Web Admin Login directly
  const loginEmail = (email || identifier || userId || '').trim().toLowerCase();
  if (loginEmail === 'admin' || loginEmail === 'admin@anvimercantile.com') {
    if (password === 'admin123') {
      return res.json({
        success: true,
        data: {
          accessToken: 'admin-access-token-anvi-hq-2026',
          user: {
            id: 'admin_01',
            email: 'admin@anvimercantile.com',
            role: 'ADMIN',
            name: 'Anvi Groups Admin'
          }
        }
      });
    } else {
      return res.status(401).json({
        success: false,
        error: { message: 'Invalid admin password.' }
      });
    }
  }

  // Regular Buyer & Farmer Mobile App Login
  const lookupId = (userId || identifier || '').trim();

  if (!lookupId) {
    return res.status(400).json({
      success: false,
      message: 'User ID is required.'
    });
  }

  // Look up user in database
  const user = db.getUserByLogin(lookupId);

  if (!user) {
    return res.status(401).json({
      success: false,
      message: `Invalid User ID "${lookupId}". Accounts are provisioned exclusively by Anvi Mercantile Administrator.`
    });
  }

  if (user.status === 'SUSPENDED') {
    return res.status(403).json({
      success: false,
      message: 'Your account is currently suspended by Administrator. Please contact Anvi Mercantile Desk.'
    });
  }

  // If role is explicitly provided during login, enforce role matching
  if (role && user.role !== role) {
    return res.status(403).json({
      success: false,
      message: `Account "${user.userId}" is registered as a ${user.role.toUpperCase()}. Please switch to the ${user.role === 'farmer' ? 'Farmer' : 'Buyer'} tab.`
    });
  }

  // Verify password
  if (!password || user.password !== password) {
    return res.status(401).json({
      success: false,
      message: 'Invalid Password. Please verify your credentials or contact Anvi Mercantile Admin.'
    });
  }

  // Self-registered buyers cannot log in until admin approves their documents
  if (user.status === 'PENDING_APPROVAL' || user.verificationStatus === 'PENDING') {
    return res.status(403).json({
      success: false,
      message: 'Your account is waiting for admin approval. You can log in after Anvi Mercantile admin verifies your documents.'
    });
  }

  if (user.status === 'REJECTED' || user.verificationStatus === 'REJECTED') {
    return res.status(403).json({
      success: false,
      message: user.verificationReason
        ? `Your account was rejected. Reason: ${user.verificationReason}`
        : 'Your account was rejected. Please contact Anvi Mercantile admin.'
    });
  }

  // Update last login timestamp in persistent database
  db.updateUser(user.id, { lastLoginAt: new Date().toISOString() });

  // Return authenticated session with exact role
  res.json({
    success: true,
    message: `Welcome back, ${user.companyName}!`,
    token: `anvi-jwt-${Buffer.from(user.userId).toString('base64')}-${Date.now()}`,
    user: {
      id: user.id,
      userId: user.userId,
      role: user.role,
      companyName: user.companyName,
      contactName: user.contactName,
      email: user.email,
      phone: user.phone,
      destinationPort: user.destinationPort,
      mandiLocation: user.mandiLocation || user.destinationPort,
      assignedContainer: user.assignedContainer,
      allocatedCommodities: user.allocatedCommodities,
      country: user.country,
      status: user.status,
      verificationStatus: user.verificationStatus || 'APPROVED',
      registrationSource: user.registrationSource || 'ADMIN',
      approvedAt: user.approvedAt,
      verificationReason: user.verificationReason
    }
  });
});

// Admin Auth verification (/auth/me)
authRouter.get('/me', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.includes('admin-access-token')) {
    return res.json({
      success: true,
      data: {
        id: 'admin_01',
        email: 'admin@anvimercantile.com',
        role: 'ADMIN',
        name: 'Anvi Groups Admin'
      }
    });
  }

  res.status(401).json({
    success: false,
    message: 'Unauthorized'
  });
});
