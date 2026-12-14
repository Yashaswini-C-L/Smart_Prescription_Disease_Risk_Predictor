const mongoose = require('mongoose');

// Set before loading models so tests cannot create collections or indexes.
mongoose.set('autoCreate', false);
mongoose.set('autoIndex', false);

async function connectTestDatabase({ monitorCommands = false } = {}) {
  let uri;
  try {
    uri = new URL(process.env.TEST_MONGODB_URI);
  } catch {
    throw new Error('TEST_MONGODB_URI must identify a local development or test database.');
  }
  if (uri.protocol !== 'mongodb:' || !['127.0.0.1', 'localhost', '[::1]'].includes(uri.hostname) ||
      !/^\/[a-zA-Z0-9_]+_(dev|test)$/.test(uri.pathname) || uri.search || uri.hash) {
    throw new Error('TEST_MONGODB_URI must use a loopback host and a database ending in _dev or _test, without query options.');
  }
  await mongoose.connect(process.env.TEST_MONGODB_URI, {
    autoCreate: false, autoIndex: false, directConnection: true, serverSelectionTimeoutMS: 5000,
    monitorCommands
  });
  console.log('DDI test database:', mongoose.connection.name);
}

module.exports = { connectTestDatabase };
