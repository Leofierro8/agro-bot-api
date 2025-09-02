const express = require('express');
const { ejecutarConsulta } = require('../conexion');
const jwt = require('jsonwebtoken');

// Middleware para verificar token JWT
const verificarToken = (req, res, next) => {
  const token = req.header('Authorization')?.replace('Bearer ', '');
  if (!token) {
    return res.status(401).json({ error: 'Token de acceso requerido' });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'tu_secreto_jwt_super_seguro_2024');
    req.usuario = decoded;
    next();
  } catch (error) {
    res.status(401).json({ error: 'Token inválido' });
  }
};

// Función para verificar que el chat pertenece al usuario
const verificarPropiedadChat = async (chatId, userId) => {
  const chat = await ejecutarConsulta(
    'SELECT * FROM chats WHERE id = ? AND user_id = ?',
    [chatId, userId]
  );
  return chat.length > 0;
};

// Función para obtener ID del sender
const obtenerSenderId = async (senderName) => {
  const sender = await ejecutarConsulta(
    'SELECT id FROM senders WHERE name = ?',
    [senderName]
  );
  return sender.length > 0 ? sender[0].id : null;
};

// Crear un router de Express
const router = express.Router();

router.post('/', verificarToken, async (req, res) => {
  try {
    const { chat_id, text, sender_name = 'user', statistics = null, is_restricted = false, is_error = false, chart_data = null } = req.body;

    // Validaciones
    if (!chat_id || chat_id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat es obligatorio' });
    }
    if (!text || text.trim() === '') {
      return res.status(400).json({ error: 'El texto del mensaje es obligatorio' });
    }

    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para acceder a este chat' });
    }

    // Obtener ID del sender
    const senderId = await obtenerSenderId(sender_name);
    if (!senderId) {
      return res.status(400).json({ error: 'Sender inválido' });
    }

    // Validar statistics si se proporciona
    let statisticsJson = null;
    if (statistics) {
      try {
        statisticsJson = typeof statistics === 'string' ? statistics : JSON.stringify(statistics);
      } catch (error) {
        return res.status(400).json({ error: 'Formato de statistics inválido' });
      }
    }

    // Validar chart_data si se proporciona
    let chartDataJson = null;
    if (chart_data) {
      try {
        chartDataJson = typeof chart_data === 'string' ? chart_data : JSON.stringify(chart_data);
      } catch (error) {
        return res.status(400).json({ error: 'Formato de chart_data inválido' });
      }
    }

    // Insertar nuevo mensaje
    const resultado = await ejecutarConsulta(
      `INSERT INTO messages (chat_id, text, sender_id, statistics, is_restricted, is_error, chart_data)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [chat_id, text.trim(), senderId, statisticsJson, is_restricted, is_error, chartDataJson]
    );

    // Actualizar la fecha de actividad del chat
    await ejecutarConsulta(
      'UPDATE chats SET updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [chat_id]
    );

    // Obtener el mensaje recién creado con información del sender
    const nuevoMensaje = await ejecutarConsulta(
      `SELECT m.*, s.name as sender_name
       FROM messages m
       JOIN senders s ON m.sender_id = s.id
       WHERE m.id = ?`,
      [resultado.insertId]
    );

    res.status(201).json({
      mensaje: 'Mensaje creado exitosamente',
      message: nuevoMensaje[0]
    });
  } catch (error) {
    console.error('Error al crear mensaje:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});


// ==================== OBTENER MENSAJES DE UN CHAT ====================
router.get('/chat/:chat_id', verificarToken, async (req, res) => {
  try {
    const { chat_id } = req.params;
    const { limit = 100, offset = 0, order = 'ASC' } = req.query;
    // Validar que el chat_id sea válido
    if (!chat_id || chat_id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para acceder a este chat' });
    }
    // Validar orden
    const ordenPermitido = ['ASC', 'DESC'].includes(order.toUpperCase()) ? order.toUpperCase() : 'ASC';
    // Obtener mensajes del chat
    const mensajes = await ejecutarConsulta(
      `SELECT m.*, s.name as sender_name
       FROM messages m
       JOIN senders s ON m.sender_id = s.id
       WHERE m.chat_id = ?
       ORDER BY m.timestamp ${ordenPermitido}
       LIMIT ? OFFSET ?`,
      [chat_id, parseInt(limit), parseInt(offset)]
    );
    // Obtener total de mensajes para paginación
    const totalMensajes = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM messages WHERE chat_id = ?',
      [chat_id]
    );
    res.json({
      mensaje: 'Mensajes obtenidos exitosamente',
      messages: mensajes,
      total: totalMensajes[0].total,
      chat_id: chat_id,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    console.error('Error al obtener mensajes:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER UN MENSAJE ESPECÍFICO ====================
router.get('/:id', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    // Validar que el ID sea válido
    if (!id || isNaN(id)) {
      return res.status(400).json({ error: 'ID de mensaje inválido' });
    }
    // Obtener mensaje con información del sender
    const mensaje = await ejecutarConsulta(
      `SELECT m.*, s.name as sender_name
       FROM messages m
       JOIN senders s ON m.sender_id = s.id
       WHERE m.id = ?`,
      [id]
    );
    if (mensaje.length === 0) {
      return res.status(404).json({ error: 'Mensaje no encontrado' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(mensaje[0].chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para acceder a este mensaje' });
    }
    res.json({
      mensaje: 'Mensaje obtenido exitosamente',
      message: mensaje[0]
    });
  } catch (error) {
    console.error('Error al obtener mensaje:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ACTUALIZAR MENSAJE ====================
router.put('/:id', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { text, statistics = null, is_restricted = false, is_error = false } = req.body;
    // Validaciones
    if (!id || isNaN(id)) {
      return res.status(400).json({ error: 'ID de mensaje inválido' });
    }
    if (!text || text.trim() === '') {
      return res.status(400).json({ error: 'El texto del mensaje es obligatorio' });
    }
    // Verificar que el mensaje existe
    const mensajeExistente = await ejecutarConsulta(
      'SELECT * FROM messages WHERE id = ?',
      [id]
    );
    if (mensajeExistente.length === 0) {
      return res.status(404).json({ error: 'Mensaje no encontrado' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(mensajeExistente[0].chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para modificar este mensaje' });
    }
    // Validar statistics si se proporciona
    let statisticsJson = null;
    if (statistics) {
      try {
        statisticsJson = typeof statistics === 'string' ? statistics : JSON.stringify(statistics);
      } catch (error) {
        return res.status(400).json({ error: 'Formato de statistics inválido' });
      }
    }
    // Actualizar mensaje
    await ejecutarConsulta(
      'UPDATE messages SET text = ?, statistics = ?, is_restricted = ?, is_error = ? WHERE id = ?',
      [text.trim(), statisticsJson, is_restricted, is_error, id]
    );
    // Obtener mensaje actualizado
    const mensajeActualizado = await ejecutarConsulta(
      `SELECT m.*, s.name as sender_name
       FROM messages m
       JOIN senders s ON m.sender_id = s.id
       WHERE m.id = ?`,
      [id]
    );
    res.json({
      mensaje: 'Mensaje actualizado exitosamente',
      message: mensajeActualizado[0]
    });
  } catch (error) {
    console.error('Error al actualizar mensaje:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ELIMINAR MENSAJE ====================
router.delete('/:id', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    // Validar que el ID sea válido
    if (!id || isNaN(id)) {
      return res.status(400).json({ error: 'ID de mensaje inválido' });
    }
    // Verificar que el mensaje existe
    const mensajeExistente = await ejecutarConsulta(
      'SELECT * FROM messages WHERE id = ?',
      [id]
    );
    if (mensajeExistente.length === 0) {
      return res.status(404).json({ error: 'Mensaje no encontrado' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(mensajeExistente[0].chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para eliminar este mensaje' });
    }
    // Eliminar mensaje
    await ejecutarConsulta(
      'DELETE FROM messages WHERE id = ?',
      [id]
    );
    res.json({
      mensaje: 'Mensaje eliminado exitosamente'
    });
  } catch (error) {
    console.error('Error al eliminar mensaje:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ELIMINAR TODOS LOS MENSAJES DE UN CHAT ====================
router.delete('/chat/:chat_id', verificarToken, async (req, res) => {
  try {
    const { chat_id } = req.params;
    // Validar que el chat_id sea válido
    if (!chat_id || chat_id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para eliminar mensajes de este chat' });
    }
    // Eliminar todos los mensajes del chat
    const resultado = await ejecutarConsulta(
      'DELETE FROM messages WHERE chat_id = ?',
      [chat_id]
    );
    res.json({
      mensaje: 'Todos los mensajes del chat eliminados exitosamente',
      mensajes_eliminados: resultado.affectedRows
    });
  } catch (error) {
    console.error('Error al eliminar mensajes del chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== BUSCAR MENSAJES EN UN CHAT ====================
router.get('/chat/:chat_id/buscar/:termino', verificarToken, async (req, res) => {
  try {
    const { chat_id, termino } = req.params;
    const { limit = 50, offset = 0 } = req.query;
    // Validaciones
    if (!chat_id || chat_id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    if (!termino || termino.trim() === '') {
      return res.status(400).json({ error: 'Término de búsqueda requerido' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para buscar en este chat' });
    }
    // Buscar mensajes
    const mensajes = await ejecutarConsulta(
      `SELECT m.*, s.name as sender_name
       FROM messages m
       JOIN senders s ON m.sender_id = s.id
       WHERE m.chat_id = ? AND m.text LIKE ?
       ORDER BY m.timestamp DESC
       LIMIT ? OFFSET ?`,
      [chat_id, `%${termino.trim()}%`, parseInt(limit), parseInt(offset)]
    );
    // Obtener total de resultados
    const totalResultados = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM messages WHERE chat_id = ? AND text LIKE ?',
      [chat_id, `%${termino.trim()}%`]
    );
    res.json({
      mensaje: 'Búsqueda realizada exitosamente',
      messages: mensajes,
      total: totalResultados[0].total,
      chat_id: chat_id,
      termino: termino.trim(),
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    console.error('Error al buscar mensajes:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER ESTADÍSTICAS DE MENSAJES ====================
router.get('/chat/:chat_id/estadisticas', verificarToken, async (req, res) => {
  try {
    const { chat_id } = req.params;
    // Validar que el chat_id sea válido
    if (!chat_id || chat_id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para acceder a las estadísticas de este chat' });
    }
    // Total de mensajes
    const totalMensajes = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM messages WHERE chat_id = ?',
      [chat_id]
    );
    // Mensajes por sender
    const mensajesPorSender = await ejecutarConsulta(
      `SELECT s.name, COUNT(*) as total
       FROM messages m
       JOIN senders s ON m.sender_id = s.id
       WHERE m.chat_id = ?
       GROUP BY s.name`,
      [chat_id]
    );
    // Mensajes con errores
    const mensajesConError = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM messages WHERE chat_id = ? AND is_error = TRUE',
      [chat_id]
    );
    // Mensajes restringidos
    const mensajesRestringidos = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM messages WHERE chat_id = ? AND is_restricted = TRUE',
      [chat_id]
    );
    // Último mensaje
    const ultimoMensaje = await ejecutarConsulta(
      `SELECT m.*, s.name as sender_name
       FROM messages m
       JOIN senders s ON m.sender_id = s.id
       WHERE m.chat_id = ?
       ORDER BY m.timestamp DESC
       LIMIT 1`,
      [chat_id]
    );
    res.json({
      mensaje: 'Estadísticas obtenidas exitosamente',
      estadisticas: {
        total_mensajes: totalMensajes[0].total,
        mensajes_por_sender: mensajesPorSender,
        mensajes_con_error: mensajesConError[0].total,
        mensajes_restringidos: mensajesRestringidos[0].total,
        ultimo_mensaje: ultimoMensaje.length > 0 ? ultimoMensaje[0] : null
      }
    });
  } catch (error) {
    console.error('Error al obtener estadísticas:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== MARCAR MENSAJE COMO ERROR ====================
router.patch('/:id/error', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { is_error = true } = req.body;
    // Validar que el ID sea válido
    if (!id || isNaN(id)) {
      return res.status(400).json({ error: 'ID de mensaje inválido' });
    }
    // Verificar que el mensaje existe
    const mensajeExistente = await ejecutarConsulta(
      'SELECT * FROM messages WHERE id = ?',
      [id]
    );
    if (mensajeExistente.length === 0) {
      return res.status(404).json({ error: 'Mensaje no encontrado' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(mensajeExistente[0].chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para modificar este mensaje' });
    }
    // Actualizar estado de error
    await ejecutarConsulta(
      'UPDATE messages SET is_error = ? WHERE id = ?',
      [is_error, id]
    );
    res.json({
      mensaje: `Mensaje ${is_error ? 'marcado como error' : 'desmarcado como error'} exitosamente`
    });
  } catch (error) {
    console.error('Error al actualizar estado de error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== MARCAR MENSAJE COMO RESTRINGIDO ====================
router.patch('/:id/restringido', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { is_restricted = true } = req.body;
    // Validar que el ID sea válido
    if (!id || isNaN(id)) {
      return res.status(400).json({ error: 'ID de mensaje inválido' });
    }
    // Verificar que el mensaje existe
    const mensajeExistente = await ejecutarConsulta(
      'SELECT * FROM messages WHERE id = ?',
      [id]
    );
    if (mensajeExistente.length === 0) {
      return res.status(404).json({ error: 'Mensaje no encontrado' });
    }
    // Verificar que el chat pertenece al usuario
    const esPropietario = await verificarPropiedadChat(mensajeExistente[0].chat_id, req.usuario.id);
    if (!esPropietario) {
      return res.status(403).json({ error: 'No tienes permisos para modificar este mensaje' });
    }
    // Actualizar estado de restricción
    await ejecutarConsulta(
      'UPDATE messages SET is_restricted = ? WHERE id = ?',
      [is_restricted, id]
    );
    res.json({
      mensaje: `Mensaje ${is_restricted ? 'marcado como restringido' : 'desmarcado como restringido'} exitosamente`
    });
  } catch (error) {
    console.error('Error al actualizar estado de restricción:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Exportar el router
module.exports = router;
