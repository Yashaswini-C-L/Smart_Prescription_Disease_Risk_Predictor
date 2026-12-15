const express = require('express');
const { protect } = require('../middleware/authMiddleware');
const {
  searchMedicines, resolveMedicines, checkInteractions, getMetadata
} = require('../controllers/interactionController');
const { DISCLAIMER } = require('../services/ddi/interactionChecking');

const router = express.Router();
const paths = new Set(['/medicines/search', '/resolve', '/check', '/meta']);
const methods = new Set(['GET', 'POST', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']);
const prepared = Symbol('interactionResponsePrepared');

function prepareResponse(req, res) {
  if (res[prepared]) return;
  res[prepared] = true;
  const start = performance.now();
  // Use fixed paths only: never log query strings or arbitrary URL segments.
  const path = '/api/interactions' + (paths.has(req.path) ? req.path : '/*');
  const method = methods.has(req.method) ? req.method : 'OTHER';
  res.set('Cache-Control', 'no-store');
  const originalJson = res.json;
  res.json = function (body) {
    const payload = this.statusCode >= 500
      ? { success: false, message: 'Internal server error' }
      : body;
    return originalJson.call(this, { ...payload, disclaimer: DISCLAIMER });
  };
  res.once('finish', () => {
    console.info(JSON.stringify({ method, path, status: res.statusCode, timingMs: Number((performance.now() - start).toFixed(3)) }));
  });
}

router.use((req, res, next) => { prepareResponse(req, res); next(); });
router.use(protect);
// Supports the isolated router and is harmless when the host app already parsed JSON.
router.use(express.json({ limit: '10kb' }));
router.get('/medicines/search', searchMedicines);
router.post('/resolve', resolveMedicines);
router.post('/check', checkInteractions);
router.get('/meta', getMetadata);
router.use((req, res) => res.status(404).json({ success: false, message: 'API route not found' }));
function handleError(error, req, res, next) {
  if (res.headersSent) return next(error);
  // Exported separately as well: Express skips normal routers for upstream errors.
  prepareResponse(req, res);
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON payload received' });
  }
  if (error.type === 'entity.too.large') {
    return res.status(400).json({ success: false, message: 'JSON body exceeds the 10 KB limit.' });
  }
  return res.status(500).json({ success: false, message: 'Internal server error' });
}
router.use(handleError);
router.handleError = handleError;

module.exports = router;
