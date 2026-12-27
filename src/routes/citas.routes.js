const express = require('express');
const { queryDB, withTransaction } = require('../db');
const { verificarToken, verificarTaller, verificarAdmin } = require('../middleware/auth');
const { ESTADOS_CITA_VALIDOS } = require('../config/env');
const {
  esFechaISOSimple,
  esTelefonoValido,
  escaparLike,
  normalizarDigitosTelefono,
  SQL_TELEFONO_NORMALIZADO
} = require('../utils/validators');
const { registrarAuditoria } = require('../services/audit.service');
const { validarMecanicoCatalogoTx } = require('../utils/mecanicos');

const router = express.Router();
const ESTADOS_CITA_OCUPAN_HORARIO = new Set(['Programada']);

async function verificarEmpalmeMecanicoCita(execFn, { tallerId, fecha, hora, mecanico, estado, excluirId = null }) {
  const mec = String(mecanico || '').trim();
  if (!mec || !ESTADOS_CITA_OCUPAN_HORARIO.has(estado)) return;
  const params = [tallerId, fecha, hora, mec];
  let extra = '';
  if (excluirId) {
    params.push(excluirId);
    extra = ` AND id != $${params.length}`;
  }
  const rows = await execFn(
    `SELECT id, cliente_nombre FROM citas
     WHERE taller_id = $1 AND fecha = $2 AND hora = $3
       AND LOWER(TRIM(COALESCE(mecanico_asignado, ''))) = LOWER($4)
       AND estado = 'Programada'${extra}
     LIMIT 1`,
    params
  );
  if (rows.length > 0) {
    const err = new Error(
      `El mecánico "${mec}" ya tiene una cita activa el ${fecha} a las ${hora} (Cita #${rows[0].id} — ${rows[0].cliente_nombre}). Elige otro horario o mecánico.`
    );
    err.statusCode = 409;
    throw err;
  }
}

function esFechaISOValida(valor) {
  return esFechaISOSimple(valor);
}

function limpiarTexto(valor, maxLen = 255) {
  return String(valor ?? '').trim().slice(0, maxLen);
}

function parseEnteroPositivo(valor) {
  const n = parseInt(valor, 10);
  return !Number.isNaN(n) && n > 0 ? n : null;
}

function esHoraValida(valor) {
  return typeof valor === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(valor.trim());
}

function formatearVehiculoDesc(v) {
  if (!v) return '';
  const anioTxt = Number(v.anio) > 0 ? ` (${Number(v.anio)})` : '';
  return `${String(v.marca || '').trim()} ${String(v.modelo || '').trim()}${anioTxt}`.trim();
}

function esErrorUnico(err) {
  const msg = String(err?.message || '').toLowerCase();
  return err?.code === '23505' || msg.includes('unique') || msg.includes('duplicate');
}

// Listar citas del taller actual
router.get('/api/citas', verificarToken, verificarTaller, async (req, res) => {
  try {
    const estadoFiltro = String(req.query.estado || 'todas').trim();
    const desde = String(req.query.desde || '').trim();
    const hasta = String(req.query.hasta || '').trim();
    const mecanico = String(req.query.mecanico || 'todos').trim();
    const q = String(req.query.q || '').trim();

    const baseConds = ['c.taller_id = $1'];
    const baseParams = [req.tallerId];
    const pushBase = (condSql, val) => {
      baseParams.push(val);
      baseConds.push(condSql.replace(/\?/g, `$${baseParams.length}`));
    };

    if (desde && esFechaISOValida(desde)) {
      pushBase('c.fecha >= ?', desde);
    }
    if (hasta && esFechaISOValida(hasta)) {
      pushBase('c.fecha <= ?', hasta);
    }
    if (mecanico === '__SIN_ASIGNAR__') {
      baseConds.push(`TRIM(COALESCE(c.mecanico_asignado, '')) = ''`);
    } else if (mecanico && mecanico !== 'todos') {
      pushBase("LOWER(TRIM(COALESCE(c.mecanico_asignado, ''))) = LOWER(?)", mecanico);
    }
    if (q) {
      const patron = `%${escaparLike(q)}%`;
      baseParams.push(patron);
      const idx = baseParams.length;
      baseConds.push(
        `(LOWER(c.cliente_nombre) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(c.cliente_telefono) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(COALESCE(c.placas, '')) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(COALESCE(c.vehiculo_desc, '')) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(c.motivo) LIKE LOWER($${idx}) ESCAPE '!' OR LOWER(COALESCE(c.mecanico_asignado, '')) LIKE LOWER($${idx}) ESCAPE '!')`
      );
    }

    const baseWhere = `WHERE ${baseConds.join(' AND ')}`;

    const conteosRows = await queryDB(
      `SELECT c.estado, COUNT(*) AS total
       FROM citas c
       ${baseWhere}
       GROUP BY c.estado`,
      baseParams
    );

    const conteos = {
      total: 0,
      programadas: 0,
      activas: 0,
      cumplidas: 0,
      no_cumplidas: 0
    };

    conteosRows.forEach((row) => {
      const n = parseInt(row.total, 10) || 0;
      conteos.total += n;
      if (row.estado === 'Programada' || row.estado === 'Aprobada') {
        conteos.programadas += n;
        conteos.activas += n;
      } else if (row.estado === 'Cumplida') {
        conteos.cumplidas += n;
      } else if (row.estado === 'No cumplida' || row.estado === 'No llegó' || row.estado === 'Cancelada') {
        conteos.no_cumplidas += n;
      }
    });

    const listConds = [...baseConds];
    const listParams = [...baseParams];
    if (estadoFiltro === 'activas' || estadoFiltro === 'Programada') {
      listConds.push(`c.estado = 'Programada'`);
    } else if (estadoFiltro && estadoFiltro !== 'todas' && ESTADOS_CITA_VALIDOS.includes(estadoFiltro)) {
      listParams.push(estadoFiltro);
      listConds.push(`c.estado = $${listParams.length}`);
    }

    const listWhere = `WHERE ${listConds.join(' AND ')}`;
    const ordenSql =
      estadoFiltro === 'activas' || estadoFiltro === 'Programada'
        ? 'ORDER BY c.fecha ASC, c.hora ASC, c.id DESC'
        : 'ORDER BY c.fecha DESC, c.hora DESC, c.id DESC';

    const items = await queryDB(
      `SELECT c.id, c.cliente_id, c.vehiculo_id, c.cliente_nombre, c.cliente_telefono,
              c.vehiculo_desc, c.placas, c.fecha, c.hora, c.motivo, c.mecanico_asignado,
              c.notas, c.estado, c.veces_reagendada, c.fecha_anterior, c.hora_anterior,
              c.creado_por, c.editado_por, c.fecha_creacion,
              cl.es_flotilla
       FROM citas c
       LEFT JOIN clientes cl ON cl.id = c.cliente_id AND cl.taller_id = c.taller_id
       ${listWhere}
       ${ordenSql}
       LIMIT 500`,
      listParams
    );

    res.json({ items, conteos });
  } catch (err) {
    console.error('Error listando citas:', err);
    res.status(500).json({ error: 'Error al consultar la agenda de citas.' });
  }
});

// Agendar nueva cita aislada al taller actual
router.post('/api/citas', verificarToken, verificarTaller, async (req, res) => {
  try {
    const tipoCliente = String(req.body.tipo_cliente || (req.body.cliente_id ? 'existente' : 'nuevo')).trim().toLowerCase();
    const fecha = String(req.body.fecha || '').trim();
    const hora = String(req.body.hora || '').trim();
    const motivo = limpiarTexto(req.body.motivo, 500);
    const mecanico = limpiarTexto(req.body.mecanico_asignado, 120);
    const notas = limpiarTexto(req.body.notas, 800);
    const estadoInicial = ESTADOS_CITA_VALIDOS.includes(req.body.estado)
      ? req.body.estado
      : 'Programada';

    if (!esFechaISOValida(fecha)) {
      return res.status(400).json({ error: 'Ingresa una fecha válida para la cita (AAAA-MM-DD).' });
    }
    if (!esHoraValida(hora)) {
      return res.status(400).json({ error: 'Ingresa una hora válida para la cita (HH:MM).' });
    }
    if (!motivo || motivo.length < 3) {
      return res.status(400).json({ error: 'Indica el motivo o servicio solicitado para la cita.' });
    }

    const usuario = req.usuario?.username || 'sistema';

    if (tipoCliente === 'nuevo') {
      const nombre = limpiarTexto(req.body.cliente_nombre, 160);
      const telefono = limpiarTexto(req.body.cliente_telefono, 40);
      const email = limpiarTexto(req.body.cliente_email, 120);

      if (!nombre || nombre.length < 2) {
        return res.status(400).json({ error: 'Ingresa el nombre del nuevo cliente.' });
      }
      if (!telefono || !esTelefonoValido(telefono)) {
        return res.status(400).json({
          error: 'Ingresa un teléfono válido de 10 dígitos (ej. 998 123 4567) para el nuevo cliente.'
        });
      }

      const vehMarca = limpiarTexto(req.body.veh_marca, 60);
      const vehModelo = limpiarTexto(req.body.veh_modelo, 60);
      const vehPlacas = limpiarTexto(req.body.veh_placas, 30).toUpperCase();
      const vehAnioRaw = parseInt(req.body.veh_anio, 10);
      const vehAnio = !Number.isNaN(vehAnioRaw) && vehAnioRaw >= 1900 && vehAnioRaw <= 2100
        ? vehAnioRaw
        : new Date().getFullYear();

      const quiereVehiculo = Boolean(vehMarca || vehModelo || vehPlacas);
      if (quiereVehiculo && (!vehMarca || !vehModelo || !vehPlacas)) {
        return res.status(400).json({
          error: 'Para registrar el vehículo del cliente nuevo indica Marca, Modelo y Placas (o deja esos campos vacíos).'
        });
      }

      const resultado = await withTransaction(async (tx) => {
        const mecanicoValidado = await validarMecanicoCatalogoTx(tx.query, {
          tallerId: req.tallerId,
          mecanicoInput: mecanico
        });

        await verificarEmpalmeMecanicoCita(tx.query, {
          tallerId: req.tallerId,
          fecha,
          hora,
          mecanico: mecanicoValidado,
          estado: estadoInicial
        });

        const digitosTel = normalizarDigitosTelefono(telefono);
        const dupTel = await tx.query(
          `SELECT id, nombre FROM clientes WHERE taller_id = $1 AND (${SQL_TELEFONO_NORMALIZADO} = $2 OR telefono = $3) LIMIT 1`,
          [req.tallerId, digitosTel, telefono]
        );
        if (dupTel.length > 0) {
          const e = new Error(
            `Ya existe el cliente "${dupTel[0].nombre}" con ese teléfono. Selecciona "Cliente Existente" para buscarlo y autocompletar sus datos.`
          );
          e.statusCode = 409;
          throw e;
        }

        const insCliente = await tx.query(
          'INSERT INTO clientes (taller_id, nombre, telefono, email, notas) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [req.tallerId, nombre, telefono, email, 'Registrado desde Agenda de Citas']
        );
        const clienteId = insCliente[0]?.id;

        let vehiculoId = null;
        let vehiculoDesc = limpiarTexto(req.body.vehiculo_desc, 180);
        let placasFinal = limpiarTexto(req.body.placas, 40).toUpperCase();

        if (quiereVehiculo) {
          const dupPlaca = await tx.query(
            'SELECT id FROM vehiculos WHERE taller_id = $1 AND UPPER(placas) = UPPER($2)',
            [req.tallerId, vehPlacas]
          );
          if (dupPlaca.length > 0) {
            const e = new Error(`Ya existe un vehículo registrado con las placas ${vehPlacas}.`);
            e.statusCode = 409;
            throw e;
          }
          const insVeh = await tx.query(
            'INSERT INTO vehiculos (taller_id, cliente_id, marca, modelo, anio, placas, kilometraje) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
            [req.tallerId, clienteId, vehMarca, vehModelo, vehAnio, vehPlacas, 0]
          );
          vehiculoId = insVeh[0]?.id || null;
          vehiculoDesc = formatearVehiculoDesc({ marca: vehMarca, modelo: vehModelo, anio: vehAnio });
          placasFinal = vehPlacas;
        }

        const insCita = await tx.query(
          `INSERT INTO citas (
            taller_id, cliente_id, vehiculo_id, cliente_nombre, cliente_telefono,
            vehiculo_desc, placas, fecha, hora, motivo, mecanico_asignado,
            notas, estado, creado_por
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
          [
            req.tallerId,
            clienteId,
            vehiculoId,
            nombre,
            telefono,
            vehiculoDesc,
            placasFinal,
            fecha,
            hora,
            motivo,
            mecanicoValidado,
            notas,
            estadoInicial,
            usuario
          ]
        );

        return {
          id: insCita[0]?.id,
          cliente_id: clienteId,
          vehiculo_id: vehiculoId,
          cliente_creado: true,
          vehiculo_creado: Boolean(vehiculoId)
        };
      });

      return res.status(201).json({
        ...resultado,
        message: resultado.vehiculo_creado
          ? 'Cita agendada, cliente nuevo y vehículo registrados correctamente.'
          : 'Cita agendada y cliente nuevo registrado correctamente.'
      });
    }

    // Modo Cliente Existente (transaccional para evitar empalmes simultáneos)
    const clienteId = parseEnteroPositivo(req.body.cliente_id);
    if (!clienteId) {
      return res.status(400).json({ error: 'Busca y selecciona un cliente existente de la lista.' });
    }

    const creadoExist = await withTransaction(async (tx) => {
      const clienteRows = await tx.query('SELECT id, nombre, telefono FROM clientes WHERE id = $1 AND taller_id = $2', [
        clienteId,
        req.tallerId
      ]);
      if (clienteRows.length === 0) {
        const err = new Error('El cliente seleccionado no existe en tu taller.');
        err.statusCode = 404;
        throw err;
      }
      const cliente = clienteRows[0];

      let vehiculoId = parseEnteroPositivo(req.body.vehiculo_id);
      let vehiculoDesc = limpiarTexto(req.body.vehiculo_desc, 180);
      let placasFinal = limpiarTexto(req.body.placas, 40).toUpperCase();

      if (vehiculoId) {
        const vehRows = await tx.query(
          'SELECT id, marca, modelo, anio, placas FROM vehiculos WHERE id = $1 AND cliente_id = $2 AND taller_id = $3',
          [vehiculoId, clienteId, req.tallerId]
        );
        if (vehRows.length > 0) {
          vehiculoDesc = limpiarTexto(formatearVehiculoDesc(vehRows[0]), 180);
          placasFinal = limpiarTexto(String(vehRows[0].placas || '').toUpperCase(), 40);
        } else {
          vehiculoId = null;
        }
      }

      const clienteNombreSafe = limpiarTexto(cliente.nombre, 160);
      const clienteTelSafe = limpiarTexto(cliente.telefono, 40);

      const mecanicoValidado = await validarMecanicoCatalogoTx(tx.query, {
        tallerId: req.tallerId,
        mecanicoInput: mecanico
      });

      await verificarEmpalmeMecanicoCita(tx.query, {
        tallerId: req.tallerId,
        fecha,
        hora,
        mecanico: mecanicoValidado,
        estado: estadoInicial
      });

      const insCita = await tx.query(
        `INSERT INTO citas (
          taller_id, cliente_id, vehiculo_id, cliente_nombre, cliente_telefono,
          vehiculo_desc, placas, fecha, hora, motivo, mecanico_asignado,
          notas, estado, creado_por
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
        [
          req.tallerId,
          cliente.id,
          vehiculoId,
          clienteNombreSafe,
          clienteTelSafe,
          vehiculoDesc,
          placasFinal,
          fecha,
          hora,
          motivo,
          mecanicoValidado,
          notas,
          estadoInicial,
          usuario
        ]
      );

      return {
        id: insCita[0]?.id,
        cliente_id: cliente.id,
        vehiculo_id: vehiculoId
      };
    });

    res.status(201).json({
      ...creadoExist,
      cliente_creado: false,
      vehiculo_creado: false,
      message: 'Cita agendada correctamente.'
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (esErrorUnico(err)) {
      return res.status(409).json({ error: 'Ya existe un cliente o vehículo con esos datos.' });
    }
    console.error('Error creando cita:', err);
    res.status(500).json({ error: 'No se pudo agendar la cita.' });
  }
});

// Editar datos generales de una cita del taller actual (transaccional)
router.put('/api/citas/:id', verificarToken, verificarTaller, async (req, res) => {
  try {
    const id = parseEnteroPositivo(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID de cita inválido.' });

    const editRes = await withTransaction(async (tx) => {
      const existenteRows = await tx.query('SELECT * FROM citas WHERE id = $1 AND taller_id = $2', [
        id,
        req.tallerId
      ]);
      if (existenteRows.length === 0) {
        const err = new Error('Cita no encontrada.');
        err.statusCode = 404;
        throw err;
      }
      const actual = existenteRows[0];

      const fecha = String(req.body.fecha || actual.fecha).trim();
      const hora = String(req.body.hora || actual.hora).trim();
      const motivo = limpiarTexto(req.body.motivo ?? actual.motivo, 500);
      const mecanico = limpiarTexto(req.body.mecanico_asignado ?? actual.mecanico_asignado, 120);
      const notas = limpiarTexto(req.body.notas ?? actual.notas, 800);
      let estado = ESTADOS_CITA_VALIDOS.includes(req.body.estado) ? req.body.estado : actual.estado;
      const cambioFechaOHora = fecha !== String(actual.fecha || '').trim() || hora !== String(actual.hora || '').trim();
      const reactivadaPorReagendo = actual.estado === 'No cumplida' && cambioFechaOHora && estado === 'No cumplida';
      if (reactivadaPorReagendo) {
        estado = 'Programada';
      }
      const envioVehiculoId = req.body.vehiculo_id !== undefined;
      let vehiculoId = envioVehiculoId ? parseEnteroPositivo(req.body.vehiculo_id) : actual.vehiculo_id;
      let vehiculoDesc = limpiarTexto(req.body.vehiculo_desc ?? actual.vehiculo_desc, 180);
      let placas = limpiarTexto(req.body.placas ?? actual.placas, 40).toUpperCase();

      if (!esFechaISOValida(fecha)) {
        const err = new Error('Fecha inválida (usa AAAA-MM-DD).');
        err.statusCode = 400;
        throw err;
      }
      if (!esHoraValida(hora)) {
        const err = new Error('Hora inválida (usa HH:MM).');
        err.statusCode = 400;
        throw err;
      }
      if (!motivo || motivo.length < 3) {
        const err = new Error('El motivo de la cita es obligatorio.');
        err.statusCode = 400;
        throw err;
      }

      if (envioVehiculoId && vehiculoId) {
        if (!actual.cliente_id) {
          const err = new Error('Esta cita no está vinculada a un cliente para asignar un vehículo.');
          err.statusCode = 400;
          throw err;
        }
        const vehRows = await tx.query(
          'SELECT id, marca, modelo, anio, placas FROM vehiculos WHERE id = $1 AND cliente_id = $2 AND taller_id = $3',
          [vehiculoId, actual.cliente_id, req.tallerId]
        );
        if (vehRows.length === 0) {
          const err = new Error('El vehículo seleccionado no pertenece a este cliente.');
          err.statusCode = 400;
          throw err;
        }
        vehiculoDesc = limpiarTexto(formatearVehiculoDesc(vehRows[0]), 180);
        placas = limpiarTexto(String(vehRows[0].placas || '').toUpperCase(), 40);
      }

      const mecanicoValidado = await validarMecanicoCatalogoTx(tx.query, {
        tallerId: req.tallerId,
        mecanicoInput: mecanico,
        mecanicoPrevio: actual.mecanico_asignado
      });

      await verificarEmpalmeMecanicoCita(tx.query, {
        tallerId: req.tallerId,
        fecha,
        hora,
        mecanico: mecanicoValidado,
        estado,
        excluirId: id
      });

      const nextVeces = reactivadaPorReagendo
        ? (parseInt(actual.veces_reagendada, 10) || 0) + 1
        : parseInt(actual.veces_reagendada, 10) || 0;
      const fechaAnterior = reactivadaPorReagendo ? actual.fecha : actual.fecha_anterior || '';
      const horaAnterior = reactivadaPorReagendo ? actual.hora : actual.hora_anterior || '';

      await tx.exec(
        `UPDATE citas
         SET fecha = $1, hora = $2, motivo = $3, mecanico_asignado = $4,
             notas = $5, estado = $6, vehiculo_id = $7, vehiculo_desc = $8,
             placas = $9, fecha_anterior = $10, hora_anterior = $11,
             veces_reagendada = $12, editado_por = $13
         WHERE id = $14 AND taller_id = $15`,
        [
          fecha,
          hora,
          motivo,
          mecanicoValidado,
          notas,
          estado,
          vehiculoId,
          vehiculoDesc,
          placas,
          fechaAnterior,
          horaAnterior,
          nextVeces,
          req.usuario?.username || 'sistema',
          id,
          req.tallerId
        ]
      );
      return { estado, reactivadaPorReagendo };
    });

    res.json({
      id,
      estado: editRes.estado,
      reactivada: editRes.reactivadaPorReagendo,
      message: editRes.reactivadaPorReagendo
        ? 'Cita reagendada y activada nuevamente como Programada.'
        : 'Cita actualizada correctamente.'
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error editando cita:', err);
    res.status(500).json({ error: 'Error al actualizar la cita.' });
  }
});

// Cambio rápido de estado de cita del taller actual (valida empalme al reactivar a Programada)
router.put('/api/citas/:id/estado', verificarToken, verificarTaller, async (req, res) => {
  try {
    const id = parseEnteroPositivo(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID de cita inválido.' });

    const nuevoEstado = String(req.body.estado || '').trim();
    if (!ESTADOS_CITA_VALIDOS.includes(nuevoEstado)) {
      return res.status(400).json({ error: 'Estado de cita no válido.' });
    }

    const editRes = await withTransaction(async (tx) => {
      const existe = await tx.query(
        'SELECT id, fecha, hora, mecanico_asignado, notas FROM citas WHERE id = $1 AND taller_id = $2',
        [id, req.tallerId]
      );
      if (existe.length === 0) {
        const err = new Error('Cita no encontrada.');
        err.statusCode = 404;
        throw err;
      }

      await verificarEmpalmeMecanicoCita(tx.query, {
        tallerId: req.tallerId,
        fecha: existe[0].fecha,
        hora: existe[0].hora,
        mecanico: existe[0].mecanico_asignado,
        estado: nuevoEstado,
        excluirId: id
      });

      const notasNuevas = req.body.notas !== undefined
        ? limpiarTexto(req.body.notas, 800)
        : existe[0].notas;

      await tx.exec(
        'UPDATE citas SET estado = $1, notas = $2, editado_por = $3 WHERE id = $4 AND taller_id = $5',
        [nuevoEstado, notasNuevas, req.usuario?.username || 'sistema', id, req.tallerId]
      );
    });

    res.json({ id, estado: nuevoEstado, message: `Cita marcada como "${nuevoEstado}".` });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error cambiando estado de cita:', err);
    res.status(500).json({ error: 'Error al cambiar el estado de la cita.' });
  }
});

// Reagendar una cita del taller actual (transaccional)
router.put('/api/citas/:id/reagendar', verificarToken, verificarTaller, async (req, res) => {
  try {
    const id = parseEnteroPositivo(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID de cita inválido.' });

    const nuevaFecha = String(req.body.nueva_fecha || '').trim();
    const nuevaHora = String(req.body.nueva_hora || '').trim();
    const nuevoEstado = 'Programada';

    if (!esFechaISOValida(nuevaFecha)) {
      return res.status(400).json({ error: 'Selecciona una nueva fecha válida (AAAA-MM-DD).' });
    }
    if (!esHoraValida(nuevaHora)) {
      return res.status(400).json({ error: 'Selecciona una nueva hora válida (HH:MM).' });
    }

    const veces = await withTransaction(async (tx) => {
      const rows = await tx.query('SELECT * FROM citas WHERE id = $1 AND taller_id = $2', [id, req.tallerId]);
      if (rows.length === 0) {
        const err = new Error('Cita no encontrada.');
        err.statusCode = 404;
        throw err;
      }
      const actual = rows[0];

      const mecanicoRaw = req.body.mecanico_asignado !== undefined
        ? limpiarTexto(req.body.mecanico_asignado, 120)
        : actual.mecanico_asignado;
      const mecanicoValidado = await validarMecanicoCatalogoTx(tx.query, {
        tallerId: req.tallerId,
        mecanicoInput: mecanicoRaw,
        mecanicoPrevio: actual.mecanico_asignado
      });
      await verificarEmpalmeMecanicoCita(tx.query, {
        tallerId: req.tallerId,
        fecha: nuevaFecha,
        hora: nuevaHora,
        mecanico: mecanicoValidado,
        estado: nuevoEstado,
        excluirId: id
      });

      const motivoReagendo = limpiarTexto(req.body.notas, 400);
      const notasFinal = (motivoReagendo
        ? actual.notas
          ? `${actual.notas} | Reagendada: ${motivoReagendo}`
          : `Reagendada: ${motivoReagendo}`
        : String(actual.notas || '')
      ).slice(0, 800);

      const nextVeces = (parseInt(actual.veces_reagendada, 10) || 0) + 1;

      await tx.exec(
        `UPDATE citas
         SET fecha_anterior = $1,
             hora_anterior = $2,
             fecha = $3,
             hora = $4,
             estado = $5,
             mecanico_asignado = $6,
             notas = $7,
             veces_reagendada = $8,
             editado_por = $9
         WHERE id = $10 AND taller_id = $11`,
        [
          actual.fecha,
          actual.hora,
          nuevaFecha,
          nuevaHora,
          nuevoEstado,
          mecanicoValidado,
          notasFinal,
          nextVeces,
          req.usuario?.username || 'sistema',
          id,
          req.tallerId
        ]
      );
      return nextVeces;
    });

    res.json({
      id,
      fecha: nuevaFecha,
      hora: nuevaHora,
      estado: nuevoEstado,
      veces_reagendada: veces,
      message: `Cita reagendada para el ${nuevaFecha} a las ${nuevaHora}.`
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Error reagendando cita:', err);
    res.status(500).json({ error: 'No se pudo reagendar la cita.' });
  }
});

// Eliminar cita del taller actual (solo admin del taller)
router.delete('/api/citas/:id', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const id = parseEnteroPositivo(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID de cita inválido.' });

    const existe = await queryDB(
      'SELECT id, cliente_nombre, fecha, hora FROM citas WHERE id = $1 AND taller_id = $2',
      [id, req.tallerId]
    );
    if (existe.length === 0) {
      return res.status(404).json({ error: 'Cita no encontrada.' });
    }

    await queryDB('DELETE FROM citas WHERE id = $1 AND taller_id = $2', [id, req.tallerId]);
    await registrarAuditoria({
      req,
      accion: 'CITA_ELIMINADA',
      entidad: 'citas',
      entidad_id: id,
      detalle: `Cita #${id} de "${existe[0].cliente_nombre}" (${existe[0].fecha} ${existe[0].hora}) eliminada.`
    });
    res.json({ message: 'Cita eliminada correctamente.' });
  } catch (err) {
    console.error('Error eliminando cita:', err);
    res.status(500).json({ error: 'No se pudo eliminar la cita.' });
  }
});

module.exports = router;
