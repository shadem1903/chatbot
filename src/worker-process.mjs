import { createProcessor } from './application/processor.mjs';
import { loadWorkerConfig } from './config.mjs';
import { openStore } from './store.mjs';

async function start() {
  const config = loadWorkerConfig();
  const queues = config.redisUrl ? await import('./infrastructure/queues/bullmq.mjs') : undefined;
  const store = openStore(config.storage);
  let processor, consumer, publisher;
  try {
    processor = createProcessor(config, store);
    if (queues) {
      consumer = queues.createQueueConsumer({ ...config, processor });
      publisher = queues.createQueuePublisher({ ...config, store });
    } else {
      store.recover();
    }
  } catch (error) {
    await Promise.allSettled([consumer?.close(), publisher?.close()]);
    store.close();
    throw error;
  }

  const tick = () => {
    if (!publisher) return processor.run();
    try {
      store.recoverStale(Date.now());
      return publisher.dispatch();
    } catch {
      console.error('El worker no pudo revisar los envíos pendientes.');
    }
  };
  const timer = setInterval(tick, 1_000);
  tick();
  console.log(queues ? 'Worker de WhatsApp iniciado con BullMQ.' : 'Worker de WhatsApp iniciado con la cola local.');

  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    const results = await Promise.allSettled([consumer?.close(), publisher?.close()]);
    await processor.stop();
    store.close();
    if (results.some(({ status }) => status === 'rejected')) process.exitCode = 1;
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
