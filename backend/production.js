// Single-origin deployment of the built React app and the existing Express API.
process.env.NODE_ENV = 'production';
require('dotenv').config();

const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const api = require('./server');
const connectDB = require('./config/db');
const { validateJwtConfig } = require('./config/jwtConfig');
const { securityHeaders } = require('./middleware/securityMiddleware');

const root = path.resolve(__dirname, '../frontend/build');

function createProductionSite(buildDir = root) {
  const index = path.join(buildDir, 'index.html');
  if (!fs.existsSync(index)) throw new Error('Build the frontend first.');
  const origin = new URL(process.env.CLIENT_URL);
  const localHttp = origin.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.origin !== process.env.CLIENT_URL || !(localHttp || origin.protocol === 'https:')) {
    throw new Error('Invalid CLIENT_URL');
  }
  // Trust only the configured reverse proxy addresses for IP-based limits.
  api.set('trust proxy', process.env.TRUSTED_PROXY || false);

  const site = express();
  site.disable('x-powered-by');
  site.use(securityHeaders);
  site.use((req, res, next) => {
    if (!/^\/api(?:\/|$)/i.test(req.path)) return next();
    res.set('Cache-Control', 'no-store');
    return api(req, res);
  });
  site.use('/assets', express.static(path.join(buildDir, 'assets'), { immutable: true, maxAge: '1y' }));
  site.use(express.static(buildDir, { index: false }));
  site.get('*', (req, res) => {
    if (path.extname(req.path) || !req.accepts('html')) return res.sendStatus(404);
    res.set('Cache-Control', 'no-cache').sendFile(index);
  });
  return site;
}

async function startProduction() {
  validateJwtConfig();
  const site = createProductionSite();
  await connectDB();
  return site.listen(Number(process.env.PORT || 5000), process.env.HOST);
}

if (require.main === module) {
  startProduction().then(server => {
    server.on('listening', () => console.log('Application listening'));
    server.on('error', () => {
      console.error('Unable to start the HTTP listener.');
      process.exit(1);
    });
  }).catch(() => {
    console.error('Startup failed. Check the frontend build, CLIENT_URL, JWT_SECRET and database configuration.');
    process.exit(1);
  });
}

module.exports = { createProductionSite, startProduction };
