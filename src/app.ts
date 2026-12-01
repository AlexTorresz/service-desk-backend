import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import ticketRoutes from './routes/tickets';

dotenv.config();

const app = express();

app.set('trust proxy', 1);
// 1. Cabeçalhos de Segurança HTTP (Prevenção XSS, Clickjacking, Sniffing)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// 2. Política Estrita de CORS
const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''));

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Bloqueado pela política de CORS.'));
      }
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// 3. Rate Limiting contra abuso de requisições e cota de IA
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas requisições deste IP. Tente novamente em alguns minutos.' },
});

app.use('/api', apiLimiter);
app.use(express.json({ limit: '1mb' }));

// Rota raiz / Health Check
app.get('/', (_req: Request, res: Response) => {
  res.json({
    service: 'Service Desk API',
    status: 'online',
    security: ['Helmet', 'CORS', 'JWT Auth', 'Zod Validation', 'Parameterized Queries'],
  });
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// Rotas principais do CRUD de Chamados
app.use('/api/tickets', ticketRoutes);

// Tratamento global de erros
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  res.status(400).json({ error: err.message || 'Erro inesperado na requisição.' });
});

export default app;
