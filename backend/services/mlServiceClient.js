const http = require('node:http');
const https = require('node:https');

const DEFAULT_ML_SERVICE_URL = 'http://localhost:8000';
const DEFAULT_TIMEOUT_MS = 10000;

class MlServiceError extends Error {
  constructor(message, statusCode = 502, details = null) {
    super(message);
    this.name = 'MlServiceError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Forward validated structured patient metrics to the Python FastAPI ML service.
 */
const predictDiseaseRisk = (
  payload,
  {
    baseUrl = process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS
  } = {}
) =>
  new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      const normalizedBase = String(baseUrl).replace(/\/+$/, '');
      parsedUrl = new URL(`${normalizedBase}/predict`);
    } catch {
      return reject(
        new MlServiceError('Invalid ML service URL configuration', 500)
      );
    }

    const body = JSON.stringify(payload);
    const transport = parsedUrl.protocol === 'https:' ? https : http;

    const req = transport.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: timeoutMs
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            return reject(
              new MlServiceError('Invalid response received from ML service', 502)
            );
          }

          if (res.statusCode >= 200 && res.statusCode < 300) {
            return resolve(parsed);
          }

          if (res.statusCode === 422) {
            return reject(
              new MlServiceError(
                parsed?.message || 'ML service rejected patient metrics',
                400,
                parsed?.errors || null
              )
            );
          }

          if (res.statusCode === 503) {
            return reject(
              new MlServiceError(
                parsed?.message || 'ML prediction model is temporarily unavailable',
                503
              )
            );
          }

          return reject(
            new MlServiceError(
              parsed?.message || 'ML service failed to compute risk prediction',
              502
            )
          );
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      reject(new MlServiceError('ML prediction service timed out', 504));
    });

    req.on('error', () => {
      reject(
        new MlServiceError(
          'Unable to reach ML prediction service. Ensure the FastAPI service is running.',
          503
        )
      );
    });

    req.write(body);
    req.end();
  });

module.exports = {
  MlServiceError,
  predictDiseaseRisk
};
