import { Router, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import crypto from 'crypto';
import { supabase } from '../config/supabase';
import { AuthenticatedRequest, requireAuth } from '../middlewares/auth';
import { analyzeTicketWithAI } from '../services/aiService';

const router = Router();

// Armazenamento em memória (compatível com ambiente Serverless da Vercel)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // Limite de 5MB por print
  },
  fileFilter: (_req, file, cb) => {
    const allowedMimes = ['image/png', 'image/jpeg', 'image/jpg'];
    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Formato inválido. Envie apenas imagens PNG ou JPG.'));
    }
  },
});

// Schemas Zod para prevenção contra payloads malformados e SQL Injection
const createTicketSchema = z.object({
  titulo: z.string().trim().min(3, 'Título deve ter ao menos 3 caracteres.').max(150),
  descricao: z.string().trim().min(5, 'Descrição deve ter ao menos 5 caracteres.').max(2000),
});

const updateStatusSchema = z.object({
  status: z.enum(['Aberto', 'Em Andamento', 'Resolvido'], {
    errorMap: () => ({ message: 'Status inválido.' }),
  }),
});

const uuidSchema = z.string().uuid('ID de chamado inválido.');

// Todas as rotas exigem JWT válido
router.use(requireAuth);

// READ: Listar chamados do usuário autenticado
router.get('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;

    // Consulta parametrizada via SDK Supabase (imune a SQL Injection)
    const { data, error } = await supabase
      .from('tickets')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }

    res.json(data);
  } catch {
    res.status(500).json({ error: 'Erro ao listar chamados.' });
  }
});

// CREATE: Criar chamado, subir print no Supabase Storage e classificar com IA
router.post(
  '/',
  upload.single('anexo'),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const parsed = createTicketSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0].message });
        return;
      }

      const { titulo, descricao } = parsed.data;
      const userId = req.user!.id;
      let anexoUrl: string | null = null;

      // 1. Upload do print no Supabase Storage (se enviado)
      if (req.file) {
        const ext = req.file.originalname.split('.').pop()?.toLowerCase() || 'png';
        const fileName = `${userId}/${crypto.randomUUID()}.${ext}`;

        const { error: uploadError } = await supabase.storage
          .from('anexos')
          .upload(fileName, req.file.buffer, {
            contentType: req.file.mimetype,
            upsert: false,
          });

        if (uploadError) {
          res.status(500).json({ error: `Falha no upload da imagem: ${uploadError.message}` });
          return;
        }

        const { data: publicUrlData } = supabase.storage
          .from('anexos')
          .getPublicUrl(fileName);

        anexoUrl = publicUrlData.publicUrl;
      }

      // 2. Classificação automática via IA
      const aiResult = await analyzeTicketWithAI(titulo, descricao);

      // 3. Persistência parametrizada no PostgreSQL
      const { data, error: insertError } = await supabase
        .from('tickets')
        .insert({
          user_id: userId,
          titulo,
          descricao,
          anexo_url: anexoUrl,
          status: 'Aberto',
          ia_prioridade: aiResult.prioridade,
          ia_categoria: aiResult.categoria,
          ia_resumo: aiResult.resumo,
        })
        .select()
        .single();

      if (insertError) {
        res.status(400).json({ error: insertError.message });
        return;
      }

      res.status(201).json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao criar chamado.';
      res.status(500).json({ error: message });
    }
  }
);

// UPDATE: Atualizar status do chamado
router.patch('/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }

    const bodyCheck = updateStatusSchema.safeParse(req.body);
    if (!bodyCheck.success) {
      res.status(400).json({ error: bodyCheck.error.issues[0].message });
      return;
    }

    const { data, error } = await supabase
      .from('tickets')
      .update({ status: bodyCheck.data.status })
      .eq('id', idCheck.data)
      .eq('user_id', req.user!.id)
      .select()
      .single();

    if (error || !data) {
      res.status(404).json({ error: 'Chamado não encontrado ou acesso negado.' });
      return;
    }

    res.json(data);
  } catch {
    res.status(500).json({ error: 'Erro ao atualizar chamado.' });
  }
});

// DELETE: Excluir chamado
router.delete('/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }

    const { error } = await supabase
      .from('tickets')
      .delete()
      .eq('id', idCheck.data)
      .eq('user_id', req.user!.id);

    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }

    res.status(204).send();
  } catch {
    res.status(500).json({ error: 'Erro ao excluir chamado.' });
  }
});

export default router;
