const express = require('express');
const { ejecutarConsulta } = require('../conexion');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');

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

// Crear un router de Express
const router = express.Router();

// ==================== CREAR NUEVO CHAT ====================
router.post('/', verificarToken, async (req, res) => {
  try {
    const { title } = req.body;
    // Validaciones
    if (!title || title.trim() === '') {
      return res.status(400).json({ error: 'El título del chat es obligatorio' });
    }
    // Generar ID único para el chat
    const chatId = uuidv4();
    // Insertar nuevo chat
    await ejecutarConsulta(
      `INSERT INTO chats (id, user_id, title, created_at, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [chatId, req.usuario.id, title.trim()]
    );
    // Obtener el chat recién creado
    const nuevoChat = await ejecutarConsulta(
      'SELECT * FROM chats WHERE id = ?',
      [chatId]
    );
    res.status(201).json({
      mensaje: 'Chat creado exitosamente',
      chat: nuevoChat[0]
    });
  } catch (error) {
    console.error('Error al crear chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER TODOS LOS CHATS DEL USUARIO ====================
router.get('/', verificarToken, async (req, res) => {
  try {
    const { limit = 50, offset = 0, ordenar = 'updated_at', direccion = 'DESC' } = req.query;
    // Validar parámetros de ordenamiento
    const camposPermitidos = ['created_at', 'updated_at', 'title'];
    const direccionesPermitidas = ['ASC', 'DESC'];
    const ordenarPor = camposPermitidos.includes(ordenar) ? ordenar : 'updated_at';
    const direccionOrden = direccionesPermitidas.includes(direccion.toUpperCase()) ? direccion.toUpperCase() : 'DESC';
    // Obtener chats del usuario
    const chats = await ejecutarConsulta(
      `SELECT * FROM chats
       WHERE user_id = ?
       ORDER BY ${ordenarPor} ${direccionOrden}
       LIMIT ? OFFSET ?`,
      [req.usuario.id, parseInt(limit), parseInt(offset)]
    );
    // Obtener total de chats para paginación
    const totalChats = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM chats WHERE user_id = ?',
      [req.usuario.id]
    );
    res.json({
      mensaje: 'Chats obtenidos exitosamente',
      chats: chats,
      total: totalChats[0].total,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    console.error('Error al obtener chats:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER UN CHAT ESPECÍFICO ====================
router.get('/:id', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    // Validar que el ID sea válido
    if (!id || id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    // Obtener chat específico
    const chat = await ejecutarConsulta(
      'SELECT * FROM chats WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    if (chat.length === 0) {
      return res.status(404).json({ error: 'Chat no encontrado' });
    }
    res.json({
      mensaje: 'Chat obtenido exitosamente',
      chat: chat[0]
    });
  } catch (error) {
    console.error('Error al obtener chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ACTUALIZAR TÍTULO DEL CHAT ====================
router.put('/:id', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { title } = req.body;
    // Validaciones
    if (!id || id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    if (!title || title.trim() === '') {
      return res.status(400).json({ error: 'El título es obligatorio' });
    }
    // Verificar que el chat existe y pertenece al usuario
    const chatExistente = await ejecutarConsulta(
      'SELECT * FROM chats WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    if (chatExistente.length === 0) {
      return res.status(404).json({ error: 'Chat no encontrado' });
    }
    // Actualizar chat
    await ejecutarConsulta(
      'UPDATE chats SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [title.trim(), id, req.usuario.id]
    );
    // Obtener chat actualizado
    const chatActualizado = await ejecutarConsulta(
      'SELECT * FROM chats WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    res.json({
      mensaje: 'Chat actualizado exitosamente',
      chat: chatActualizado[0]
    });
  } catch (error) {
    console.error('Error al actualizar chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ACTUALIZAR FECHA DE ÚLTIMA ACTIVIDAD ====================
router.patch('/:id/actividad', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    // Validar que el ID sea válido
    if (!id || id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    // Verificar que el chat existe y pertenece al usuario
    const chatExistente = await ejecutarConsulta(
      'SELECT * FROM chats WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    if (chatExistente.length === 0) {
      return res.status(404).json({ error: 'Chat no encontrado' });
    }
    // Actualizar fecha de última actividad
    await ejecutarConsulta(
      'UPDATE chats SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    res.json({
      mensaje: 'Fecha de actividad actualizada exitosamente'
    });
  } catch (error) {
    console.error('Error al actualizar actividad del chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ELIMINAR CHAT ====================
router.delete('/:id', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    // Validar que el ID sea válido
    if (!id || id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    // Verificar que el chat existe y pertenece al usuario
    const chatExistente = await ejecutarConsulta(
      'SELECT * FROM chats WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    if (chatExistente.length === 0) {
      return res.status(404).json({ error: 'Chat no encontrado' });
    }
    // Eliminar chat
    const resultado = await ejecutarConsulta(
      'DELETE FROM chats WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    if (resultado.affectedRows === 0) {
      return res.status(404).json({ error: 'Chat no encontrado' });
    }
    res.json({
      mensaje: 'Chat eliminado exitosamente'
    });
  } catch (error) {
    console.error('Error al eliminar chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ELIMINAR TODOS LOS CHATS DEL USUARIO ====================
router.delete('/', verificarToken, async (req, res) => {
  try {
    const resultado = await ejecutarConsulta(
      'DELETE FROM chats WHERE user_id = ?',
      [req.usuario.id]
    );
    res.json({
      mensaje: 'Todos los chats eliminados exitosamente',
      chats_eliminados: resultado.affectedRows
    });
  } catch (error) {
    console.error('Error al eliminar todos los chats:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== BUSCAR CHATS POR TÍTULO ====================
router.get('/buscar/:termino', verificarToken, async (req, res) => {
  try {
    const { termino } = req.params;
    const { limit = 20, offset = 0 } = req.query;
    // Validar término de búsqueda
    if (!termino || termino.trim() === '') {
      return res.status(400).json({ error: 'Término de búsqueda requerido' });
    }
    // Buscar chats
    const chats = await ejecutarConsulta(
      `SELECT * FROM chats
       WHERE user_id = ? AND title LIKE ?
       ORDER BY updated_at DESC
       LIMIT ? OFFSET ?`,
      [req.usuario.id, `%${termino.trim()}%`, parseInt(limit), parseInt(offset)]
    );
    // Obtener total de resultados
    const totalResultados = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM chats WHERE user_id = ? AND title LIKE ?',
      [req.usuario.id, `%${termino.trim()}%`]
    );
    res.json({
      mensaje: 'Búsqueda realizada exitosamente',
      chats: chats,
      total: totalResultados[0].total,
      termino: termino.trim(),
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    console.error('Error al buscar chats:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER ESTADÍSTICAS DE CHATS ====================
router.get('/estadisticas/usuario', verificarToken, async (req, res) => {
  try {
    // Total de chats
    const totalChats = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM chats WHERE user_id = ?',
      [req.usuario.id]
    );
    // Chats creados hoy
    const chatsHoy = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM chats WHERE user_id = ? AND DATE(created_at) = DATE(CURRENT_TIMESTAMP)',
      [req.usuario.id]
    );
    // Chats activos (actualizados en los últimos 7 días)
    const chatsActivos = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM chats WHERE user_id = ? AND updated_at >= DATE(CURRENT_TIMESTAMP, \'-7 days\')',
      [req.usuario.id]
    );
    // Chat más reciente
    const chatReciente = await ejecutarConsulta(
      'SELECT * FROM chats WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
      [req.usuario.id]
    );
    res.json({
      mensaje: 'Estadísticas obtenidas exitosamente',
      estadisticas: {
        total_chats: totalChats[0].total,
        chats_hoy: chatsHoy[0].total,
        chats_activos_7_dias: chatsActivos[0].total,
        chat_mas_reciente: chatReciente.length > 0 ? chatReciente[0] : null
      }
    });
  } catch (error) {
    console.error('Error al obtener estadísticas:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== VERIFICAR PROPIEDAD DEL CHAT ====================
router.get('/:id/verificar', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    // Validar que el ID sea válido
    if (!id || id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    // Verificar propiedad del chat
    const chat = await ejecutarConsulta(
      'SELECT id, user_id, title FROM chats WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    if (chat.length === 0) {
      return res.status(404).json({
        error: 'Chat no encontrado',
        es_propietario: false
      });
    }
    res.json({
      mensaje: 'Chat verificado exitosamente',
      es_propietario: true,
      chat: chat[0]
    });
  } catch (error) {
    console.error('Error al verificar propiedad del chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== DUPLICAR CHAT ====================
router.post('/:id/duplicar', verificarToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { nuevo_titulo } = req.body;
    // Validar que el ID sea válido
    if (!id || id.trim() === '') {
      return res.status(400).json({ error: 'ID de chat inválido' });
    }
    // Verificar que el chat existe y pertenece al usuario
    const chatOriginal = await ejecutarConsulta(
      'SELECT * FROM chats WHERE id = ? AND user_id = ?',
      [id, req.usuario.id]
    );
    if (chatOriginal.length === 0) {
      return res.status(404).json({ error: 'Chat no encontrado' });
    }
    // Generar nuevo ID y título
    const nuevoChatId = uuidv4();
    const titulo = nuevo_titulo || `${chatOriginal[0].title} (Copia)`;
    // Crear chat duplicado
    await ejecutarConsulta(
      `INSERT INTO chats (id, user_id, title, created_at, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [nuevoChatId, req.usuario.id, titulo]
    );
    // Obtener chat duplicado
    const chatDuplicado = await ejecutarConsulta(
      'SELECT * FROM chats WHERE id = ?',
      [nuevoChatId]
    );
    res.status(201).json({
      mensaje: 'Chat duplicado exitosamente',
      chat_original: chatOriginal[0],
      chat_duplicado: chatDuplicado[0]
    });
  } catch (error) {
    console.error('Error al duplicar chat:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER MENSAJES DE UN CHAT ====================
router.get('/:chat_id/messages', verificarToken, async (req, res) => {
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

// Exportar el router
module.exports = router;
