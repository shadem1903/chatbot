import { readFileSync } from 'node:fs';
import { loadFlowiseConfig } from './infrastructure/flowise.mjs';

function required(env, key, pattern = /\S/) {
  const value = env[key]?.trim();
  if (!value || !pattern.test(value)) throw new Error(`Configura ${key} en .env.`);
  return value;
}

function httpsUrl(env, key, optional = true) {
  if (optional && !env[key]?.trim()) return undefined;
  let url;
  try {
    url = new URL(env[key]);
  } catch {
    throw new Error(`Configura una URL HTTPS válida para ${key}.`);
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error(`Configura una URL HTTPS válida para ${key}.`);
  }
  return url.href;
}

export function loadStorageConfig(env = process.env) {
  return {
    path: env.CHATBOT_DB || 'data/chatbot.sqlite',
    tenantSlug: required(env, 'CHATBOT_TENANT_SLUG', /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/),
    phoneNumberId: required(env, 'WHATSAPP_PHONE_NUMBER_ID', /^[0-9]{1,30}$/),
  };
}

export function loadAiConfig(env = process.env) {
  const flowise = loadFlowiseConfig(env);
  if (flowise) return flowise;
  if (env.CHATBOT_AI_URL || env.CHATBOT_AI_KEY || env.CHATBOT_AI_MODEL) {
    const format = env.CHATBOT_AI_FORMAT?.trim() || 'json';
    if (!['json', 'tools'].includes(format)) throw new Error('Configura CHATBOT_AI_FORMAT con json o tools.');
    return {
      format,
      url: httpsUrl(env, 'CHATBOT_AI_URL', false),
      model: required(env, 'CHATBOT_AI_MODEL'),
      key: required(env, 'CHATBOT_AI_KEY'),
    };
  }
}

export function loadBookingUrl(env = process.env) {
  return httpsUrl(env, 'CHATBOT_BOOKING_URL');
}

function loadQueueConfig(env) {
  const debounceMs = Number(env.CHATBOT_DEBOUNCE_MS || '4000');
  if (!Number.isInteger(debounceMs) || debounceMs < 0 || debounceMs > 30_000) {
    throw new Error('Configura CHATBOT_DEBOUNCE_MS con un entero entre 0 y 30000.');
  }
  const redisUrl = env.CHATBOT_REDIS_URL?.trim() || undefined;
  if (redisUrl) {
    try {
      const url = new URL(redisUrl);
      if (!['redis:', 'rediss:'].includes(url.protocol) || !url.hostname) throw new Error();
    } catch {
      throw new Error('Configura CHATBOT_REDIS_URL con una URL redis:// o rediss://.');
    }
  }
  return { debounceMs, redisUrl };
}

export function loadWebhookConfig(env = process.env) {
  const storage = loadStorageConfig(env);
  const port = Number(env.CHATBOT_PORT || '4100');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Configura un puerto válido en CHATBOT_PORT.');
  }
  return {
    storage, port, host: env.CHATBOT_HOST || '127.0.0.1',
    ...loadQueueConfig(env),
    whatsapp: {
      phoneNumberId: storage.phoneNumberId,
      appSecret: required(env, 'WHATSAPP_APP_SECRET'),
      verifyToken: required(env, 'WHATSAPP_VERIFY_TOKEN', /^\S{16,256}$/),
    },
  };
}

export function loadWorkerConfig(env = process.env) {
  const storage = loadStorageConfig(env);
  const timezone = env.CHATBOT_TIMEZONE || 'America/Bogota';
  try {
    new Intl.DateTimeFormat('es', { timeZone: timezone });
  } catch {
    throw new Error('Configura una zona horaria válida en CHATBOT_TIMEZONE.');
  }
  const concurrency = Number(env.CHATBOT_WORKER_CONCURRENCY || '4');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32) {
    throw new Error('Configura CHATBOT_WORKER_CONCURRENCY con un entero entre 1 y 32.');
  }
  return {
    storage, concurrency,
    ...loadQueueConfig(env),
    baseUrl: required(env, 'CHATBOT_BACKEND_URL'),
    timezone,
    bookingUrl: loadBookingUrl(env),
    knowledge: loadKnowledge(env.CHATBOT_KNOWLEDGE_FILE),
    whatsapp: {
      phoneNumberId: storage.phoneNumberId,
      graphVersion: required(env, 'WHATSAPP_GRAPH_VERSION', /^v\d{1,3}\.\d{1,3}$/),
      accessToken: required(env, 'WHATSAPP_ACCESS_TOKEN'),
    },
    ai: loadAiConfig(env),
  };
}

export function loadServerConfig(env = process.env) {
  const http = loadWebhookConfig(env);
  const worker = loadWorkerConfig(env);
  return { ...http, ...worker, whatsapp: { ...http.whatsapp, ...worker.whatsapp } };
}

export function loadKnowledge(path) {
  if (!path) return { articles: [], branches: {} };
  try {
    const { articles = [], branches = {} } = JSON.parse(readFileSync(path, 'utf8'));
    const validText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
    if (!Array.isArray(articles) || articles.some((article) =>
      !article || !Array.isArray(article.aliases) || article.aliases.length === 0
      || article.aliases.some((alias) => !validText(alias, 120)) || !validText(article.answer, 1000)
    )) throw new Error();
    if (!branches || typeof branches !== 'object' || Array.isArray(branches)
      || Object.entries(branches).some(([key, name]) => !/^\d{1,20}$/.test(key) || !validText(name, 100))
    ) throw new Error();
    return { articles, branches };
  } catch {
    throw new Error('Revisa el archivo JSON indicado en CHATBOT_KNOWLEDGE_FILE.');
  }
}
