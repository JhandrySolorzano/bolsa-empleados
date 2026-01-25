require('dotenv').config();
const fastify = require('fastify')({
  logger: process.env.NODE_ENV !== 'production'
});
const admin = require('firebase-admin');
const security = require('../../shared/security');

let credential;
if (process.env.FIREBASE_PRIVATE_KEY) {
  credential = admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  });
} else {
  const serviceAccount = require('../../../database/firestore/serviceAccountKey.json');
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
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    credentials: true
  });

  // Configurar límite de tamaño para body (para archivos grandes)
  await fastify.register(require('@fastify/formbody'));

  // Configurar todas las medidas de seguridad
  await security.setupSecurity(fastify, db, {
    enableJWT: true,
    enableRateLimit: true,
    enableCSRF: false,
    enableSecurityHeaders: true,
    enableAuditLog: true,
    publicRoutes: ['/health', '/'],
    rateLimitOptions: {
      max: 60,
      timeWindow: '1 minute'
    }
  });

  // Health check (pública)
  fastify.get('/health', async () => ({
    status: 'healthy',
    service: 'proceso-laboral',
    timestamp: new Date().toISOString()
  }));

  // Ruta raíz (pública)
  fastify.get('/', async () => ({
    ok: true,
    mensaje: 'Microservicio de Proceso Laboral - CAIL',
    version: '1.0.0',
    descripcion: 'Gestión de documentación para contratación laboral'
  }));

  // Registrar rutas de proceso laboral
  require('./proceso-laboral')(fastify, db);
};

// Puerto
const PORT = process.env.PROCESO_LABORAL_PORT || process.env.PORT || 3011;

const start = async () => {
  try {
    await setupApp();
    await fastify.listen({ port: PORT, host: '0.0.0.0' });
    fastify.log.info(`Microservicio de Proceso Laboral en puerto ${PORT}`);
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
