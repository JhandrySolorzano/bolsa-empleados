require('dotenv').config();
const fastify = require('fastify')({
  logger: process.env.NODE_ENV !== 'production'
});
const admin = require('firebase-admin');
const security = require('../../shared/security');

// Inicializar Firebase Admin
let credential;
if (process.env.FIREBASE_PRIVATE_KEY) {
  credential = admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  });
} else {
  const serviceAccount = require('./database/firestore');
  credential = admin.credential.cert(serviceAccount);
}

if (!admin.apps.length) {
  admin.initializeApp({ credential });
}

const db = admin.firestore();

// Configuración de aplicación
const setupApp = async () => {
  // Registrar plugins en orden correcto
  await fastify.register(require('@fastify/cors'), {
    origin: process.env.CORS_ORIGIN || '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    credentials: true
  });

  // Validar que existe COOKIE_SECRET
  if (!process.env.COOKIE_SECRET) {
    console.error('ERROR: COOKIE_SECRET no está definido en las variables de entorno');
    process.exit(1);
  }

  await fastify.register(require('@fastify/cookie'), {
    secret: process.env.COOKIE_SECRET,
    hook: 'onRequest'
  });

  // Validar que existe JWT_SECRET
  if (!process.env.JWT_SECRET) {
    console.error('ERROR: JWT_SECRET no está definido en las variables de entorno');
    process.exit(1);
  }

  await fastify.register(require('@fastify/jwt'), {
    secret: process.env.JWT_SECRET,
    sign: {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d'
    }
  });

  // Rate limiting global
  await fastify.register(require('@fastify/rate-limit'), {
    max: 100,
    timeWindow: '1 minute'
  });

  // Security headers
  await security.setupSecurityHeaders(fastify, {
    contentSecurityPolicy: process.env.NODE_ENV === 'production' ? security.productionHeaders.contentSecurityPolicy : false,
    hsts: process.env.NODE_ENV === 'production' ? security.productionHeaders.hsts : false
  });

  // Audit logging
  if (db) {
    const auditLogger = new security.AuditLogger(db, fastify.log);
    fastify.decorate('auditLog', auditLogger);
  }

  // Health check (pública)
  fastify.get('/health', async () => ({
    status: 'ok',
    service: 'auth-service',
    timestamp: new Date().toISOString()
  }));

  // Ruta raíz (pública)
  fastify.get('/', async () => ({
    ok: true,
    mensaje: 'Microservicio de Autenticación CAIL funcionando',
    version: '2.0.0',
    endpoints: {
      publicos: [
        'POST /auth/login - Login con cédula y contraseña (Rate limited: 5/min)',
        'POST /auth/refresh - Renovar tokens (Rate limited: 10/min)',
        'POST /auth/logout - Cerrar sesión',
        'GET /auth/verificar-empresa/:cedula - Verificar si cédula pertenece a empresa',
        'POST /auth/setup-admin - Crear admin inicial (solo una vez, Rate limited: 3/min)'
      ],
      autenticados: [
        'GET /auth/me - Obtener usuario actual',
        'PATCH /auth/cambiar-password - Cambiar contraseña'
      ],
      admin: [
        'POST /auth/usuarios - Crear usuario',
        'GET /auth/usuarios - Listar usuarios',
        'GET /auth/usuarios/:id - Obtener usuario',
        'PATCH /auth/usuarios/:id - Actualizar usuario',
        'POST /auth/usuarios/:id/resetear-password - Resetear contraseña',
        'PATCH /auth/usuarios/:id/estado - Activar/Desactivar usuario'
      ]
    }
  }));

  // Registrar rutas de autenticación (las rutas ahora tienen rate limiting individual)
  require('./auth')(fastify, db);
};

const PORT = process.env.AUTH_PORT || process.env.PORT || 3006;

const start = async () => {
  try {
    await setupApp();
    await fastify.listen({ port: PORT, host: '0.0.0.0' });
    fastify.log.info(`Microservicio Auth corriendo en puerto ${PORT}`);
    fastify.log.info('✓ Seguridad habilitada: JWT, Rate Limiting, Security Headers, Audit Log');
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();

module.exports = fastify;
