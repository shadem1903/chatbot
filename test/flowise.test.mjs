import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadAiConfig } from '../src/config.mjs';
import { createInterpreter } from '../src/interpret.mjs';

const flowId = '13ad8d27-d285-4a74-bedb-61f7534f7749';
const env = { CHATBOT_FLOWISE_URL: 'http://127.0.0.1:3000', CHATBOT_FLOWISE_FLOW_ID: flowId };

test('Flowise tiene prioridad y conserva la ruta de un proxy sin cambiar el servidor', () => {
  const config = loadAiConfig({
    ...env,
    CHATBOT_FLOWISE_URL: 'https://flujos.example//prefijo/',
    CHATBOT_FLOWISE_API_KEY: 'clave-de-prueba',
    CHATBOT_AI_MODEL: 'gemini',
  });
  assert.deepEqual(config, {
    provider: 'flowise',
    url: `https://flujos.example//prefijo/api/v1/prediction/${flowId}`,
    key: 'clave-de-prueba',
  });
  assert.throws(() => loadAiConfig({ ...env, CHATBOT_FLOWISE_FLOW_ID: '' }), /CHATBOT_FLOWISE_FLOW_ID/);
  assert.throws(() => loadAiConfig({ ...env, CHATBOT_FLOWISE_URL: 'http://flujos.example' }), /HTTPS/);
  assert.throws(() => loadAiConfig({ ...env, CHATBOT_FLOWISE_URL: 'https://flujos.example' }), /API_KEY/);
});

test('el Agentflow recibe el mensaje enmascarado y solo devuelve datos interpretados', async () => {
  let calls = 0;
  const config = loadAiConfig({ ...env, CHATBOT_FLOWISE_API_KEY: 'clave-de-prueba' });
  const interpret = createInterpreter(config, async (url, init) => {
    calls++;
    assert.equal(url, `http://127.0.0.1:3000/api/v1/prediction/${flowId}`);
    assert.equal(init.headers.authorization, 'Bearer clave-de-prueba');
    assert.equal(init.redirect, 'error');
    const { question, ...options } = JSON.parse(init.body);
    assert.deepEqual(options, { streaming: false });
    assert.deepEqual(JSON.parse(question), {
      today: '2026-12-02', message: 'me queda para el viernes [correo] [número]',
      serviceNames: ['Corte clásico'], faqCandidates: [{ id: '1', topics: ['domicilio'] }],
    });
    return Response.json({ text: '```json\n{"intent":"availability","date":"2026-12-04","time":"25:00","price":"1"}\n```' });
  });
  const result = await interpret({
    text: 'me queda para el viernes ana@example.test 573001234567',
    today: '2026-12-02', serviceNames: ['Corte clásico'], faqCandidates: [{ id: '1', topics: ['domicilio'] }],
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, {
    intent: 'availability', date: '2026-12-04', time: null, service: null, professional: null, part: null, faqId: null,
  });
});

test('una respuesta textual o un error de Flowise deja que el bot siga con las reglas', async () => {
  const input = { text: 'me cuadra el arreglo', today: '2026-12-02' };
  for (const response of [Response.json({ text: 'Reserva confirmada' }), Response.json({}, { status: 503 })]) {
    const interpret = createInterpreter(loadAiConfig(env), async () => response);
    assert.equal(await interpret(input), null);
  }
});
