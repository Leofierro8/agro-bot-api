const express = require('express');
const { ejecutarConsulta } = require('../conexion');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cloudinary = require('cloudinary').v2;
const multer = require('multer');
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const { v4: uuidv4 } = require('uuid');

// Configuración de Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || 'dc4lywl3n',
  api_key: process.env.CLOUDINARY_API_KEY || '799589171583727',
  api_secret: process.env.CLOUDINARY_API_SECRET || 'QKHPWtcAYVIc0XOQVoUSIM7o0PU'
});

// Configuración de multer con Cloudinary
const storage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: {
    folder: 'users',
    allowed_formats: ['jpg', 'jpeg', 'png', 'gif'],
    transformation: [{ width: 500, height: 500, crop: 'limit' }]
  }
});

const upload = multer({
  storage: storage,
  limits: {
    fileSize: 5 * 1024 * 1024 // 5MB límite
  }
});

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

// Middleware para verificar si es admin
const verificarAdmin = async (req, res, next) => {
  try {
    const usuario = await ejecutarConsulta(
      'SELECT r.name as role_name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
      [req.usuario.id]
    );

    if (usuario.length === 0 || usuario[0].role_name !== 'admin') {
      return res.status(403).json({ error: 'Acceso denegado. Se requieren permisos de administrador' });
    }
    next();
  } catch (error) {
    console.error('Error al verificar permisos:', error);
    res.status(500).json({ error: 'Error al verificar permisos' });
  }
};

// Función para crear sesión
const crearSesion = async (userId) => {
  const sessionId = uuidv4();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 días

  await ejecutarConsulta(
    'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    [sessionId, userId, expiresAt]
  );

  return sessionId;
};

// Función para limpiar sesiones expiradas
const limpiarSesionesExpiradas = async () => {
  try {
    await ejecutarConsulta(
      'DELETE FROM sessions WHERE expires_at < CURRENT_TIMESTAMP'
    );
  } catch (error) {
    console.error('Error al limpiar sesiones expiradas:', error);
  }
};

// Función para validar sesión
const validarSesion = async (sessionId) => {
  const sesiones = await ejecutarConsulta(
    'SELECT * FROM sessions WHERE id = ? AND expires_at > CURRENT_TIMESTAMP',
    [sessionId]
  );

  return sesiones.length > 0 ? sesiones[0] : null;
};

// Middleware para verificar sesión
const verificarSesion = async (req, res, next) => {
  const sessionId = req.header('X-Session-ID');

  if (!sessionId) {
    return res.status(401).json({ error: 'ID de sesión requerido' });
  }

  try {
    const sesion = await validarSesion(sessionId);
    if (!sesion) {
      return res.status(401).json({ error: 'Sesión inválida o expirada' });
    }

    req.sessionId = sessionId;
    req.userId = sesion.user_id;
    next();
  } catch (error) {
    console.error('Error al verificar sesión:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// Crear un router de Express
const router = express.Router();

// ==================== REGISTRO DE USUARIO ====================
router.post('/registrar', upload.single('avatar'), async (req, res) => {
  try {
    const { email, name, password } = req.body;

    // Validaciones
    if (!email || !name || !password) {
      return res.status(400).json({
        error: 'Los campos email, name y password son obligatorios'
      });
    }

    // Validar formato de email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Formato de email inválido' });
    }

    // Validar longitud de contraseña
    if (password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    }

    // Verificar si el usuario ya existe
    const usuarioExistente = await ejecutarConsulta(
      'SELECT * FROM users WHERE email = ?',
      [email]
    );

    if (usuarioExistente.length > 0) {
      return res.status(400).json({ error: 'El email ya está registrado' });
    }

    // Encriptar password
    const saltRounds = 10;
    const password_hash = await bcrypt.hash(password, saltRounds);

    // Manejar avatar
    let avatar_url = null;
    if (req.file) {
      avatar_url = req.file.path;
    }

    // Insertar usuario (role_id = 1 por defecto para 'user')
    const resultado = await ejecutarConsulta(
      `INSERT INTO users (email, name, password_hash, avatar_url, role_id)
       VALUES (?, ?, ?, ?, 1)`,
      [email, name, password_hash, avatar_url]
    );

    res.status(201).json({
      mensaje: 'Usuario registrado exitosamente',
      id: resultado.insertId
    });
  } catch (error) {
    console.error('Error al registrar usuario:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== INICIO DE SESIÓN ====================
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        error: 'Email y password son requeridos'
      });
    }

    // Buscar usuario por email
    const usuarios = await ejecutarConsulta(
      `SELECT u.*, r.name as role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE u.email = ?`,
      [email]
    );

    if (usuarios.length === 0) {
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    const usuario = usuarios[0];
    const passwordValido = await bcrypt.compare(password, usuario.password_hash);

    if (!passwordValido) {
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    // Limpiar sesiones expiradas del usuario
    await ejecutarConsulta(
      'DELETE FROM sessions WHERE user_id = ? AND expires_at < CURRENT_TIMESTAMP',
      [usuario.id]
    );

    // Crear nueva sesión
    const sessionId = await crearSesion(usuario.id);

    // Generar token JWT
    const token = jwt.sign(
      {
        id: usuario.id,
        email: usuario.email,
        name: usuario.name,
        role: usuario.role_name,
        sessionId: sessionId
      },
      process.env.JWT_SECRET || 'tu_secreto_jwt_super_seguro_2024',
      { expiresIn: '7d' }
    );

    // Actualizar fecha de actualización
    await ejecutarConsulta(
      'UPDATE users SET updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [usuario.id]
    );

    res.json({
      mensaje: 'Inicio de sesión exitoso',
      token,
      sessionId,
      usuario: {
        id: usuario.id,
        email: usuario.email,
        name: usuario.name,
        avatar_url: usuario.avatar_url,
        role: usuario.role_name,
        created_at: usuario.created_at
      }
    });
  } catch (error) {
    console.error('Error al iniciar sesión:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== CERRAR SESIÓN ====================
router.post('/logout', verificarToken, async (req, res) => {
  try {
    const sessionId = req.usuario.sessionId || req.header('X-Session-ID');

    if (sessionId) {
      await ejecutarConsulta(
        'DELETE FROM sessions WHERE id = ?',
        [sessionId]
      );
    }

    res.json({ mensaje: 'Sesión cerrada exitosamente' });
  } catch (error) {
    console.error('Error al cerrar sesión:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== CERRAR TODAS LAS SESIONES ====================
router.post('/logout-all', verificarToken, async (req, res) => {
  try {
    await ejecutarConsulta(
      'DELETE FROM sessions WHERE user_id = ?',
      [req.usuario.id]
    );

    res.json({ mensaje: 'Todas las sesiones cerradas exitosamente' });
  } catch (error) {
    console.error('Error al cerrar todas las sesiones:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== VER PERFIL ====================
router.get('/perfil', verificarToken, async (req, res) => {
  try {
    const usuario = await ejecutarConsulta(
      `SELECT u.id, u.email, u.name, u.avatar_url, u.created_at, u.updated_at, r.name as role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE u.id = ?`,
      [req.usuario.id]
    );

    if (usuario.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    res.json({
      mensaje: 'Perfil obtenido exitosamente',
      usuario: usuario[0]
    });
  } catch (error) {
    console.error('Error al obtener perfil:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== MODIFICAR PERFIL ====================
router.put('/perfil', verificarToken, upload.single('avatar'), async (req, res) => {
  try {
    const { name, password_actual, password_nuevo } = req.body;

    // Verificar que el usuario existe
    const usuarioActual = await ejecutarConsulta(
      'SELECT * FROM users WHERE id = ?',
      [req.usuario.id]
    );

    if (usuarioActual.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    // Si se quiere cambiar la contraseña, verificar la actual
    let password_hash = usuarioActual[0].password_hash;

    if (password_nuevo) {
      if (!password_actual) {
        return res.status(400).json({ error: 'Contraseña actual requerida para cambiar contraseña' });
      }

      const passwordValido = await bcrypt.compare(password_actual, usuarioActual[0].password_hash);

      if (!passwordValido) {
        return res.status(401).json({ error: 'Contraseña actual incorrecta' });
      }

      // Validar longitud de nueva contraseña
      if (password_nuevo.length < 6) {
        return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres' });
      }

      const saltRounds = 10;
      password_hash = await bcrypt.hash(password_nuevo, saltRounds);
    }

    // Manejar avatar
    let avatar_url = usuarioActual[0].avatar_url;

    if (req.file) {
      // Si había un avatar anterior, eliminar de Cloudinary
      if (avatar_url) {
        try {
          const publicId = avatar_url.split('/').pop().split('.')[0];
          await cloudinary.uploader.destroy(`users/${publicId}`);
        } catch (error) {
          console.error('Error al eliminar avatar anterior:', error);
        }
      }

      avatar_url = req.file.path;
    }

    // Actualizar usuario
    await ejecutarConsulta(
      `UPDATE users SET
       name = COALESCE(?, name),
       avatar_url = ?,
       password_hash = ?,
       updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [name, avatar_url, password_hash, req.usuario.id]
    );

    // Obtener datos actualizados
    const usuarioActualizado = await ejecutarConsulta(
      `SELECT u.id, u.email, u.name, u.avatar_url, u.created_at, u.updated_at, r.name as role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE u.id = ?`,
      [req.usuario.id]
    );

    res.json({
      mensaje: 'Perfil actualizado exitosamente',
      usuario: usuarioActualizado[0]
    });
  } catch (error) {
    console.error('Error al actualizar perfil:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== LISTAR USUARIOS (Solo Admin) ====================
router.get('/listar', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const { page = 1, limit = 10, role } = req.query;
    const offset = (page - 1) * limit;

    let query = `
      SELECT u.id, u.email, u.name, u.avatar_url, u.created_at, u.updated_at, r.name as role_name
      FROM users u
      JOIN roles r ON u.role_id = r.id
      WHERE 1=1
    `;

    const params = [];

    if (role) {
      query += ' AND r.name = ?';
      params.push(role);
    }

    query += ' ORDER BY u.created_at DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));

    const usuarios = await ejecutarConsulta(query, params);

    // Contar total de usuarios
    let countQuery = 'SELECT COUNT(*) as total FROM users u JOIN roles r ON u.role_id = r.id WHERE 1=1';
    const countParams = [];

    if (role) {
      countQuery += ' AND r.name = ?';
      countParams.push(role);
    }

    const totalResult = await ejecutarConsulta(countQuery, countParams);
    const total = totalResult[0].total;

    res.json({
      mensaje: 'Usuarios obtenidos exitosamente',
      usuarios,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Error al listar usuarios:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ELIMINAR USUARIO (Solo Admin) ====================
router.delete('/eliminar/:id', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Verificar que el usuario existe
    const usuario = await ejecutarConsulta(
      'SELECT * FROM users WHERE id = ?',
      [id]
    );

    if (usuario.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    // No permitir eliminar al propio admin
    if (parseInt(id) === req.usuario.id) {
      return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta' });
    }

    // Eliminar avatar de Cloudinary si existe
    if (usuario[0].avatar_url) {
      try {
        const publicId = usuario[0].avatar_url.split('/').pop().split('.')[0];
        await cloudinary.uploader.destroy(`users/${publicId}`);
      } catch (error) {
        console.error('Error al eliminar avatar de Cloudinary:', error);
      }
    }

    // Eliminar sesiones del usuario
    await ejecutarConsulta(
      'DELETE FROM sessions WHERE user_id = ?',
      [id]
    );

    // Eliminar usuario
    await ejecutarConsulta(
      'DELETE FROM users WHERE id = ?',
      [id]
    );

    res.json({
      mensaje: 'Usuario eliminado exitosamente'
    });
  } catch (error) {
    console.error('Error al eliminar usuario:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== CAMBIAR ROL (Solo Admin) ====================
router.put('/cambiar-rol/:id', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { role_id } = req.body;

    if (!role_id) {
      return res.status(400).json({ error: 'El ID del rol es requerido' });
    }

    // Verificar que el usuario existe
    const usuario = await ejecutarConsulta(
      'SELECT * FROM users WHERE id = ?',
      [id]
    );

    if (usuario.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    // Verificar que el rol existe
    const rol = await ejecutarConsulta(
      'SELECT * FROM roles WHERE id = ?',
      [role_id]
    );

    if (rol.length === 0) {
      return res.status(404).json({ error: 'Rol no encontrado' });
    }

    // Actualizar rol
    await ejecutarConsulta(
      'UPDATE users SET role_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [role_id, id]
    );

    res.json({
      mensaje: 'Rol actualizado exitosamente'
    });
  } catch (error) {
    console.error('Error al cambiar rol:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== VERIFICAR TOKEN ====================
router.get('/verificar-token', verificarToken, (req, res) => {
  res.json({
    mensaje: 'Token válido',
    usuario: req.usuario
  });
});

// ==================== VERIFICAR SESIÓN ====================
router.get('/verificar-sesion', verificarSesion, async (req, res) => {
  try {
    const usuario = await ejecutarConsulta(
      `SELECT u.id, u.email, u.name, u.avatar_url, r.name as role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE u.id = ?`,
      [req.userId]
    );

    if (usuario.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    res.json({
      mensaje: 'Sesión válida',
      usuario: usuario[0]
    });
  } catch (error) {
    console.error('Error al verificar sesión:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER SESIONES ACTIVAS ====================
router.get('/sesiones', verificarToken, async (req, res) => {
  try {
    // Limpiar sesiones expiradas antes de mostrar
    await limpiarSesionesExpiradas();

    const sesiones = await ejecutarConsulta(
      'SELECT id, created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC',
      [req.usuario.id]
    );

    res.json({
      mensaje: 'Sesiones obtenidas exitosamente',
      sesiones: sesiones
    });
  } catch (error) {
    console.error('Error al obtener sesiones:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== EXTENDER SESIÓN ====================
router.post('/extender-sesion', verificarSesion, async (req, res) => {
  try {
    const nuevaFechaExpiracion = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 días más

    await ejecutarConsulta(
      'UPDATE sessions SET expires_at = ? WHERE id = ?',
      [nuevaFechaExpiracion, req.sessionId]
    );

    res.json({
      mensaje: 'Sesión extendida exitosamente',
      nueva_expiracion: nuevaFechaExpiracion
    });
  } catch (error) {
    console.error('Error al extender sesión:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== LIMPIAR SESIONES EXPIRADAS (ENDPOINT ADMIN) ====================
router.post('/limpiar-sesiones', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const resultado = await ejecutarConsulta(
      'DELETE FROM sessions WHERE expires_at < CURRENT_TIMESTAMP'
    );

    res.json({
      mensaje: 'Sesiones expiradas limpiadas exitosamente',
      sesiones_eliminadas: resultado.affectedRows
    });
  } catch (error) {
    console.error('Error al limpiar sesiones expiradas:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// usuarios.js
router.post('/login-google', async (req, res) => {
  try {
    const { email, name, avatar_url } = req.body;
    
    if (!email) {
      return res.status(400).json({ error: 'Email es requerido' });
    }

    // Buscar usuario existente
    let usuarios = await ejecutarConsulta(
      'SELECT u.*, r.name as role_name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.email = ?',
      [email]
    );

    let usuario;
    
    if (usuarios.length === 0) {
      // Crear usuario nuevo - FIX PRINCIPAL: usar hash real en lugar de string vacío
      const password_hash = await bcrypt.hash(uuidv4(), 10); // Hash de UUID como placeholder
      
      const resultado = await ejecutarConsulta(
        'INSERT INTO users (email, name, password_hash, avatar_url, role_id) VALUES (?, ?, ?, ?, 1)',
        [email, name || 'Usuario Google', password_hash, avatar_url]
      );

      // FIX: Verificar que la inserción fue exitosa
      if (!resultado.insertId) {
        return res.status(500).json({ error: 'Error al crear usuario' });
      }

      // Obtener el usuario recién creado
      usuarios = await ejecutarConsulta(
        'SELECT u.*, r.name as role_name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
        [resultado.insertId]
      );
    }

    // FIX CRÍTICO: Verificar que tenemos usuario antes de continuar
    if (!usuarios || usuarios.length === 0) {
      console.error('Error: No se pudo obtener el usuario');
      return res.status(500).json({ error: 'Error al procesar usuario' });
    }

    usuario = usuarios[0];

    // Resto del código igual...
    await ejecutarConsulta(
      'DELETE FROM sessions WHERE user_id = ? AND expires_at < CURRENT_TIMESTAMP',
      [usuario.id]
    );

    const sessionId = await crearSesion(usuario.id);
    const token = jwt.sign(
      {
        id: usuario.id,
        email: usuario.email,
        name: usuario.name,
        role: usuario.role_name,
        sessionId: sessionId
      },
      process.env.JWT_SECRET || 'tu_secreto_jwt_super_seguro_2024',
      { expiresIn: '7d' }
    );

    await ejecutarConsulta(
      'UPDATE users SET updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [usuario.id]
    );

    res.json({
      mensaje: 'Inicio de sesión con Google exitoso',
      token,
      sessionId,
      usuario: {
        id: usuario.id,
        email: usuario.email,
        name: usuario.name,
        avatar_url: usuario.avatar_url,
        role: usuario.role_name,
        created_at: usuario.created_at
      }
    });

  } catch (error) {
    console.error('Error al iniciar sesión con Google:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});


// Tarea programada para limpiar sesiones expiradas cada hora
setInterval(limpiarSesionesExpiradas, 60 * 60 * 1000);

// Exportar el router
module.exports = router;
