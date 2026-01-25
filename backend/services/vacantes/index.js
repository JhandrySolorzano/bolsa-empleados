require('dotenv').config();
const fastify = require('fastify')({
  logger: process.env.NODE_ENV !== 'production'
});
const admin = require('firebase-admin');
const security = require('../../shared/security');

// Inicializar Firebase
let credential;
if (process.env.FIREBASE_PRIVATE_KEY) {
  credential = admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  });
} else {
  let serviceAccount;
  try {
    serviceAccount = require('./serviceAccountKey.json');
  } catch {
    serviceAccount = require('../../../database/firestore/serviceAccountKey.json');
  }
  credential = admin.credential.cert(serviceAccount);
}

if (!admin.apps.length) {
  admin.initializeApp({ credential });
}

const db = admin.firestore();

// Configurar aplicación
const setupApp = async () => {
  // CORS
  await fastify.register(require('@fastify/cors'), {
    origin: process.env.CORS_ORIGIN || '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    credentials: true
  });

  // Configurar todas las medidas de seguridad
  await security.setupSecurity(fastify, db, {
    enableJWT: true,
    enableRateLimit: true,
    enableCSRF: false,
    enableSecurityHeaders: true,
    enableAuditLog: true,
    publicRoutes: ['/health', '/vacantes', '/vacantes/activas'],
    rateLimitOptions: {
      max: 60,
      timeWindow: '1 minute'
    }
  });

  // Health check (pública)
  fastify.get('/health', async () => ({
    status: 'healthy',
    service: 'vacantes',
    timestamp: new Date().toISOString()
  }));

  // Registrar rutas de vacantes
  require('./vacante')(fastify, db);
};

// Puerto
const PORT = process.env.VACANTES_PORT || process.env.PORT || 3003;

const start = async () => {
  try {
    await setupApp();
    await fastify.listen({ port: PORT, host: '0.0.0.0' });
    fastify.log.info(`Microservicio Vacantes corriendo en puerto ${PORT}`);
    fastify.log.info('✓ Seguridad habilitada: JWT, Rate Limiting, Security Headers, Audit Log');
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

const gracefulShutdown = async (signal) => {
  fastify.log.info(`Recibido ${signal}, cerrando servidor...`);
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

start();

module.exports = fastify;