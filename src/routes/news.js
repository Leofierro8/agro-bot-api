const express = require('express');
const { ejecutarConsulta } = require('../conexion');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const cloudinary = require('cloudinary').v2;

// Configurar Cloudinary
cloudinary.config({
  cloud_name: 'dc4lywl3n',
  api_key: '799589171583727',
  api_secret: 'QKHPWtcAYVIc0XOQVoUSIM7o0PU'
});

// Configurar multer para subida de archivos
const storage = multer.memoryStorage();
const upload = multer({
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Solo se permiten archivos de imagen'), false);
  }
});

// Middleware para verificar token JWT
const verificarToken = (req, res, next) => {
  const token = req.header('Authorization')?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Token de acceso requerido' });

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'tu_secreto_jwt_super_seguro_2024');
    req.usuario = decoded;
    next();
  } catch (error) {
    console.error('Error al verificar token:', error);
    res.status(401).json({ error: 'Token inválido' });
  }
};

// Middleware para verificar rol de admin
// Middleware para verificar rol de admin - CORREGIDO
const verificarAdmin = async (req, res, next) => {
  try {
    const usuario = await ejecutarConsulta(
      'SELECT u.*, r.name as role_name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
      [req.usuario.id]
    );

    // CORRECCIÓN: Acceder directamente al array, no a usuario.rows
    if (!usuario || usuario.length === 0 || usuario[0].role_name !== 'admin') {
      return res.status(403).json({ error: 'Acceso denegado. Se requieren permisos de administrador' });
    }

    next();
  } catch (error) {
    console.error('Error al verificar permisos de admin:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// Función para subir imagen a Cloudinary
const subirImagenCloudinary = async (buffer, originalname) => {
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream(
      {
        resource_type: 'image',
        folder: 'news_images',
        public_id: `news_${Date.now()}_${originalname.split('.')[0]}`,
        transformation: [{ width: 800, height: 600, crop: 'fill', quality: 'auto' }]
      },
      (error, result) => {
        if (error) reject(error);
        else resolve(result.secure_url);
      }
    ).end(buffer);
  });
};

// Crear router
const router = express.Router();

// ==================== CREAR NUEVA NOTICIA ====================
router.post('/', verificarToken, verificarAdmin, upload.single('image'), async (req, res) => {
  try {
    console.log('Datos recibidos:', req.body);
    console.log('Archivo recibido:', req.file ? 'Sí' : 'No');

    const { title, summary, content, category, location, author, read_time, trending = false } = req.body;

    // Validaciones
    if (!title?.trim()) return res.status(400).json({ error: 'El título es obligatorio' });
    if (!summary?.trim()) return res.status(400).json({ error: 'El resumen es obligatorio' });
    if (!content?.trim()) return res.status(400).json({ error: 'El contenido es obligatorio' });
    if (!category?.trim()) return res.status(400).json({ error: 'La categoría es obligatoria' });
    if (!author?.trim()) return res.status(400).json({ error: 'El autor es obligatorio' });
    if (!read_time?.trim()) return res.status(400).json({ error: 'El tiempo de lectura es obligatorio' });

    let imageUrl = null;
    if (req.file) {
      try {
        console.log('Subiendo imagen a Cloudinary...');
        imageUrl = await subirImagenCloudinary(req.file.buffer, req.file.originalname);
        console.log('Imagen subida exitosamente:', imageUrl);
      } catch (uploadError) {
        console.error('Error al subir imagen:', uploadError);
        return res.status(400).json({ error: 'Error al subir la imagen: ' + uploadError.message });
      }
    }

    const trendingValue = trending === 'true' || trending === true ? 1 : 0;
    const currentDate = new Date().toISOString().split('T')[0];

    console.log('Insertando noticia en base de datos...');
    const resultado = await ejecutarConsulta(
      `INSERT INTO news (title, summary, content, category, location, date, author, read_time, views, likes, image, trending, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, datetime('now'), datetime('now'))`,
      [
        title.trim(),
        summary.trim(),
        content.trim(),
        category.trim(),
        location && location.trim() !== '' ? location.trim() : null,
        currentDate,
        author.trim(),
        read_time.trim(),
        imageUrl || null,
        trendingValue
      ]
    );

    console.log('Resultado de INSERT:', resultado);
    console.log('ID de noticia insertada:', resultado.lastInsertRowid);

    const idNoticia = resultado.lastInsertRowid;
    
    // Validar que se obtuvo un ID válido
    if (!idNoticia) {
      throw new Error('No se pudo obtener el ID de la noticia insertada');
    }

    console.log('Obteniendo noticia con ID:', idNoticia);
    const nuevaNoticia = await ejecutarConsulta('SELECT * FROM news WHERE id = ?', [idNoticia]);
    
    console.log('Noticia obtenida:', nuevaNoticia);
    
    // Validar que se encontró la noticia
    if (!nuevaNoticia || nuevaNoticia.length === 0) {
      throw new Error('No se pudo recuperar la noticia insertada');
    }

    res.status(201).json({
      mensaje: 'Noticia creada exitosamente',
      noticia: nuevaNoticia[0]
    });
  } catch (error) {
    console.error('Error detallado al crear noticia:', error);
    res.status(500).json({ error: 'Error interno del servidor', detalle: error.message });
  }
});


// ==================== OBTENER TODAS LAS NOTICIAS ====================
router.get('/', async (req, res) => {
  try {
    const { 
      limit = 20, 
      offset = 0, 
      category, 
      trending, 
      ordenar = 'date', 
      direccion = 'DESC',
      search 
    } = req.query;

    // Validar parámetros de ordenamiento
    const camposPermitidos = ['date', 'created_at', 'updated_at', 'title', 'views', 'likes'];
    const direccionesPermitidas = ['ASC', 'DESC'];
    const ordenarPor = camposPermitidos.includes(ordenar) ? ordenar : 'date';
    const direccionOrden = direccionesPermitidas.includes(direccion.toUpperCase()) ? direccion.toUpperCase() : 'DESC';

    // Construir la consulta base
    let query = 'SELECT * FROM news WHERE 1=1';
    let params = [];

    // Filtros opcionales
    if (category) {
      query += ' AND category = ?';
      params.push(category);
    }

    if (trending !== undefined) {
      query += ' AND trending = ?';
      params.push(trending === 'true' ? 1 : 0);
    }

    if (search) {
      query += ' AND (title LIKE ? OR summary LIKE ? OR content LIKE ?)';
      const searchTerm = `%${search}%`;
      params.push(searchTerm, searchTerm, searchTerm);
    }

    // Agregar ordenamiento y paginación
    query += ` ORDER BY ${ordenarPor} ${direccionOrden} LIMIT ? OFFSET ?`;
    params.push(parseInt(limit), parseInt(offset));

    // Ejecutar consulta principal
    const noticias = await ejecutarConsulta(query, params);

    // Construir consulta para contar total
    let countQuery = 'SELECT COUNT(*) as total FROM news WHERE 1=1';
    let countParams = [];

    if (category) {
      countQuery += ' AND category = ?';
      countParams.push(category);
    }

    if (trending !== undefined) {
      countQuery += ' AND trending = ?';
      countParams.push(trending === 'true' ? 1 : 0);
    }

    if (search) {
      countQuery += ' AND (title LIKE ? OR summary LIKE ? OR content LIKE ?)';
      const searchTerm = `%${search}%`;
      countParams.push(searchTerm, searchTerm, searchTerm);
    }

    const totalNoticias = await ejecutarConsulta(countQuery, countParams);

    res.json({
      mensaje: 'Noticias obtenidas exitosamente',
      noticias: noticias,
      total: totalNoticias[0].total,
      limit: parseInt(limit),
      offset: parseInt(offset),
      filtros: {
        category,
        trending,
        search,
        ordenar: ordenarPor,
        direccion: direccionOrden
      }
    });

  } catch (error) {
    console.error('Error al obtener noticias:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER UNA NOTICIA ESPECÍFICA ====================
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Validar que el ID sea válido
    if (!id || isNaN(parseInt(id))) {
      return res.status(400).json({ error: 'ID de noticia inválido' });
    }

    // Obtener noticia específica
    const noticia = await ejecutarConsulta(
      'SELECT * FROM news WHERE id = ?',
      [parseInt(id)]
    );

    if (noticia.length === 0) {
      return res.status(404).json({ error: 'Noticia no encontrada' });
    }

    // Incrementar contador de visualizaciones
    await ejecutarConsulta(
      `UPDATE news SET views = views + 1, updated_at = datetime('now') WHERE id = ?`,
      [parseInt(id)]
    );

    // Obtener la noticia actualizada con las vistas incrementadas
    const noticiaActualizada = await ejecutarConsulta(
      'SELECT * FROM news WHERE id = ?',
      [parseInt(id)]
    );

    res.json({
      mensaje: 'Noticia obtenida exitosamente',
      noticia: noticiaActualizada[0]
    });

  } catch (error) {
    console.error('Error al obtener noticia:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ACTUALIZAR NOTICIA ====================
router.put('/:id', verificarToken, verificarAdmin, upload.single('image'), async (req, res) => {
  try {
    const { id } = req.params;
    const { title, summary, content, category, location, author, read_time, trending } = req.body;

    // Validar que el ID sea válido
    if (!id || isNaN(parseInt(id))) {
      return res.status(400).json({ error: 'ID de noticia inválido' });
    }

    // Verificar que la noticia existe
    const noticiaExistente = await ejecutarConsulta(
      'SELECT * FROM news WHERE id = ?',
      [parseInt(id)]
    );

    if (noticiaExistente.length === 0) {
      return res.status(404).json({ error: 'Noticia no encontrada' });
    }

    // Preparar datos para actualizar
    let campos = [];
    let valores = [];

    if (title !== undefined && title.trim() !== '') {
      campos.push('title = ?');
      valores.push(title.trim());
    }

    if (summary !== undefined && summary.trim() !== '') {
      campos.push('summary = ?');
      valores.push(summary.trim());
    }

    if (content !== undefined && content.trim() !== '') {
      campos.push('content = ?');
      valores.push(content.trim());
    }

    if (category !== undefined && category.trim() !== '') {
      campos.push('category = ?');
      valores.push(category.trim());
    }

    if (location !== undefined) {
      campos.push('location = ?');
      valores.push(location?.trim() || null);
    }

    if (author !== undefined && author.trim() !== '') {
      campos.push('author = ?');
      valores.push(author.trim());
    }

    if (read_time !== undefined && read_time.trim() !== '') {
      campos.push('read_time = ?');
      valores.push(read_time.trim());
    }

    if (trending !== undefined) {
      campos.push('trending = ?');
      valores.push(trending === 'true' || trending === true ? 1 : 0);
    }

    // Manejar subida de nueva imagen
    if (req.file) {
      try {
        const nuevaImagenUrl = await subirImagenCloudinary(req.file.buffer, req.file.originalname);
        campos.push('image = ?');
        valores.push(nuevaImagenUrl);
      } catch (uploadError) {
        console.error('Error al subir nueva imagen:', uploadError);
        return res.status(400).json({ error: 'Error al subir la nueva imagen' });
      }
    }

    if (campos.length === 0) {
      return res.status(400).json({ error: 'No se proporcionaron datos para actualizar' });
    }

    // Agregar updated_at
    campos.push(`updated_at = datetime('now')`);
    valores.push(parseInt(id));

    // Construir y ejecutar la consulta de actualización
    const query = `UPDATE news SET ${campos.join(', ')} WHERE id = ?`;
    await ejecutarConsulta(query, valores);

    // Obtener noticia actualizada
    const noticiaActualizada = await ejecutarConsulta(
      'SELECT * FROM news WHERE id = ?',
      [parseInt(id)]
    );

    res.json({
      mensaje: 'Noticia actualizada exitosamente',
      noticia: noticiaActualizada[0]
    });

  } catch (error) {
    console.error('Error al actualizar noticia:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== ELIMINAR NOTICIA ====================
router.delete('/:id', verificarToken, verificarAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Validar que el ID sea válido
    if (!id || isNaN(parseInt(id))) {
      return res.status(400).json({ error: 'ID de noticia inválido' });
    }

    // Verificar que la noticia existe
    const noticiaExistente = await ejecutarConsulta(
      'SELECT * FROM news WHERE id = ?',
      [parseInt(id)]
    );

    if (noticiaExistente.length === 0) {
      return res.status(404).json({ error: 'Noticia no encontrada' });
    }

    // Eliminar noticia
    const resultado = await ejecutarConsulta(
      'DELETE FROM news WHERE id = ?',
      [parseInt(id)]
    );

    if (resultado.affectedRows === 0 && resultado.changes === 0) {
      return res.status(404).json({ error: 'Noticia no encontrada' });
    }

    res.json({
      mensaje: 'Noticia eliminada exitosamente',
      noticia_eliminada: noticiaExistente[0]
    });

  } catch (error) {
    console.error('Error al eliminar noticia:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== INCREMENTAR LIKES DE NOTICIA ====================
router.patch('/:id/like', async (req, res) => {
  try {
    const { id } = req.params;

    // Validar que el ID sea válido
    if (!id || isNaN(parseInt(id))) {
      return res.status(400).json({ error: 'ID de noticia inválido' });
    }

    // Verificar que la noticia existe
    const noticiaExistente = await ejecutarConsulta(
      'SELECT * FROM news WHERE id = ?',
      [parseInt(id)]
    );

    if (noticiaExistente.length === 0) {
      return res.status(404).json({ error: 'Noticia no encontrada' });
    }

    // Incrementar likes
    await ejecutarConsulta(
      `UPDATE news SET likes = likes + 1, updated_at = datetime('now') WHERE id = ?`,
      [parseInt(id)]
    );

    // Obtener noticia actualizada
    const noticiaActualizada = await ejecutarConsulta(
      'SELECT * FROM news WHERE id = ?',
      [parseInt(id)]
    );

    res.json({
      mensaje: 'Like agregado exitosamente',
      noticia: noticiaActualizada[0]
    });

  } catch (error) {
    console.error('Error al agregar like:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER CATEGORÍAS DISPONIBLES ====================
router.get('/meta/categorias', async (req, res) => {
  try {
    const categorias = await ejecutarConsulta(
      'SELECT DISTINCT category, COUNT(*) as cantidad FROM news GROUP BY category ORDER BY cantidad DESC'
    );

    res.json({
      mensaje: 'Categorías obtenidas exitosamente',
      categorias: categorias
    });

  } catch (error) {
    console.error('Error al obtener categorías:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== OBTENER ESTADÍSTICAS DE NOTICIAS ====================
router.get('/meta/estadisticas', verificarToken, verificarAdmin, async (req, res) => {
  try {
    // Total de noticias
    const totalNoticias = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM news'
    );

    // Noticias por categoría
    const noticiasPorCategoria = await ejecutarConsulta(
      'SELECT category, COUNT(*) as cantidad FROM news GROUP BY category ORDER BY cantidad DESC'
    );

    // Noticias trending
    const noticiasTrending = await ejecutarConsulta(
      'SELECT COUNT(*) as total FROM news WHERE trending = 1'
    );

    // Noticia más vista
    const noticiaMasVista = await ejecutarConsulta(
      'SELECT * FROM news ORDER BY views DESC LIMIT 1'
    );

    // Noticia más gustada
    const noticiaMasGustada = await ejecutarConsulta(
      'SELECT * FROM news ORDER BY likes DESC LIMIT 1'
    );

    // Noticias creadas hoy
    const noticiasHoy = await ejecutarConsulta(
      `SELECT COUNT(*) as total FROM news WHERE DATE(created_at) = DATE('now')`
    );

    res.json({
      mensaje: 'Estadísticas obtenidas exitosamente',
      estadisticas: {
        total_noticias: totalNoticias[0].total,
        noticias_trending: noticiasTrending[0].total,
        noticias_hoy: noticiasHoy[0].total,
        noticias_por_categoria: noticiasPorCategoria,
        noticia_mas_vista: noticiaMasVista.length > 0 ? noticiaMasVista[0] : null,
        noticia_mas_gustada: noticiaMasGustada.length > 0 ? noticiaMasGustada[0] : null
      }
    });

  } catch (error) {
    console.error('Error al obtener estadísticas:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ==================== BUSCAR NOTICIAS ====================
router.get('/buscar/:termino', async (req, res) => {
  try {
    const { termino } = req.params;
    const { limit = 20, offset = 0, category } = req.query;

    // Validar término de búsqueda
    if (!termino || termino.trim() === '') {
      return res.status(400).json({ error: 'Término de búsqueda requerido' });
    }

    // Construir consulta de búsqueda
    let query = `
      SELECT * FROM news
      WHERE (title LIKE ? OR summary LIKE ? OR content LIKE ?)
    `;
    let params = [`%${termino.trim()}%`, `%${termino.trim()}%`, `%${termino.trim()}%`];

    // Agregar filtro de categoría si se especifica
    if (category) {
      query += ' AND category = ?';
      params.push(category);
    }

    query += ' ORDER BY date DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit), parseInt(offset));

    // Ejecutar búsqueda
    const noticias = await ejecutarConsulta(query, params);

    // Obtener total de resultados
    let countQuery = `
      SELECT COUNT(*) as total FROM news
      WHERE (title LIKE ? OR summary LIKE ? OR content LIKE ?)
    `;
    let countParams = [`%${termino.trim()}%`, `%${termino.trim()}%`, `%${termino.trim()}%`];

    if (category) {
      countQuery += ' AND category = ?';
      countParams.push(category);
    }

    const totalResultados = await ejecutarConsulta(countQuery, countParams);

    res.json({
      mensaje: 'Búsqueda realizada exitosamente',
      noticias: noticias,
      total: totalResultados[0].total,
      termino: termino.trim(),
      limit: parseInt(limit),
      offset: parseInt(offset),
      filtros: {
        category
      }
    });

  } catch (error) {
    console.error('Error al buscar noticias:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Exportar el router
module.exports = router;