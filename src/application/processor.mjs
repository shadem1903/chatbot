import { createAssistant } from '../assistant.mjs';
import { createBackendClient } from '../backend.mjs';
import { createInterpreter } from '../interpret.mjs';
import { createWhatsAppSender } from '../whatsapp.mjs';
import { createWorker } from '../worker.mjs';

export function createProcessor(config, store) {
  const backend = createBackendClient({ baseUrl: config.baseUrl, tenantSlug: config.storage.tenantSlug });
  const assistant = createAssistant({
    backend,
    knowledge: config.knowledge,
    timezone: config.timezone,
    bookingUrl: config.bookingUrl,
    interpret: config.ai ? createInterpreter(config.ai) : undefined,
  });
  return createWorker({ store, assistant, debounceMs: config.debounceMs, send: createWhatsAppSender(config.whatsapp) });
}
