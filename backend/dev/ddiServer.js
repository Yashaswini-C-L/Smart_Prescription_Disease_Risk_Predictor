const { connectLocal } = require('./ddiLocal');
const express = require('express');
const mongoose = require('mongoose');
const { validateJwtConfig } = require('../config/jwtConfig');
const { protect } = require('../middleware/authMiddleware');
const { getUserProfile, loginUser } = require('../controllers/authController');
const { getPatientProfiles } = require('../controllers/patientController');
const { validateLogin } = require('../middleware/validator');
const patientRouter = require('../routes/interactionRoutes');

function createDevApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));
  // Reuse Member 1's session/profile reads and login, without editing their modules.
  app.post('/api/auth/login', validateLogin, loginUser);
  app.get('/api/auth/profile', protect, getUserProfile);
  app.get('/api/patients', protect, getPatientProfiles);
  let router = patientRouter;
  if (process.env.DDI_DEMO === '1') {
    require('./ddiLocal').validateLocalTarget();
    const { getDemoPrescriptions } = require('./ddiDemoSource');
    router = patientRouter.createInteractionRouter(getDemoPrescriptions);
    app.use('/api/interactions', (req, res, next) => {
      res.set('X-DDI-Demo', 'DEMO DATA, local only');
      next();
    });
  }
  app.use('/api/interactions', router);
  app.use('/api/interactions', router.handleError);
  app.use((req, res) => res.status(404).json({ success: false, message: 'Local preview endpoint not available' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    return res.status(error.type === 'entity.parse.failed' ? 400 : 500)
      .json({ success: false, message: error.type === 'entity.parse.failed' ? 'Invalid JSON payload received' : 'Internal server error' });
  });
  return app;
}

async function startDevServer() {
  validateJwtConfig();
  const port = Number(process.env.DDI_DEV_PORT || 5001);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('DDI_DEV_PORT must be 1024–65535.');
  await connectLocal();
  const server = createDevApp().listen(port, '127.0.0.1', () => console.log(`DDI harness listening on loopback port ${port}`));
  const stop = () => server.close(() => mongoose.disconnect().then(() => process.exit(0)));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return server;
}

if (require.main === module) startDevServer().catch(() => {
  console.error('DDI harness failed. Check local database availability and development environment configuration.');
  process.exitCode = 1;
  mongoose.disconnect();
});

module.exports = { createDevApp, startDevServer };
