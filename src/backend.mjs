import { pathToFileURL } from 'node:url';

export function createBackendClient({ baseUrl, tenantSlug, fetchImpl = globalThis.fetch } = {}) {
  const origin = parseOrigin(baseUrl);
  if (typeof tenantSlug !== 'string' || !/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(tenantSlug)) {
    throw new Error('Configura CHATBOT_TENANT_SLUG con el identificador público del negocio.');
  }
  const tenantUrl = new URL(`/api/v1/public/tenants/${tenantSlug}/`, origin);

  function read(resource, query) {
    const url = new URL(resource, tenantUrl);
    if (query) url.search = query.toString();
    return requestJson(fetchImpl, url);
  }

  return {
    async catalog() {
      const result = await read('services');
      if (typeof result?.currency !== 'string' || !Array.isArray(result.categories)) {
        throw new Error('El catálogo no coincide con el contrato del backend de citas.');
      }
      return result;
    },

    async availability({ serviceId, date, professionalId, branchId } = {}) {
      const service = positiveId('serviceId', serviceId);
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error('Indica una fecha local en formato AAAA-MM-DD.');
      }
      const day = new Date(`${date}T00:00:00Z`);
      if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
        throw new Error('Indica una fecha válida.');
      }

      const query = new URLSearchParams({ serviceId: service, date });
      if (professionalId !== undefined) query.set('professionalId', positiveId('professionalId', professionalId));
      if (branchId !== undefined) query.set('branchId', positiveId('branchId', branchId));

      const result = await read('availability', query);
      if (result?.serviceId !== service || result.date !== date || typeof result.timezone !== 'string' || !Array.isArray(result.professionals)) {
        throw new Error('La disponibilidad no coincide con el contrato del backend de citas.');
      }
      return result;
    },
  };
}

export function createStaffBackendClient({ baseUrl, token, fetchImpl = globalThis.fetch } = {}) {
  const origin = parseOrigin(baseUrl);
  const { protocol, hostname } = new URL(origin);
  if (protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
    throw new Error('Usa HTTPS para consultar el backend remoto con un token.');
  }
  if (typeof token !== 'string' || !/^[^\s]+$/.test(token)) {
    throw new Error('Configura CHATBOT_BACKEND_STAFF_TOKEN con el accessToken de una sesión staff.');
  }

  const request = (path, query, body) => {
    const url = new URL(`/api/v1/${path}`, origin);
    if (query) url.search = new URLSearchParams(query).toString();
    return requestJson(fetchImpl, url, token, body);
  };

  return {
    settings: () => request('assistant/settings'),
    articles: () => request('assistant/articles'),
    createDraftArticle: (article) => request('assistant/articles', undefined, { ...article, status: 'draft' }),
    inbox(botState) {
      const query = { channel: 'whatsapp' };
      if (botState !== undefined) {
        if (!['bot', 'waiting', 'human'].includes(botState)) throw new Error('Usa bot, waiting o human como estado de la bandeja.');
        query.botState = botState;
      }
      return request('chat/conversations', query);
    },
    messages(conversationId) {
      return request(`chat/conversations/${positiveId('conversationId', conversationId)}/messages`);
    },
  };
}

async function requestJson(fetchImpl, url, token, body) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetchImpl(url, {
      headers, redirect: 'error', signal: AbortSignal.timeout(5_000),
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('No se pudo consultar el backend de citas.');
  }
  if (!response.ok) {
    throw new Error(`El backend de citas devolvió HTTP ${response.status} al consultar ${url.pathname}.`);
  }
  return response.json().catch(() => {
    throw new Error(`El backend de citas devolvió una respuesta inválida al consultar ${url.pathname}.`);
  });
}

function parseOrigin(baseUrl) {
  const hint = 'Configura CHATBOT_BACKEND_URL con el origen HTTP o HTTPS del backend.';
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(hint);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(hint);
  }
  return url.origin;
}

function positiveId(name, value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value) || BigInt(value) > 18_446_744_073_709_551_615n) {
    throw new Error(`Indica un identificador válido para ${name}.`);
  }
  return value;
}

const usage = [
  'npm run backend -- catalog',
  'npm run backend -- availability ID_SERVICIO AAAA-MM-DD [ID_PROFESIONAL] [ID_SEDE]',
  'npm run backend -- settings',
  'npm run backend -- articles',
  'npm run backend -- inbox [bot|waiting|human]',
  'npm run backend -- messages ID_CONVERSACION',
].join('\n');

function runCommand([command, ...args], env) {
  if (!command || command === 'help') return console.log(usage);
  const baseUrl = env.CHATBOT_BACKEND_URL;
  const [serviceId, date, professionalId, branchId] = args;
  if ((command === 'catalog' && !args.length) || (command === 'availability' && args.length >= 2 && args.length <= 4)) {
    const backend = createBackendClient({ baseUrl, tenantSlug: env.CHATBOT_TENANT_SLUG });
    return command === 'catalog' ? backend.catalog() : backend.availability({ serviceId, date, professionalId, branchId });
  }
  const staff = () => createStaffBackendClient({ baseUrl, token: env.CHATBOT_BACKEND_STAFF_TOKEN });
  if (command === 'settings' && !args.length) return staff().settings();
  if (command === 'articles' && !args.length) return staff().articles();
  if (command === 'inbox' && args.length <= 1) return staff().inbox(args[0]);
  if (command === 'messages' && args.length === 1) return staff().messages(args[0]);
  throw new Error(usage);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const result = await runCommand(process.argv.slice(2), process.env);
    if (result !== undefined) console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
