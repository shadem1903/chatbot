import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createQueueConsumer, createQueuePublisher } from '../src/infrastructure/queues/bullmq.mjs';
import { loadWebhookConfig, loadWorkerConfig } from '../src/config.mjs';
import { openStore } from '../src/store.mjs';
import { createWebhook } from '../src/whatsapp.mjs';
import { createWorker } from '../src/worker.mjs';

const redisUrl = process.env.CHATBOT_TEST_REDIS_URL;
const fakeConfig = { phoneNumberId: '1234567', appSecret: 'secreto-para-pruebas' };

test('el receptor arranca con credenciales de verificación y el worker con las de envío', () => {
  const scope = { CHATBOT_TENANT_SLUG: 'salon-pruebas', WHATSAPP_PHONE_NUMBER_ID: fakeConfig.phoneNumberId };
  const webhook = loadWebhookConfig({ ...scope, WHATSAPP_APP_SECRET: fakeConfig.appSecret, WHATSAPP_VERIFY_TOKEN: 'verification-test-123' });
  const worker = loadWorkerConfig({ ...scope, WHATSAPP_GRAPH_VERSION: 'v27.0', WHATSAPP_ACCESS_TOKEN: 'test', CHATBOT_BACKEND_URL: 'http://localhost:4000' });
  assert.equal(webhook.whatsapp.accessToken, undefined);
  assert.equal(worker.whatsapp.appSecret, undefined);
  assert.equal(worker.concurrency, 4);
});

test('una recuperación por edad conserva un envío todavía activo', (t) => {
  const store = openStore({ path: ':memory:', tenantSlug: 'salon-pruebas', phoneNumberId: fakeConfig.phoneNumberId });
  t.after(store.close);
  const now = Date.now();
  store.ingest({ messages: [{ bsuid: 'CO.TEST', phone: null, id: 'wamid.1', timestamp: now, text: 'Hola' }], statuses: [] }, now);
  const inbound = store.next();
  store.finishInbound([inbound], store.getContact(1), { text: 'Hola', context: {} }, now);
  const pending = store.next();
  assert.ok(store.claimOutbound(pending, now));
  store.recoverStale(now + 59_999);
  assert.equal(store.history(1).at(-1).state, 'sending');
  store.recoverStale(now + 60_000);
  assert.equal(store.history(1).at(-1).state, 'uncertain');
  assert.equal(store.next(), undefined);
});

test('recupera por BullMQ 1.200 conversaciones guardadas por HTTP y agrupa 4.800 mensajes', { skip: !redisUrl, timeout: 60_000 }, async (t) => {
  const conversationCount = 1_200;
  const directory = mkdtempSync(join(tmpdir(), 'chatbot-queue-test-'));
  const storage = { path: join(directory, 'chatbot.sqlite'), tenantSlug: 'qa-' + randomUUID(), phoneNumberId: fakeConfig.phoneNumberId };
  const inbox = openStore(storage);
  const processorStore = openStore(storage);
  const server = createServer(createWebhook({ config: fakeConfig, store: inbox }));
  const sends = new Map();
  const answers = [];
  const latencies = [];
  let active = 0;
  let parallel = 0;
  let publisher;
  const consumers = [];
  const processor = createWorker({
    store: processorStore,
    debounceMs: 4_000,
    assistant: { async respond(text) {
      answers.push(text);
      parallel = Math.max(parallel, ++active);
      await delay(1);
      active--;
      return { text: 'Respuesta de prueba', context: {} };
    } },
    send: async ({ bsuid }) => {
      const count = (sends.get(bsuid) ?? 0) + 1;
      sends.set(bsuid, count);
      return { state: 'sent', id: `wamid.out.${bsuid}.${count}` };
    },
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const endpoint = `http://127.0.0.1:${server.address().port}/webhooks/whatsapp`;
    let next = 0;
    const sendBatch = async () => {
      for (let id = next++; id < conversationCount; id = next++) {
        const messages = ['Hola', 'Quiero', 'un corte', 'mañana'].map((part, index) => ({
          id: `wamid.in.${id}.${index}`, from_user_id: `CO.QA${id}`, timestamp: String(Math.floor(Date.now() / 1000)),
          type: 'text', text: { body: part },
        }));
        const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
          metadata: { phone_number_id: fakeConfig.phoneNumberId }, messages,
        } }] }] });
        const signature = createHmac('sha256', fakeConfig.appSecret).update(body).digest('hex');
        const started = performance.now();
        const response = await fetch(endpoint, { method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=' + signature } });
        latencies.push(performance.now() - started);
        assert.equal(response.status, 200);
        await response.text();
      }
    };
    await Promise.all(Array.from({ length: 12 }, sendBatch));
    assert.equal(sends.size, 0);

    // El webhook conservó el trabajo aunque Redis aún no había intervenido.
    publisher = createQueuePublisher({ redisUrl, storage, debounceMs: 4_000, store: processorStore });
    for (let i = 0; i < 2; i++) {
      consumers.push(createQueueConsumer({ redisUrl, storage, concurrency: 4, processor }));
    }
    const expires = Date.now() + 45_000;
    while (sends.size < conversationCount && Date.now() < expires) {
      await publisher.dispatch();
      await delay(30);
    }
    assert.equal(sends.size, conversationCount);
    assert.ok([...sends.values()].every((count) => count === 1));
    assert.equal(answers.length, conversationCount);
    assert.ok(answers.every((text) => text === 'Hola\nQuiero\nun corte\nmañana'));
    assert.equal(processorStore.readyContacts(Date.now(), 4_000).length, 0);
    assert.ok(parallel > 1);
    latencies.sort((a, b) => a - b);
    const percentile = (quantile) => latencies[Math.ceil(latencies.length * quantile) - 1].toFixed(2);
    t.diagnostic(`HTTP local, ${latencies.length.toLocaleString('es-CO')} solicitudes, p50 ${percentile(0.5)} ms, p95 ${percentile(0.95)} ms.`);
  } finally {
    await Promise.allSettled([publisher?.close(), ...consumers.map((consumer) => consumer.close())]);
    await processor.stop();
    await new Promise((resolve) => server.close(resolve));
    inbox.close();
    processorStore.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
