import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBackendClient, createStaffBackendClient } from '../src/backend.mjs';

test('consulta el asistente y la bandeja del negocio de la sesión staff', async () => {
  const calls = [];
  const backend = createStaffBackendClient({
    baseUrl: 'http://127.0.0.1:4000',
    token: 'token-de-prueba',
    fetchImpl: async (url, options) => {
      calls.push(url.pathname + url.search);
      assert.equal(options.headers.Authorization, 'Bearer token-de-prueba');
      assert.equal(options.redirect, 'error');
      return Response.json({ path: url.pathname });
    },
  });
  assert.deepEqual(await backend.settings(), { path: '/api/v1/assistant/settings' });
  await backend.articles();
  await backend.inbox('waiting');
  await backend.messages('18446744073709551615');
  assert.deepEqual(calls, [
    '/api/v1/assistant/settings',
    '/api/v1/assistant/articles',
    '/api/v1/chat/conversations?channel=whatsapp&botState=waiting',
    '/api/v1/chat/conversations/18446744073709551615/messages',
  ]);
  assert.throws(() => backend.inbox('invalid'), /estado de la bandeja/);
  assert.throws(() => backend.messages('../settings'), /identificador válido/);
});

test('exige sesión staff y conserva las consultas públicas sin credenciales', async () => {
  const baseUrl = 'https://api.example.test';
  assert.throws(() => createStaffBackendClient({ baseUrl }), /CHATBOT_BACKEND_STAFF_TOKEN/);
  assert.throws(() => createStaffBackendClient({ baseUrl: 'http://api.example.test', token: 'test' }), /HTTPS/);
  const backend = createStaffBackendClient({
    baseUrl,
    token: 'token-de-prueba',
    fetchImpl: async () => new Response(null, { status: 403 }),
  });
  await assert.rejects(backend.settings(), /HTTP 403.*assistant\/settings/);

  const publicClient = createBackendClient({
    baseUrl,
    tenantSlug: 'barberia-demo',
    fetchImpl: async (url, options) => {
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(url.pathname, '/api/v1/public/tenants/barberia-demo/services');
      return Response.json({ currency: 'COP', categories: [] });
    },
  });
  assert.deepEqual(await publicClient.catalog(), { currency: 'COP', categories: [] });
});
