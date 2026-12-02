import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_BODY = 1_048_576;
const STATUS_RANK = { sent: 1, failed: 2, delivered: 3, read: 4 };
const CUSTOMER_TYPES = new Set(['text', 'image', 'audio', 'video', 'document', 'sticker', 'contacts', 'location', 'button', 'interactive']);
const MENU = new Map([
  ['citas_catalogo', { title: 'Ver servicios', text: 'servicios' }],
  ['citas_disponibilidad', { title: 'Ver cupos', text: 'disponibilidad' }],
  ['citas_recepcion', { title: 'Hablar con recepción', text: 'hablar con una persona' }],
]);
const idPattern = /^[A-Za-z0-9_.=+/\-]{1,255}$/;
const phonePattern = /^\d{7,15}$/;
const bsuidPattern = /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/;

function equal(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function validSignature(raw, signature, secret) {
  if (typeof signature !== 'string' || !/^sha256=[a-fA-F0-9]{64}$/.test(signature)) return false;
  return equal(signature.toLowerCase(), 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex'));
}

async function readRaw(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) {
      req.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function parseEvents(body, phoneNumberId, now = Date.now()) {
  const messages = [];
  const statuses = [];
  if (body?.object !== 'whatsapp_business_account') return { messages, statuses };
  for (const entry of asArray(body.entry)) {
    for (const change of asArray(entry?.changes)) {
      const value = change?.value;
      if (change?.field !== 'messages' || value?.metadata?.phone_number_id !== phoneNumberId) continue;
      const contacts = asArray(value.contacts);
      for (const message of asArray(value.messages)) {
        if (!message || typeof message.id !== 'string' || !idPattern.test(message.id)) continue;
        if (!CUSTOMER_TYPES.has(message.type)) continue;
        const phone = valid(message.from, phonePattern);
        const contact = phone ? contacts.find((item) => item?.wa_id === phone) : undefined;
        const bsuid = valid(message.from_user_id, bsuidPattern) ?? valid(contact?.user_id, bsuidPattern);
        const timestamp = Number(message.timestamp) * 1000;
        if ((!bsuid && !phone) || !Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > now + 60_000) continue;
        const shortcut = message.type === 'interactive' && message.interactive?.type === 'button_reply'
          ? MENU.get(message.interactive.button_reply?.id)
          : undefined;
        const text = message.type === 'text' && typeof message.text?.body === 'string'
          ? message.text.body.trim().slice(0, 2000)
          : shortcut?.text ?? '';
        messages.push({ id: message.id, phone, bsuid, timestamp: Math.min(timestamp, now), text, interaction: shortcut ? 'shortcut' : null });
      }
      for (const status of asArray(value.statuses)) {
        if (typeof status?.id !== 'string' || !idPattern.test(status.id) || !Object.hasOwn(STATUS_RANK, status.status)) continue;
        statuses.push({ id: status.id, status: status.status, rank: STATUS_RANK[status.status] });
      }
    }
  }
  return { messages, statuses };
}

const asArray = (value) => Array.isArray(value) ? value : [];
const valid = (value, pattern) => typeof value === 'string' && pattern.test(value) ? value : null;

export function createWebhook({ config, store, onAccepted, now = Date.now, logger = console }) {
  return async (req, res) => {
    const send = (status, text = '') => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(text);
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/health' && req.method === 'GET') return send(200, 'ok');
      if (url.pathname !== '/webhooks/whatsapp') return send(404);
      if (req.method === 'GET') {
        const challenge = url.searchParams.get('hub.challenge');
        const validChallenge = challenge && /^\d{1,128}$/.test(challenge);
        const allowed = url.searchParams.get('hub.mode') === 'subscribe'
          && equal(url.searchParams.get('hub.verify_token'), config.verifyToken);
        return allowed && validChallenge ? send(200, challenge) : send(403);
      }
      if (req.method !== 'POST') return send(405);
      const raw = await readRaw(req);
      if (!raw) return send(413);
      if (!validSignature(raw, req.headers['x-hub-signature-256'], config.appSecret)) return send(401);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return send(400);
      }
      const receivedAt = now();
      store.ingest(parseEvents(body, config.phoneNumberId, receivedAt), receivedAt);
      send(200);
      onAccepted?.();
    } catch {
      logger.error('Error al recibir el evento de WhatsApp.');
      if (!res.headersSent) send(503);
    }
  };
}

export function createWhatsAppSender(config, fetchImpl = globalThis.fetch) {
  const endpoint = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;
  return async ({ bsuid, phone, text, interaction }) => {
    const content = interaction === 'menu' ? {
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text },
        action: {
          buttons: Array.from(MENU, ([id, { title }]) => ({ type: 'reply', reply: { id, title } })),
        },
      },
    } : { type: 'text', text: { body: text, preview_url: false } };
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${config.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...(bsuid ? { recipient: bsuid } : { to: phone }),
          ...content,
        }),
      });
      if (!response.ok) return { state: response.status >= 500 ? 'uncertain' : 'failed' };
      const id = (await response.json())?.messages?.[0]?.id;
      if (typeof id === 'string' && idPattern.test(id)) return { state: 'sent', id };
    } catch {
      return { state: 'uncertain' };
    }
    return { state: 'uncertain' };
  };
}
