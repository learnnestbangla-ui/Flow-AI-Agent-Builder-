import { config } from './config.js';
import { safeFetch } from './security.js';

/** Provider adapters. Real API call when key present; otherwise explicitly labelled demo output. */
export interface AiRequest { prompt: string; system?: string; model?: string; temperature?: number; maxTokens?: number; outputFormat?: string; }
export interface AiResult { text: string; provider: string; model: string; mode: 'live' | 'demo'; usage?: { inputTokens?: number; outputTokens?: number }; }

export function providerForModel(model = ''): 'openai' | 'gemini' | 'anthropic' | 'demo' {
  const m = model.toLowerCase();
  if (m.includes('gemini')) return 'gemini';
  if (m.includes('claude')) return 'anthropic';
  if (m.includes('gpt') || m.includes('openai')) return 'openai';
  return 'demo';
}
function demoReply(req: AiRequest, agentName = 'FlowPro Agent', model = 'demo'): string {
  return `[${agentName} · ${model}] Demo Mode: no live AI response was generated. Configure the provider API key on the backend and try again.`;
}

async function postJson(url: string, body: unknown, headers: Record<string, string>, timeoutMs = 30_000) {
  const response = await safeFetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), timeoutMs, maxResponseBytes: 1_048_576 });
  const text = await response.text();
  let data: any; try { data = JSON.parse(text); } catch { data = {}; }
  if (!response.ok) throw new Error(`Provider HTTP ${response.status}: ${data?.error?.message ?? response.statusText}`);
  return data;
}

export async function runAi(req: AiRequest, agentName = 'FlowPro Agent'): Promise<AiResult> {
  const provider = providerForModel(req.model);
  const temp = req.temperature ?? 0.4, maxTokens = req.maxTokens ?? 2048;
  try {
    if (provider === 'openai' && process.env.OPENAI_API_KEY) {
      const model = req.model && /gpt/i.test(req.model) ? req.model : 'gpt-4o-mini';
      const d = await postJson('https://api.openai.com/v1/chat/completions', { model, temperature: temp, max_tokens: maxTokens, messages: [...(req.system ? [{ role: 'system', content: req.system }] : []), { role: 'user', content: req.prompt }] }, { authorization: `Bearer ${process.env.OPENAI_API_KEY}` });
      return { text: d.choices?.[0]?.message?.content ?? '', provider, model, mode: 'live', usage: { inputTokens: d.usage?.prompt_tokens, outputTokens: d.usage?.completion_tokens } };
    }
    if (provider === 'gemini' && process.env.GEMINI_API_KEY) {
      const model = 'gemini-2.0-flash';
      const d = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { contents: [{ role: 'user', parts: [{ text: `${req.system ? req.system + '\n\n' : ''}${req.prompt}` }] }], generationConfig: { temperature: temp, maxOutputTokens: maxTokens } }, { 'x-goog-api-key': process.env.GEMINI_API_KEY });
      return { text: d.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? '', provider, model, mode: 'live', usage: { inputTokens: d.usageMetadata?.promptTokenCount, outputTokens: d.usageMetadata?.candidatesTokenCount } };
    }
    if (provider === 'anthropic' && process.env.ANTHROPIC_API_KEY) {
      const model = 'claude-3-5-sonnet-latest';
      const d = await postJson('https://api.anthropic.com/v1/messages', { model, max_tokens: maxTokens, temperature: temp, system: req.system ?? '', messages: [{ role: 'user', content: req.prompt }] }, { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' });
      return { text: d.content?.map((c: any) => c.text ?? '').join('') ?? '', provider, model, mode: 'live', usage: { inputTokens: d.usage?.input_tokens, outputTokens: d.usage?.output_tokens } };
    }
  } catch (e) {
    if (!config.demoMode) throw e;
    return { text: `${demoReply(req, agentName, req.model ?? provider)}\nLive ${provider} call failed: ${(e as Error).message}`, provider, model: req.model ?? 'demo', mode: 'demo' };
  }
  return { text: demoReply(req, agentName, req.model ?? 'demo model'), provider: provider === 'demo' ? 'demo' : provider, model: req.model ?? 'demo', mode: 'demo' };
}

export const AI_PROVIDERS = [
  { id: 'openai', name: 'OpenAI', models: ['GPT-4o', 'gpt-4o-mini'], configured: Boolean(process.env.OPENAI_API_KEY), envKey: 'OPENAI_API_KEY' },
  { id: 'gemini', name: 'Google Gemini', models: ['Gemini 2.5 Pro', 'Gemini 2.5 Flash'], configured: Boolean(process.env.GEMINI_API_KEY), envKey: 'GEMINI_API_KEY' },
  { id: 'anthropic', name: 'Anthropic Claude', models: ['Claude 3.7 Sonnet', 'Claude 3.5 Sonnet'], configured: Boolean(process.env.ANTHROPIC_API_KEY), envKey: 'ANTHROPIC_API_KEY' },
];
