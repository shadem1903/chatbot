import { createHash } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';

function queueName({ tenantSlug, phoneNumberId }) {
  const scope = createHash('sha256').update(`${tenantSlug}/${phoneNumberId}`).digest('hex').slice(0, 24);
  return `whatsapp-${scope}`;
}

function queueWarning(logger) {
  let last = 0;
  return () => {
    const now = Date.now();
    if (now - last >= 30_000) {
      last = now;
      logger.warn('La cola de WhatsApp no pudo completar una operación. Los mensajes pendientes siguen en la base.');
    }
  };
}

export function createQueuePublisher({ redisUrl, storage, debounceMs, store, logger = console }) {
  const log = queueWarning(logger);
  const connection = new IORedis(redisUrl, { connectTimeout: 2_000, commandTimeout: 3_000, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  connection.on('error', log);
  const queue = new Queue(queueName(storage), { connection });
  queue.on('error', log);
  let publishing;
  let closing = false;

  async function publish() {
    if (connection.status !== 'ready') return;
    const ids = store.readyContacts(Date.now(), debounceMs);
    if (!ids.length) return;
    await queue.addBulk(ids.map((contactId) => ({
      name: 'conversation',
      data: { contactId },
      opts: {
        jobId: `contact-${contactId}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1_000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    })));
  }

  return {
    dispatch() {
      if (closing) return publishing;
      publishing ??= publish().catch(log).finally(() => { publishing = undefined; });
      return publishing;
    },
    async close() {
      closing = true;
      try {
        await publishing;
        await queue.close();
      } finally {
        connection.disconnect();
      }
    },
  };
}

export function createQueueConsumer({ redisUrl, storage, concurrency, processor, logger = console }) {
  const log = queueWarning(logger);
  const connection = new IORedis(redisUrl, { connectTimeout: 2_000, maxRetriesPerRequest: null });
  connection.on('error', log);
  const worker = new Worker(queueName(storage), (job) => processor.runContact(job.data?.contactId), {
    connection, concurrency,
  });
  worker.on('error', log);
  worker.on('failed', () => logger.warn('Falló un trabajo de conversación de WhatsApp.'));
  return {
    async close() {
      try {
        await worker.close();
      } finally {
        connection.disconnect();
      }
    },
  };
}
