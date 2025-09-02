const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const app = express();

// Configuración de CORS
const corsOptions = {
  origin: [
    'http://localhost:5173',      // Frontend en desarrollo
    'https://asistentevirtual-one.vercel.app'     // Cambia esto a tu dominio real en producción
  ],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Session-ID'],
  credentials: true  // AGREGAR ESTO - importante para cookies y auth
};
app.use(cors(corsOptions));

// AGREGAR ESTOS HEADERS ESPECÍFICOS PARA FIREBASE AUTH
app.use((req, res, next) => {
  // Headers para Firebase Auth popup
  res.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.header('Cross-Origin-Embedder-Policy', 'unsafe-none');
  
  // Headers adicionales para auth
  if (req.path.includes('/login-google')) {
    res.header('Access-Control-Allow-Credentials', 'true');
  }
  
  next();
});

// Middlewares
app.use(bodyParser.json());

// Rutas
app.use('/api/usuarios', require('./routes/usuarios'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/chats', require('./routes/chats'));
app.use('/api/news', require('./routes/news'));

// Middleware para preflight
app.options('*', cors(corsOptions));

// Puerto
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});