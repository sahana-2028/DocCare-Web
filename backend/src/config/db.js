const mongoose = require('mongoose');

/**
 * Connect to MongoDB Atlas using Mongoose.
 * Uses MONGODB_URI from backend/.env.
 */
async function connectDB(uriOverride) {
  const uri = uriOverride || process.env.MONGODB_URI;

  if (!uri || uri.includes('<username>') || uri.includes('your_username')) {
    throw new Error(
      'MongoDB Atlas is not configured. Please set a valid MONGODB_URI in backend/.env ' +
        '(e.g. mongodb+srv://<user>:<password>@<cluster>.mongodb.net/doccare?retryWrites=true&w=majority).'
    );
  }

  const conn = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    autoIndex: true,
  });

  console.log(`MongoDB connected: ${conn.connection.host} (database: ${conn.connection.name})`);
  return conn;
}

mongoose.connection.on('disconnected', () => {
  if (process.env.NODE_ENV !== 'test') {
    console.warn('MongoDB connection lost. Attempting to reconnect...');
  }
});

mongoose.connection.on('reconnected', () => {
  if (process.env.NODE_ENV !== 'test') {
    console.log('MongoDB connection restored.');
  }
});

module.exports = connectDB;
