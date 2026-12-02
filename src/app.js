const express = require('express');
const cors = require('cors');
const routes = require('./routes');

// Inicializa o app Express
const app = express();

/**
 * Middlewares
 */

// CORS - Permite requisições do frontend
app.use(cors({
  origin: [
    'http://localhost:3000',
    'https://dashboard-rec-n-play.vercel.app',
    'https://dashboard-global-citizen.vercel.app',
    'https://dashboard-cop.vercel.app',
    'https://dashboard-sest.vercel.app',
    "https://dashboard-sest-cop30.vercel.app",
    'https://dashboard-south-summit.vercel.app',
    'https://dashboard-rio2c.vercel.app',
    'https://dashboard-mulheres.vercel.app',
    'https://dashboard-wiki-delas.vercel.app',
    'https://dashboard-jornada-empreendedora.vercel.app',
    'https://dashboard-sense-terrua.vercel.app',
    'https://dashboard-missoes-sigma.vercel.app',
    'https://dashboard-ccxp-sebrae.vercel.app'
  ],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Event']
}));

// Parser de JSON
app.use(express.json());

// Parser de URL encoded
app.use(express.urlencoded({ extended: true }));

// Logger simples de requisições
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
  next();
});

/**
 * Rotas
 */
app.use('/api', routes);

// Rota 404 - Não encontrada
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Rota não encontrada',
    path: req.url
  });
});

// Middleware de tratamento de erros
app.use((err, req, res, next) => {
  console.error('Erro na aplicação:', err);
  res.status(500).json({
    success: false,
    message: 'Erro interno do servidor',
    error: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

module.exports = app;