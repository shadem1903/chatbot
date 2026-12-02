import { createServer } from 'node:http';
import { loadServerConfig, loadWebhookConfig } from './config.mjs';
import { openStore } from './store.mjs';
import { createWebhook } from './whatsapp.mjs';

async function start() {
  const http = loadWebhookConfig();
  const separate = process.argv.includes('--webhook-only') || Boolean(http.redisUrl);
  const config = separate ? http : loadServerConfig();
  const queues = http.redisUrl ? await import('./infrastructure/queues/bullmq.mjs') : undefined;
  const store = openStore(config.storage);
  let processor, publisher, timer;

  const handler = createWebhook({
    config: config.whatsapp,
    store,
    onAccepted: () => setImmediate(() => {
      if (processor) processor.run();
      else publisher?.dispatch();
    }),
  });
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, handler);
  try {
    if (!separate) {
      const { createProcessor } = await import('./application/processor.mjs');
      processor = createProcessor(config, store);
      store.recover();
    }
    if (queues) publisher = queues.createQueuePublisher({ ...config, store });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    await Promise.allSettled([publisher?.close(), processor?.stop()]);
    store.close();
    throw error;
  }

  if (processor) {
    timer = setInterval(() => processor.run(), 1_000);
    processor.run();
  }
  console.log(`${separate ? 'Webhook de WhatsApp' : 'Chatbot local'} activo en http://${config.host}:${config.port}`);

  let closing = false;
  function stop() {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    const work = processor?.stop();
    server.close(async () => {
      const results = await Promise.allSettled([work, publisher?.close()]);
      store.close();
      if (results.some(({ status }) => status === 'rejected')) process.exitCode = 1;
    });
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

try {
  await start();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
