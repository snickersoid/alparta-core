'use strict';
// Bot LLMs: the shared ALPARTA chain (DeepSeek -> GLM; Gemini and Claude are not used).
// Order/keys come from the shared chain config; this file only calls it. The chain is hard-limited to deepseek,glm.
const fs = require('fs');
const CHAIN_PATHS = [process.env.LLMCHAIN_PATH || '', __dirname + '/../../../_shared/llmchain.cjs'];
let chain = null;
for (const p of CHAIN_PATHS) { try { if (fs.existsSync(p)) { chain = require(p); break; } } catch {} }

function dsKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim();
  return '';
}

// -> reply string or throws Error (the error text is NOT passed on to the user)
async function chat(messages, { maxTokens = 900, service = 'alparta-sto-bot' } = {}) {
  if (!chain) throw new Error('llmchain недоступен');
  if (!process.env.LLM_CHAIN) process.env.LLM_CHAIN = 'deepseek,glm';
  const body = { model: 'deepseek-chat', messages, temperature: 0, max_tokens: maxTokens };
  const res = await chain.run({ service, body, dsKey: dsKey() });
  if (!res || !res.r) throw new Error('все нейросети недоступны: ' + ((res && res.last && res.last.message) || ''));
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
