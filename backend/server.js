const dotenv = require("dotenv");

// Load environment variables before importing modules that read process.env at load time
dotenv.config();

const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const connectDB = require("./config/db");
const { validateJwtConfig } = require("./config/jwtConfig");
const { validateMlServiceConfig } = require("./config/mlServiceConfig");
const { createStorageCleanupWorker } = require("./services/storageCleanupWorker");
const {
  securityHeaders,
  noSqlSanitizer,
  methodFilter,
} = require("./middleware/securityMiddleware");

const app = express();

// Disable Express fingerprint header
app.disable("x-powered-by");

const resolveTrustProxySetting = ({
  nodeEnv = process.env.NODE_ENV,
  render = process.env.RENDER,
  trustProxy = process.env.TRUST_PROXY,
} = {}) => {
  if (trustProxy !== undefined && String(trustProxy).trim() !== "") {
    const raw = String(trustProxy).trim().toLowerCase();
    if (raw === "false" || raw === "0") {
      return false;
    }
    const hops = Number(raw);
    if (Number.isInteger(hops) && hops >= 1 && hops <= 5) {
      return hops;
    }
    throw new Error(
      "[FATAL CONFIGURATION ERROR] TRUST_PROXY must be 'false' or an integer hop count between 1 and 5.",
    );
  }

  if (
    nodeEnv === "production" ||
    String(render || "").trim().toLowerCase() === "true"
  ) {
    // Render places one managed reverse proxy in front of the Express app
    return 1;
  }

  return false;
};

const configureTrustProxy = (targetApp = app, options = {}) => {
  const setting = resolveTrustProxySetting(options);
  targetApp.set("trust proxy", setting);
  return setting;
};

configureTrustProxy(app);

const addNormalizedOrigin = (allowedSet, rawEntry) => {
  if (typeof rawEntry !== "string") return;
  const trimmed = rawEntry.trim();
  if (!trimmed || trimmed === "*" || trimmed.toLowerCase() === "null") return;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return;
  }

  const origin = parsed.origin;
  allowedSet.add(origin);

  const webAppMatch = /^https:\/\/([a-z0-9-]+)\.web\.app$/i.exec(origin);
  if (webAppMatch) {
    allowedSet.add(`https://${webAppMatch[1].toLowerCase()}.firebaseapp.com`);
  }

  const firebaseAppMatch = /^https:\/\/([a-z0-9-]+)\.firebaseapp\.com$/i.exec(
    origin,
  );
  if (firebaseAppMatch) {
    allowedSet.add(`https://${firebaseAppMatch[1].toLowerCase()}.web.app`);
  }
};

const buildAllowedOrigins = ({
  clientUrl = process.env.CLIENT_URL,
  extraOrigins = process.env.CORS_ALLOWED_ORIGINS,
  firebaseProjectId = process.env.FIREBASE_PROJECT_ID,
  nodeEnv = process.env.NODE_ENV,
  render = process.env.RENDER,
} = {}) => {
  const allowed = new Set();

  for (const rawList of [clientUrl, extraOrigins]) {
    if (typeof rawList === "string" && rawList.trim()) {
      for (const token of rawList.split(",")) {
        addNormalizedOrigin(allowed, token);
      }
    }
  }

  if (
    typeof firebaseProjectId === "string" &&
    /^[a-z0-9-]+$/i.test(firebaseProjectId.trim())
  ) {
    const projectId = firebaseProjectId.trim().toLowerCase();
    allowed.add(`https://${projectId}.web.app`);
    allowed.add(`https://${projectId}.firebaseapp.com`);
  }

  const isProd =
    nodeEnv === "production" ||
    String(render || "").trim().toLowerCase() === "true";
  if (!isProd && allowed.size === 0) {
    allowed.add("http://localhost:3000");
  }

  return allowed;
};

const isOriginAllowed = (origin, allowedOrigins = buildAllowedOrigins()) => {
  if (origin === undefined) {
    // Allow requests without an Origin header (health checks, server-to-server, curl)
    return true;
  }
  if (typeof origin !== "string") {
    return false;
  }
  const trimmed = origin.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") {
    return false;
  }
  return allowedOrigins.has(trimmed);
};

// 1. HTTP Method Restriction
app.use(methodFilter);

// 2. OWASP Security Headers (Helmet-equivalent)
app.use(securityHeaders);

// 3. Hardened Multi-Origin CORS Configuration
app.use(
  cors({
    origin: (origin, callback) => {
      const allowedOrigins = buildAllowedOrigins();
      if (isOriginAllowed(origin, allowedOrigins)) {
        callback(null, true);
      } else {
        callback(new Error("Blocked by CORS policy"));
      }
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
    maxAge: 86400, // Cache preflight requests for 24 hours
  }),
);

// 4. Request Body Size Limits (Mitigate DoS & Buffer Overflow)
app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: true, limit: "10kb" }));

// 5. NoSQL Injection Defense (Sanitize $, . operators)
app.use(noSqlSanitizer);

// Root health check endpoint
app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Backend is running",
  });
});

// App Routes
app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/patients", require("./routes/patientRoutes"));
app.use("/api/dashboard", require("./routes/dashboardRoutes"));
app.use("/api/records", require("./routes/recordRoutes"));
app.use("/api/risk-assessments", require("./routes/riskAssessmentRoutes"));

app.use('/api/interactions', require('./routes/interactionRoutes'));
app.use('/api/interactions', require('./routes/interactionRoutes').handleError);

// 404 Handler (Generic message without reflecting req.originalUrl or query parameters)
app.use((req, res, next) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

// Global Centralized Error Handler (Fail-safe, no sensitive stack/error leakage)
app.use((err, req, res, next) => {
  // Handle JSON parse errors from invalid request bodies
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON payload received",
    });
  }

  // Handle CORS errors
  if (err.message === "Blocked by CORS policy") {
    return res.status(403).json({
      success: false,
      message: "CORS request rejected",
    });
  }

  // Log sanitized error metadata only (never raw error messages, stacks, or credentials)
  const errorName = err?.name || "ServerError";
  const errorCode = err?.code !== undefined ? ` (code: ${err.code})` : "";
  console.error(`[Unhandled Server Error] ${errorName}${errorCode}`);

  res.status(500).json({
    success: false,
    message: "Internal server error",
  });
});

/**
 * Asynchronously initializes and starts the Express server in strict order:
 * 1. Validate JWT configuration
 * 2. Await successful MongoDB connection
 * 3. Start HTTP listener
 */
const validateStartupConfig = () => {
  validateJwtConfig();
  return validateMlServiceConfig();
};

const defaultStartCleanupWorker = () => {
  const worker = createStorageCleanupWorker();
  return worker.start();
};

const startServer = async ({
  validateConfig = validateStartupConfig,
  dbConnect = connectDB,
  startCleanupWorker = defaultStartCleanupWorker,
} = {}) => {
  // Step 1: Validate security and proxy configuration before DB or network activity
  configureTrustProxy(app);
  validateConfig();

  // Step 2: Await database connection; throws if connection fails
  await dbConnect();

  // Step 3: Start listening on configured port only after config and DB succeed
  const PORT = process.env.PORT || 5000;
  const server = app.listen(PORT, () => {
    console.log(
      `[Server] Node.js server running in ${process.env.NODE_ENV || "development"} mode on port ${PORT}`,
    );
  });

  // Step 4: Start durable outbox cleanup worker and tie its lifecycle to server shutdown
  const cleanupWorker =
    typeof startCleanupWorker === "function" ? startCleanupWorker() : null;
  if (cleanupWorker && typeof cleanupWorker.stop === "function") {
    server.cleanupWorker = cleanupWorker;
    server.once("close", () => {
      cleanupWorker.stop({ waitForInFlight: false }).catch(() => {});
    });
  }

  return server;
};

const gracefulShutdown = async (server, { disconnectDb = () => mongoose.disconnect() } = {}) => {
  if (server?.cleanupWorker && typeof server.cleanupWorker.stop === "function") {
    await server.cleanupWorker.stop({ waitForInFlight: true });
  }
  if (server && typeof server.close === "function" && server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (typeof disconnectDb === "function" && mongoose.connection?.readyState !== 0) {
    await disconnectDb().catch(() => {});
  }
};

// Auto-start listener only when executed directly as entry point
if (require.main === module) {
  startServer()
    .then((server) => {
      const handleSignal = () => {
        gracefulShutdown(server)
          .then(() => process.exit(0))
          .catch(() => process.exit(1));
      };
      process.once("SIGINT", handleSignal);
      process.once("SIGTERM", handleSignal);
    })
    .catch((err) => {
      const errorName = err?.name || "StartupError";
      const errorCode = err?.code !== undefined ? ` (code: ${err.code})` : "";
      console.error(
        `[Startup Failure] Server failed to start: ${errorName}${errorCode}`,
      );
      process.exit(1);
    });
}

module.exports = app;
module.exports.startServer = startServer;
module.exports.gracefulShutdown = gracefulShutdown;
module.exports.configureTrustProxy = configureTrustProxy;
module.exports.resolveTrustProxySetting = resolveTrustProxySetting;
module.exports.buildAllowedOrigins = buildAllowedOrigins;
module.exports.isOriginAllowed = isOriginAllowed;
