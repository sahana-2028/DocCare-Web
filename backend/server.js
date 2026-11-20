const path = require('path');
const dotenv = require('dotenv');

// Load environment variables from DocCare/backend/.env
dotenv.config({ path: path.resolve(__dirname, '.env') });

const app = require('./src/app');
const connectDB = require('./src/config/db');
const { startScheduler, stopScheduler } = require('./src/services/schedulerService');
const { isCloudinaryConfigured } = require('./src/config/cloudinary');
const { isEmailConfigured } = require('./src/config/email');
const { isSmsConfigured } = require('./src/config/sms');

const PORT = parseInt(process.env.PORT || '5000', 10);

async function startServer() {
  console.log('=====================================================');
  console.log(' Starting DocCare Backend Server...');
  console.log('=====================================================');

  try {
    await connectDB();
  } catch (err) {
    console.error('Database startup failed:', err.message);
    process.exit(1);
  }

  console.log(
    `Service status -> Cloudinary: ${isCloudinaryConfigured() ? 'CONFIGURED' : 'NOT CONFIGURED'} | ` +
      `Email SMTP: ${isEmailConfigured() ? 'CONFIGURED' : 'NOT CONFIGURED'} | ` +
      `SMS Gateway: ${isSmsConfigured() ? 'CONFIGURED' : 'NOT CONFIGURED'}`
  );

  // Start persistent MongoDB-backed background reminder scheduler
  startScheduler();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`DocCare server listening on http://localhost:${PORT}`);
    console.log(`Health check: http://localhost:${PORT}/api/health`);
  });

  // Graceful shutdown for Cloud Run SIGTERM & local Ctrl+C
  const shutdown = (signal) => {
    console.log(`\nReceived ${signal}. Shutting down DocCare gracefully...`);
    stopScheduler();
    server.close(() => {
      console.log('HTTP server closed.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
