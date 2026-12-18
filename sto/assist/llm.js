'use strict';
// Assistant LLM chain: the shared ALPARTA chain (_shared/llmchain.cjs) DeepSeek -> GLM -> Gemini.
// Claude was removed from service chains to save usage limits. The service must not fail because of a single provider:
// providers are tried in turn; if all fail, the caller returns an honest fallback reply and creates a lead without AI.
const fs = require('fs');
let chain = null;
for (const p of [process.env.LLMCHAIN_PATH || '', __dirname + '/../../../_shared/llmchain.cjs']) { try { if (fs.existsSync(p)) { chain = require(p); break; } } catch { } }
const ORDER = process.env.STO_ASSIST_CHAIN || 'deepseek,glm,gemini';

function dsKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim();
  return '';
}

async function chat(messages, { maxTokens = 900, temperature = 0.25, service = 'alparta-sto-assist' } = {}) {
  if (!chain) throw new Error('llmchain недоступен');
  const body = { model: 'deepseek-chat', messages, temperature, max_tokens: maxTokens };
  const old = process.env.LLM_CHAIN; process.env.LLM_CHAIN = ORDER;
  let p; try { p = chain.run({ service, body, dsKey: dsKey() }); } finally { if (old === undefined) delete process.env.LLM_CHAIN; else process.env.LLM_CHAIN = old; }
  const res = await p;
  if (!res || !res.r) throw new Error('все нейросети недоступны');
  const j = await res.r.json();
  chat.lastProvider = res.provider;
  return (((j.choices || [])[0] || {}).message || {}).content || '';
}

function extractJson(s) {
  s = String(s || '').replace(/```json|```/g, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('нет JSON');
  return JSON.parse(s.slice(a, b + 1));
}
module.exports = { chat, extractJson };
