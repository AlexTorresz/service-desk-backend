import { GoogleGenAI, Type } from '@google/genai';

export interface TicketAIAnalysis {
  prioridade: 'Baixa' | 'Média' | 'Alta';
  categoria: string;
  resumo: string;
}

const apiKey = process.env.GEMINI_API_KEY;
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function analyzeTicketWithAI(
  titulo: string,
  descricao: string
): Promise<TicketAIAnalysis> {
  if (!ai) {
    return fallbackAnalysis(titulo, descricao);
  }

  const prompt = `Você é um analista de triagem de Service Desk de TI. Analise o chamado abaixo e classifique-o:
Título: ${titulo}
Descrição: ${descricao}

Regras:
- prioridade: "Alta" (sistema parado, perda financeira, falha de segurança, bloqueio total), "Média" (erro funcional com contorno possível, lentidão severa) ou "Baixa" (dúvida, melhoria, ajuste estético).
- categoria: escolha uma categoria curta em português (ex: "Sistema", "Rede", "Acesso", "Hardware", "Fiscal", "Outros").
- resumo: escreva um resumo técnico objetivo de no máximo 15 palavras para o atendente.`;

  const maxRetries = 3;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              prioridade: {
                type: Type.STRING,
                enum: ['Baixa', 'Média', 'Alta'],
              },
              categoria: {
                type: Type.STRING,
              },
              resumo: {
                type: Type.STRING,
              },
            },
            required: ['prioridade', 'categoria', 'resumo'],
          },
        },
      });

      const text = response.text;
      if (!text) return fallbackAnalysis(titulo, descricao);

      const parsed = JSON.parse(text) as TicketAIAnalysis;
      const validPriorities = ['Baixa', 'Média', 'Alta'];

      return {
        prioridade: validPriorities.includes(parsed.prioridade) ? parsed.prioridade : 'Média',
        categoria: parsed.categoria?.slice(0, 40) || 'Geral',
        resumo: parsed.resumo?.slice(0, 200) || titulo,
      };
    } catch (error: unknown) {
      const status = (error as { status?: number })?.status;
      const isTemporaryOverload = status === 503 || status === 429;

      if (isTemporaryOverload && attempt < maxRetries) {
        console.warn(`Modelo sobrecarregado (HTTP ${status}). Tentativa ${attempt}/${maxRetries}...`);
        await sleep(attempt * 1500);
        continue;
      }

      console.error('Falha na classificação por IA, acionando fallback:', error);
      return fallbackAnalysis(titulo, descricao);
    }
  }

  return fallbackAnalysis(titulo, descricao);
}

function fallbackAnalysis(titulo: string, descricao: string): TicketAIAnalysis {
  const combined = `${titulo} ${descricao}`.toLowerCase();
  const isUrgent = /(parado|fora do ar|urgente|erro crítico|não abre|travou|nota fiscal|queimou)/.test(combined);
  return {
    prioridade: isUrgent ? 'Alta' : 'Média',
    categoria: 'Suporte Geral',
    resumo: `Chamado registrado: ${titulo.slice(0, 90)}`,
  };
}
