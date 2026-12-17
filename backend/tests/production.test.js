const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

process.env.CLIENT_URL = 'https://app.example.invalid';
process.env.TRUSTED_PROXY = '';
const { createProductionSite } = require('../production');

describe('Production HTTP routing without a database connection', () => {
  let directory, server, url;

  before(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-ui-'));
    fs.writeFileSync(path.join(directory, 'index.html'), '<main>App shell</main>');
    fs.mkdirSync(path.join(directory, 'assets'));
    fs.writeFileSync(path.join(directory, 'assets/app-123.js'), 'void 0');
    server = createProductionSite(directory).listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port;
  });

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (directory) fs.rmSync(directory, { recursive: true });
  });

  it('serves deep links with security headers and caches only fingerprinted assets long term', async () => {
    const page = await fetch(url + '/timeline/record');
    assert.equal(page.status, 200);
    assert.equal(await page.text(), '<main>App shell</main>');
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.get('x-powered-by'), null);
    const asset = await fetch(url + '/assets/app-123.js');
    assert.match(asset.headers.get('cache-control'), /immutable/);
    assert.equal(await asset.text(), 'void 0');
    assert.equal((await fetch(url + '/assets/missing.js')).status, 404);
  });

  it('preserves API JSON, authentication, error statuses and no-store caching', async () => {
    for (const [endpoint, status] of [
      ['/api/health', 200], ['/api/interactions/summary', 401], ['/api/missing', 404]
    ]) {
      const response = await fetch(url + endpoint);
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal((await response.json()).success, status === 200);
    }
  });

  it('rejects missing builds and public HTTP origins before connecting', () => {
    assert.throws(() => createProductionSite(path.join(directory, 'missing')), /Build the frontend/);
    const origin = process.env.CLIENT_URL;
    try {
      process.env.CLIENT_URL = 'http://app.example.invalid';
      assert.throws(() => createProductionSite(directory), /Invalid CLIENT_URL/);
    } finally {
      process.env.CLIENT_URL = origin;
    }
  });
});
