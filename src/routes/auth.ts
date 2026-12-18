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

function toSessionUser(user: any) {
  return {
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
  };
}

function sessionToken(userId: string) {
  return `anvi-jwt-${Buffer.from(userId).toString('base64')}-${Date.now()}`;
}

// In-memory OTP store keyed by normalized phone digits
const otpStore = new Map<string, { code: string; expiresAt: number; attempts: number }>();

function normalizePhone(raw: string) {
  return String(raw || '').replace(/\D/g, '');
}

function phonesMatch(a: string, b: string) {
  const x = normalizePhone(a);
  const y = normalizePhone(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10);
}

async function sendOtpSms(phone: string, code: string) {
  const to = phone.startsWith('+') ? phone : `+${phone}`;
  const apiKey = process.env.SENT_DM_API_KEY;
  const templateId = process.env.SENT_DM_TEMPLATE_ID;
  const codeParam = process.env.SENT_DM_CODE_PARAM || 'code';
  // Prefer sent.dm when configured.
  if (apiKey && templateId) {
    try {
      const res = await fetch('https://api.sent.dm/v3/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          to: [to],
          template: {
            id: templateId,
            parameters: { [codeParam]: code }
          },
          channel: ['sms']
        })
      });
      return res.ok;
    } catch (e) {
      return false;
    }
  }
  // Fallback to Twilio if still configured.
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;
  if (!sid || !token || !from) return false;
  try {
    const body = new URLSearchParams({
      To: to,
      From: from,
      Body: `Your Anvi Mercantile verification code is ${code}. It expires in 5 minutes.`
    });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: body.toString()
    });
    return res.ok;
  } catch (e) {
    return false;
  }
}

function findBuyerByPhone(phone: string) {
  const buyers = db.getUsers('buyer');
  return buyers.find((u) => phonesMatch(u.phone || '', phone));
}

function uniqueUserId(base: string) {
  let candidate = base;
  let i = 1;
  while (db.getUserByLogin(candidate)) {
    candidate = `${base}${i}`;
    i += 1;
  }
  return candidate;
}

// POST /auth/otp/send - Send a login OTP to a mobile number
// If SMS provider env vars are configured, the code is sent by SMS.
// Otherwise the code is returned in the response so the app can show it.
authRouter.post('/otp/send', async (req: Request, res: Response) => {
  const phoneRaw = String(req.body?.phone || '').trim();
  const digits = normalizePhone(phoneRaw);
  if (digits.length < 8 || digits.length > 15) {
    return res.status(400).json({ success: false, message: 'Please enter a valid mobile number.' });
  }
  const code = String(Math.floor(10000 + Math.random() * 90000));
  otpStore.set(digits, { code, expiresAt: Date.now() + 5 * 60 * 1000, attempts: 0 });
  const smsSent = await sendOtpSms(`+${digits}`, code);
  res.json({
    success: true,
    smsSent,
    message: smsSent ? 'OTP sent to your mobile number.' : 'OTP generated. SMS is not configured.',
    ...(smsSent ? {} : { devCode: code })
  });
});

// POST /auth/otp/verify - Verify the OTP and log in (creates a basic buyer if new)
authRouter.post('/otp/verify', (req: Request, res: Response) => {
  const phoneRaw = String(req.body?.phone || '').trim();
  const code = String(req.body?.code || '').trim();
  const digits = normalizePhone(phoneRaw);
  const entry = otpStore.get(digits);
  if (!entry) {
    return res.status(400).json({ success: false, message: 'Please request an OTP first.' });
  }
  if (Date.now() > entry.expiresAt) {
    otpStore.delete(digits);
    return res.status(400).json({ success: false, message: 'OTP expired. Please request a new code.' });
  }
  entry.attempts += 1;
  if (entry.attempts > 5) {
    otpStore.delete(digits);
    return res.status(429).json({ success: false, message: 'Too many attempts. Please request a new OTP.' });
  }
  if (code !== entry.code) {
    return res.status(401).json({ success: false, message: 'Incorrect OTP. Please check the code and try again.' });
  }
  otpStore.delete(digits);

  let user = findBuyerByPhone(phoneRaw);
  if (user && user.role !== 'buyer') {
    return res.status(403).json({ success: false, message: 'This mobile number belongs to a farmer account. Please use the Farmer app.' });
  }
  if (!user) {
    const baseId = `buyer${digits.slice(-6)}`;
    const userId = uniqueUserId(baseId);
    user = db.createUser({
      userId,
      password: `otp-${Math.random().toString(36).slice(2)}-${Date.now()}`,
      role: 'buyer',
      companyName: 'New Buyer',
      contactName: 'Buyer',
      email: `${userId}@buyer.anvi.app`,
      phone: `+${digits}`,
      country: '',
      destinationPort: '',
      status: 'ACTIVE',
      verificationStatus: 'UNVERIFIED',
      registrationSource: 'OTP',
      allocatedCommodities: []
    });
  }
  if (user.status === 'SUSPENDED') {
    return res.status(403).json({ success: false, message: 'Your account is suspended. Please contact Anvi Mercantile admin.' });
  }
  const updated = db.updateUser(user.id, { lastLoginAt: new Date().toISOString(), phone: user.phone || `+${digits}` }) || user;
  res.json({
    success: true,
    message: `Welcome, ${updated.contactName || updated.companyName}!`,
    token: sessionToken(updated.userId),
    user: toSessionUser(updated)
  });
});

// POST /auth/google - Log in with a Google ID token (verifies with Google tokeninfo)
authRouter.post('/google', async (req: Request, res: Response) => {
  const idToken = String(req.body?.idToken || '').trim();
  if (!idToken) {
    return res.status(400).json({ success: false, message: 'Google ID token is required.' });
  }
  try {
    const tokenRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
    const info: any = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !info?.email) {
      return res.status(401).json({ success: false, message: 'Google sign-in could not be verified. Please try again.' });
    }
    if (info.email_verified === 'false') {
      return res.status(401).json({ success: false, message: 'Your Google email is not verified.' });
    }
    const allowedAud = String(process.env.GOOGLE_CLIENT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (allowedAud.length > 0 && !allowedAud.includes(String(info.aud || ''))) {
      return res.status(401).json({ success: false, message: 'Google sign-in client does not match this app.' });
    }
    const email = String(info.email).toLowerCase();
    const googleId = String(info.sub || '');
    let user = db.getUsers('buyer').find((u) => (googleId && u.googleId === googleId) || (u.email || '').toLowerCase() === email);
    if (!user) {
      const baseId = email.split('@')[0].replace(/[^a-z0-9._-]/gi, '').slice(0, 24) || 'buyer';
      const userId = uniqueUserId(baseId.length >= 3 ? baseId : `buyer${baseId}`);
      user = db.createUser({
        userId,
        password: `google-${Math.random().toString(36).slice(2)}-${Date.now()}`,
        role: 'buyer',
        companyName: 'New Buyer',
        contactName: String(info.name || info.given_name || 'Buyer'),
        email,
        phone: '',
        country: '',
        destinationPort: '',
        status: 'ACTIVE',
        verificationStatus: 'UNVERIFIED',
        registrationSource: 'GOOGLE',
        googleId,
        allocatedCommodities: []
      });
    }
    if (user.status === 'SUSPENDED') {
      return res.status(403).json({ success: false, message: 'Your account is suspended. Please contact Anvi Mercantile admin.' });
    }
    const updated = db.updateUser(user.id, { lastLoginAt: new Date().toISOString(), googleId: googleId || user.googleId }) || user;
    res.json({
      success: true,
      message: `Welcome, ${updated.contactName || updated.companyName}!`,
      token: sessionToken(updated.userId),
      user: toSessionUser(updated)
    });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Could not reach Google sign-in. Please try again.' });
  }
});

// POST /auth/complete-buyer-profile - Logged-in unverified buyer submits profile + KYC for verification
const completeProfileSchema = z.object({
  userId: z.string().min(1, 'User ID is required'),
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

authRouter.post('/complete-buyer-profile', async (req: Request, res: Response) => {
  const parsed = completeProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: 'Please complete all required fields and upload all required documents.',
      errors: parsed.error.flatten().fieldErrors
    });
  }
  const body = parsed.data;
  const user = db.getUserByLogin(body.userId);
  if (!user || user.role !== 'buyer') {
    return res.status(404).json({ success: false, message: 'Buyer account not found. Please log in again.' });
  }
  if (user.verificationStatus === 'APPROVED') {
    return res.status(409).json({ success: false, message: 'Your buyer account is already verified.' });
  }
  if (user.verificationStatus === 'PENDING' || user.status === 'PENDING_APPROVAL') {
    return res.status(409).json({ success: false, message: 'Your application is already under review by admin.' });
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

  const updated = db.updateUser(user.id, {
    companyName: body.companyName,
    contactName: body.contactName,
    email: body.email.toLowerCase(),
    phone: body.phone,
    country: body.country,
    destinationPort: body.destinationPort,
    status: 'PENDING_APPROVAL',
    verificationStatus: 'PENDING',
    registrationSource: user.registrationSource === 'OTP' || user.registrationSource === 'GOOGLE' ? user.registrationSource : 'SELF',
    documents,
    verificationReason: undefined,
    approvedAt: undefined
  });

  res.json({
    success: true,
    message: 'Buyer profile submitted for verification. Admin will review your documents.',
    user: updated ? toSessionUser(updated) : null
  });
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

// GET /auth/profile/:userId - Current buyer profile / verification status (for the logged-in app)
authRouter.get('/profile/:userId', (req: Request, res: Response) => {
  const user = db.getUserById(req.params.userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'Account not found.' });
  }
  res.json({ success: true, user: toSessionUser(user) });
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
