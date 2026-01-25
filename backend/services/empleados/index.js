'use strict';

require('dotenv').config();
const fastify = require('fastify')({ logger: true });
const admin = require('firebase-admin');
const security = require('../../shared/security');

// 🔹 Helpers Firestore
const { getNextSequentialId, serverTimestamp } = require('./functions');

// 🔹 Inicializar Firebase
admin.initializeApp();
const db = admin.firestore();

// 🔹 Puerto compatible con Cloud Run
const PORT = process.env.PORT || 8080;

// Configurar aplicación
const setupApp = async () => {
  // Configurar todas las medidas de seguridad
  await security.setupSecurity(fastify, db, {
    enableJWT: true,
    enableRateLimit: true,
    enableCSRF: false,
    enableSecurityHeaders: true,
    enableAuditLog: true,
    publicRoutes: ['/health'],
    rateLimitOptions: {
      max: 60,
      timeWindow: '1 minute'
    }
  });

  /* =========================
     HEALTH CHECK
  ========================= */
  fastify.get('/health', async () => ({
    ok: true,
    service: 'empleados'
  }));

  /* =========================
     EMPLEADOS
  ========================= */

  // Listar empleados - Solo admin o el mismo empleado
  fastify.get('/empleados', {
    preHandler: security.verifyAdmin
  }, async () => {
    const snapshot = await db.collection('empleado').get();
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  });

  // Actualizar empleado - Solo el mismo empleado o admin
  fastify.patch('/empleados/:cedula', {
    preHandler: security.verifyResourceOwnership('params.cedula')
  }, async (request) => {
    const { cedula } = request.params;

    await db
      .collection('empleado')
      .doc(String(cedula))
      .set(request.body, { merge: true });

    // Audit log
    if (fastify.auditLog) {
      await fastify.auditLog.log({
        event: 'EMPLEADO_UPDATED',
        severity: 'INFO',
        userId: request.user.cedula,
        ip: request.ip,
        userAgent: request.headers['user-agent'],
        resource: 'empleado',
        resourceId: cedula,
        action: 'update'
      });
    }

    return { id: cedula, actualizado: true };
  });

  // Eliminar empleado - Solo admin
  fastify.delete('/empleados/:cedula', {
    preHandler: security.verifyAdmin
  }, async (request) => {
    const { cedula } = request.params;

    await db
      .collection('empleado')
      .doc(String(cedula))
      .delete();

    // Audit log
    if (fastify.auditLog) {
      await fastify.auditLog.log({
        event: 'EMPLEADO_DELETED',
        severity: 'WARNING',
        userId: request.user.cedula,
        ip: request.ip,
        userAgent: request.headers['user-agent'],
        resource: 'empleado',
        resourceId: cedula,
        action: 'delete'
      });
    }

    return { id: cedula, eliminado: true };
  });

  // Crear perfil completo
  fastify.post('/empleados/perfil-completo', {
    preHandler: security.verifyEmpleado
  }, async (request, reply) => {
    const data = request.body;

    if (!data.cedula) {
      return reply.code(400).send({ error: 'El campo cedula es obligatorio' });
    }

    // Verificar que el empleado solo pueda crear su propio perfil
    if (request.user.tipoUsuario !== 'administrador' && data.cedula !== request.user.cedula) {
      return reply.code(403).send({ error: 'No puede crear perfil para otro empleado' });
    }

    const { historiaLaboral, competencias, ...datosEmpleado } = data;
    const cedula = String(data.cedula);

    if (!datosEmpleado.fechaPublicacion) {
      datosEmpleado.fechaPublicacion = serverTimestamp();
    }

    const empleadoRef = db.collection('empleado').doc(cedula);
    await empleadoRef.set(datosEmpleado, { merge: true });

    // Historial laboral
    if (historiaLaboral) {
      let idHistorial = historiaLaboral.idHistoriaLaboral;

      if (!idHistorial) {
        idHistorial = await getNextSequentialId(
          db,
          `empleado/${cedula}/historialLaboral`,
          'hist',
          3
        );
        historiaLaboral.idHistoriaLaboral = idHistorial;
      }

      if (!historiaLaboral.fechaIngreso) {
        historiaLaboral.fechaIngreso = serverTimestamp();
      }

      await empleadoRef
        .collection('historialLaboral')
        .doc(idHistorial)
        .set(historiaLaboral, { merge: true });
    }

    // Competencias
    if (competencias) {
      let idCompetencias = competencias.idCompetencias;

      if (!idCompetencias) {
        idCompetencias = await getNextSequentialId(
          db,
          `empleado/${cedula}/competencias`,
          'comp',
          3
        );
        competencias.idCompetencias = idCompetencias;
      }

      await empleadoRef
        .collection('competencias')
        .doc(idCompetencias)
        .set(competencias, { merge: true });
    }

    return {
      idEmpleado: cedula,
      creadoHistorial: !!historiaLaboral,
      creadoCompetencias: !!competencias
    };
  });

  /* =========================
     HISTORIAL LABORAL
  ========================= */

  // Obtener historial laboral - Solo el mismo empleado o admin
  fastify.get('/empleados/:cedula/historial-laboral', {
    preHandler: security.verifyResourceOwnership('params.cedula')
  }, async (request) => {
    const { cedula } = request.params;

    const snapshot = await db
      .collection('empleado')
      .doc(String(cedula))
      .collection('historialLaboral')
      .get();

    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  });

  // Actualizar historial laboral - Solo el mismo empleado o admin
  fastify.patch('/empleados/:cedula/historial-laboral/:idHistorial', {
    preHandler: security.verifyResourceOwnership('params.cedula')
  }, async (request) => {
    const { cedula, idHistorial } = request.params;

    await db
      .collection('empleado')
      .doc(String(cedula))
      .collection('historialLaboral')
      .doc(String(idHistorial))
      .set(request.body, { merge: true });

    return { idHistorial, actualizado: true };
  });

  // Eliminar historial laboral - Solo el mismo empleado o admin
  fastify.delete('/empleados/:cedula/historial-laboral/:idHistorial', {
    preHandler: security.verifyResourceOwnership('params.cedula')
  }, async (request) => {
    const { cedula, idHistorial } = request.params;

    await db
      .collection('empleado')
      .doc(String(cedula))
      .collection('historialLaboral')
      .doc(String(idHistorial))
      .delete();

    return { idHistorial, eliminado: true };
  });

  /* =========================
     COMPETENCIAS
  ========================= */

  // Obtener competencias - Solo el mismo empleado o admin
  fastify.get('/empleados/:cedula/competencias', {
    preHandler: security.verifyResourceOwnership('params.cedula')
  }, async (request) => {
    const { cedula } = request.params;

    const snapshot = await db
      .collection('empleado')
      .doc(String(cedula))
      .collection('competencias')
      .get();

    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  });

  // Actualizar competencias - Solo el mismo empleado o admin
  fastify.patch('/empleados/:cedula/competencias/:idCompetencias', {
    preHandler: security.verifyResourceOwnership('params.cedula')
  }, async (request) => {
    const { cedula, idCompetencias } = request.params;

    await db
      .collection('empleado')
      .doc(String(cedula))
      .collection('competencias')
      .doc(String(idCompetencias))
      .set(request.body, { merge: true });

    return { idCompetencias, actualizado: true };
  });

  // Eliminar competencias - Solo el mismo empleado o admin
  fastify.delete('/empleados/:cedula/competencias/:idCompetencias', {
    preHandler: security.verifyResourceOwnership('params.cedula')
  }, async (request) => {
    const { cedula, idCompetencias } = request.params;

    await db
      .collection('empleado')
      .doc(String(cedula))
      .collection('competencias')
      .doc(String(idCompetencias))
      .delete();

    return { idCompetencias, eliminado: true };
  });
};

/* =========================
   START SERVER
========================= */
const start = async () => {
  try {
    await setupApp();
    await fastify.listen({ port: PORT, host: '0.0.0.0' });
    console.log(`🚀 empleados-service corriendo en ${PORT}`);
    console.log('✓ Seguridad habilitada: JWT, Rate Limiting, Security Headers, Audit Log');
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
