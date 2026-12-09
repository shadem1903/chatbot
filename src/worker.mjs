import { SERVICE_WINDOW_MS } from './store.mjs';

function interactionData(message) {
  try { return JSON.parse(message.interaction_data ?? 'null'); } catch { return null; }
}

export function createWorker({ store, assistant, send, debounceMs = 4_000, now = Date.now, logger = console }) {
  let running;
  let stopping = false;
  async function processBatch(contactId) {
    for (let count = 0; count < 30 && !stopping; count++) {
      const time = now();
      const message = store.next(time, debounceMs, contactId);
      if (!message) return;
      if (message.source === 'customer') {
        const contact = store.getContact(message.contact_id);
        const batch = store.inboundBatch(message);
        const active = batch.filter(({ created_at }) => created_at > time - SERVICE_WINDOW_MS);
        const text = active.map(({ body }) => body).filter(Boolean).join('\n');
        const result = contact.mode === 'bot' && active.length
          ? await assistant.respond(text, JSON.parse(contact.context), new Date(time), {
            shortcut: message.interaction === 'shortcut', slotId: interactionData(message)?.slotId,
          })
          : null;
        store.finishInbound(batch, contact, result, now());
        continue;
      }
      const contact = store.claimOutbound(message, now());
      if (contact) {
        const result = await send({ bsuid: contact.bsuid, phone: contact.phone, text: message.body });
        store.finishOutbound(message.id, result);
      }
    }
  }

  return {
    runContact(contactId) {
      if (!Number.isSafeInteger(contactId) || contactId < 1) throw new Error('Identificador de conversación inválido.');
      if (stopping) throw new Error('El worker se está cerrando.');
      return processBatch(contactId);
    },
    run() {
      if (stopping) return running;
      running ??= processBatch()
        .catch(() => logger.error('El procesador de WhatsApp no pudo completar el lote.'))
        .finally(() => { running = undefined; });
      return running;
    },
    stop() {
      stopping = true;
      return running;
    },
  };
}
