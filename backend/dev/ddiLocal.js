const mongoose = require('mongoose');

mongoose.set('autoCreate', false);
mongoose.set('autoIndex', false);

function validateLocalTarget(value = process.env.DDI_LOCAL_MONGODB_URI) {
  if (process.env.NODE_ENV === 'production') throw new Error('The DDI harness is local development only.');
  let uri;
  try { uri = new URL(value); } catch { throw new Error('Set DDI_LOCAL_MONGODB_URI to your local development database.'); }
  if (uri.protocol !== 'mongodb:' || !['localhost', '127.0.0.1', '[::1]'].includes(uri.hostname) ||
      !/^\/[a-zA-Z0-9_]+_(dev|test)$/.test(uri.pathname) || uri.search || uri.hash) {
    throw new Error('DDI_LOCAL_MONGODB_URI must use loopback and a database ending in _dev or _test, without query options.');
  }
  return uri.pathname.slice(1);
}

async function connectLocal() {
  const name = validateLocalTarget();
  await mongoose.connect(process.env.DDI_LOCAL_MONGODB_URI, {
    autoCreate: false, autoIndex: false, directConnection: true, serverSelectionTimeoutMS: 5000
  });
  console.error('Local DDI database:', name);
}

module.exports = { validateLocalTarget, connectLocal };
