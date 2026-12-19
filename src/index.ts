import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import { commoditiesRouter } from './routes/commodities.js';
import { ordersRouter } from './routes/orders.js';
import { trackingRouter } from './routes/tracking.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { documentsRouter } from './routes/documents.js';
import { farmerRouter } from './routes/farmer.js';
import { specialProductsRouter } from './routes/specialProducts.js';
import { whatsappRouter } from './routes/whatsapp.js';
import { cronService } from './services/cron.service.js';
import { db } from './data/db.js';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 4000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

// Security Middlewares
app.use(helmet({
  crossOriginResourcePolicy: false
}));

// Robust CORS with credential support for web app (5173), mobile preview (5174), and railway
app.use(cors({
  origin: (origin, callback) => {
    // allow requests with no origin (like mobile apps, curl, server-to-server)
    if (!origin) return callback(null, true);
    // Allow all localhost / 127.0.0.1 origins or any Railway origin
    return callback(null, true);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept']
}));
// Documents (base64) are sent in JSON bodies, so allow larger payloads
app.use(express.json({ limit: '100mb' }));

// Railway Required Health Check Route
app.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'healthy',
    service: 'anvi-mercantile-backend',
    database: db.getDatabaseStatus(),
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime())
  });
});

// API Root Information
app.get('/api', (_req: Request, res: Response) => {
  res.json({
    name: 'Anvi Mercantile B2B Export API',
    version: '1.0.0',
    documentation: 'https://anvimercantile.com',
    endpoints: {
      health: '/health',
      commodities: '/api/commodities',
      orders: '/api/orders',
      tracking: '/api/tracking',
      auth: '/api/auth'
    }
  });
});

// Mount Routes (supporting both /api and /api/v1)
app.use('/api/commodities', commoditiesRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/tracking', trackingRouter);
app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/farmer', farmerRouter);
app.use('/api/special-products', specialProductsRouter);
app.use('/api/whatsapp', whatsappRouter);
app.use('/api/documents', documentsRouter);
app.use('/api', whatsappRouter); // For /api/v1/tenants/...

app.use('/api/v1/commodities', commoditiesRouter);
app.use('/api/v1/orders', ordersRouter);
app.use('/api/v1/tracking', trackingRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/admin', adminRouter);
app.use('/api/v1/farmer', farmerRouter);
app.use('/api/v1/special-products', specialProductsRouter);
app.use('/api/v1/whatsapp', whatsappRouter);
app.use('/api/v1/documents', documentsRouter);

// Simple admin page to link WhatsApp sender number via QR code
app.get('/admin/whatsapp', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/html');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>RIVOO Admin - WhatsApp Link</title>
<style>
  body { font-family: system-ui, sans-serif; background:#0f172a; color:#f8fafc; display:flex; flex-direction:column; align-items:center; padding:24px; }
  h1 { color:#fdba74; }
  .card { background:#1e293b; border-radius:16px; padding:24px; max-width:420px; width:100%; text-align:center; box-shadow:0 8px 24px rgba(0,0,0,.4); }
  button { background:#ea580c; color:#fff; border:none; padding:12px 20px; border-radius:10px; font-size:15px; font-weight:700; cursor:pointer; margin:8px; }
  button:disabled { opacity:.6; cursor:not-allowed; }
  img { width:280px; height:280px; margin:16px auto; border-radius:12px; background:#fff; padding:8px; }
  .status { margin:12px 0; font-weight:600; }
  .num { color:#34d399; }
</style>
</head>
<body>
  <h1>WhatsApp Sender Link</h1>
  <div class="card">
    <p>Link the sender WhatsApp number by scanning the QR code below with WhatsApp on the phone.</p>
    <div class="status" id="status">Status: checking...</div>
    <div id="qrwrap"></div>
    <button id="gen" onclick="genQr()">Generate / Refresh QR</button>
    <button onclick="disconnect()">Disconnect</button>
    <p id="num" class="num"></p>
  </div>
<script>
  async function refreshStatus() {
    try {
      const r = await fetch('/api/whatsapp/status');
      const d = await r.json();
      document.getElementById('status').textContent = 'Status: ' + (d.status || 'unknown');
      if (d.connectedNumber) document.getElementById('num').textContent = 'Connected: +' + d.connectedNumber;
      if (d.qrCode) showQr(d.qrCode);
    } catch(e) { document.getElementById('status').textContent = 'Status: error'; }
  }
  function showQr(url) { document.getElementById('qrwrap').innerHTML = '<img src="' + url + '" alt="QR" />'; }
  async function genQr() {
    const btn = document.getElementById('gen'); btn.disabled = true;
    try {
      const r = await fetch('/api/whatsapp/qr', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ tenantId:'default' }) });
      const d = await r.json();
      if (d.qrCode) showQr(d.qrCode);
      document.getElementById('status').textContent = 'Status: ' + (d.status || 'unknown');
      if (d.connectedNumber) document.getElementById('num').textContent = 'Connected: +' + d.connectedNumber;
    } catch(e) { alert('Failed to generate QR'); }
    btn.disabled = false;
  }
  async function disconnect() {
    await fetch('/api/whatsapp/disconnect', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ tenantId:'default' }) });
    document.getElementById('qrwrap').innerHTML = '';
    document.getElementById('num').textContent = '';
    refreshStatus();
  }
  refreshStatus();
  setInterval(refreshStatus, 5000);
</script>
</body>
</html>`);
});

// Start Server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[ANVI-BACKEND] Server listening on port ${PORT}`);
  console.log(`[ANVI-BACKEND] Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`[ANVI-BACKEND] Health check available at: http://localhost:${PORT}/health`);
  
  // Initialize automated shift report cron
  cronService.init();
});
