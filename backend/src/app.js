const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const mongoose = require('mongoose');

const { apiRateLimiter } = require('./middleware/rateLimitMiddleware');
const { notFoundHandler, errorHandler } = require('./middleware/errorMiddleware');
const { isCloudinaryConfigured } = require('./config/cloudinary');
const { isEmailConfigured } = require('./config/email');

const authRoutes = require('./routes/authRoutes');
const documentRoutes = require('./routes/documentRoutes');
const billRoutes = require('./routes/billRoutes');
const warrantyRoutes = require('./routes/warrantyRoutes');
const serviceRecordRoutes = require('./routes/serviceRecordRoutes');
const reminderRoutes = require('./routes/reminderRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const fileRoutes = require('./routes/fileRoutes');
const emergencyRoutes = require('./routes/emergencyRoutes');

const app = express();

// Required behind Cloud Run / reverse proxies for accurate client IPs & HTTPS cookies
app.set('trust proxy', 1);

// Security HTTP headers (configured to permit Lucide icons CDN, Google Fonts, and Cloudinary PDF previews)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'wasm-unsafe-eval'", 'blob:', 'https://unpkg.com', 'https://cdn.jsdelivr.net'],
        workerSrc: ["'self'", 'blob:', 'https://unpkg.com', 'https://cdn.jsdelivr.net'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
        frameSrc: ["'self'", 'https://res.cloudinary.com', 'blob:'],
        connectSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com', 'http://localhost:*', 'http://127.0.0.1:*', 'https://*'],
        objectSrc: ["'self'", 'https://res.cloudinary.com', 'blob:'],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

// Build allowed CORS origins from FRONTEND_URL (supports comma-separated list)
function buildAllowedOrigins() {
  const origins = new Set();
  const raw = process.env.FRONTEND_URL || '';
  raw
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean)
    .forEach((o) => origins.add(o));

  if (process.env.NODE_ENV !== 'production') {
    [
      'http://localhost:5000',
      'http://127.0.0.1:5000',
      'http://localhost:5500',
      'http://127.0.0.1:5500',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://localhost:8080',
      'http://127.0.0.1:8080',
    ].forEach((o) => origins.add(o));
  }
  return origins;
}

app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;
    const baseOptions = {
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Cron-Secret'],
    };

    // Allow requests without Origin header (Flutter Android app, Postman, Cloud Scheduler)
    if (!origin) {
      return callback(null, { ...baseOptions, origin: true });
    }

    const normalized = origin.replace(/\/$/, '');
    const host = req.headers.host;

    // Always allow exact same-origin requests (e.g. Cloud Run serving both frontend and API)
    if (host && (normalized === `https://${host}` || normalized === `http://${host}`)) {
      return callback(null, { ...baseOptions, origin: true });
    }

    const allowed = buildAllowedOrigins();
    if (allowed.has(normalized)) {
      return callback(null, { ...baseOptions, origin: true });
    }

    return callback(new Error(`CORS policy blocked request from origin: ${origin}`));
  })
);

if (process.env.NODE_ENV !== 'test') {
  app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
}

app.use(cookieParser());
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Health check endpoint (used by Cloud Run readiness probes & troubleshooting)
app.get('/api/health', (req, res) => {
  const dbReadyState = mongoose.connection.readyState; // 1 = connected
  return res.status(200).json({
    success: true,
    message: 'DocCare API is running.',
    data: {
      environment: process.env.NODE_ENV || 'development',
      timestamp: new Date().toISOString(),
      services: {
        database: dbReadyState === 1 ? 'connected' : 'disconnected',
        cloudinary: isCloudinaryConfigured() ? 'configured' : 'not_configured',
        emailService: isEmailConfigured() ? 'configured' : 'not_configured',
      },
    },
  });
});

// Rate limit API endpoints
app.use('/api', apiRateLimiter);

// Mount REST API Routes (exact approved contract)
app.use('/api', authRoutes);
app.use('/api', dashboardRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/bills', billRoutes);
app.use('/api/warranties', warrantyRoutes);
app.use('/api/service-records', serviceRecordRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/emergency', emergencyRoutes);

// Return 404 JSON for unmatched /api/* endpoints
app.use('/api', notFoundHandler);

// Serve Frontend static website (enables single-URL public hosting on Google Cloud Run)
const frontendDir = path.resolve(__dirname, '../../frontend');
app.use(express.static(frontendDir));

app.get('/', (req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

// Centralized Error Middleware
app.use(errorHandler);

module.exports = app;
