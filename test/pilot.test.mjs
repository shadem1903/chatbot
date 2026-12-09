import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAssistant } from '../src/assistant.mjs';
import { createBackendClient } from '../src/backend.mjs';
import { createInterpreter } from '../src/interpret.mjs';
import { openStore, SERVICE_WINDOW_MS } from '../src/store.mjs';
import { createWebhook, createWhatsAppSender } from '../src/whatsapp.mjs';
import { createWorker } from '../src/worker.mjs';

const now = Date.parse('2026-11-29T01:00:00Z'); // En Bogotá todavía es 28.
const config = {
  phoneNumberId: '8675309', appSecret: 'fake-app-secret',
  verifyToken: 'fake-verification-token', accessToken: 'fake-access-token', graphVersion: 'v27.0',
};
const scope = { tenantSlug: 'salon-demo', phoneNumberId: config.phoneNumberId };
const knowledge = { articles: [{ aliases: ['dirección', 'cómo llegar'], answer: 'Recepción te espera en la sede Centro.' }], branches: { 20: 'Centro' } };
const professional = { id: '18', name: 'Ana Ruiz', priceFormatted: '$50.000', durationMinutes: 45, depositAmount: '15000', depositFormatted: '$15.000' };
const service = { id: '12', name: 'Manicure', priceFormatted: '$45.000', professionals: [professional] };

function event(text, id = 'wamid.in1', extras = {}) {
  return {
    id, type: 'text', from_user_id: 'CO.USER1', timestamp: String(now / 1000), text: { body: text },
    ...extras,
  };
}

function payload(messages, statuses = [], phoneNumberId = config.phoneNumberId) {
  return {
    object: 'whatsapp_business_account', entry: [{
      id: '1', changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneNumberId }, messages, statuses } }],
    }],
  };
}

async function request(handler, body, { method = 'POST', path = '/webhooks/whatsapp', valid = true } = {}) {
  const raw = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body ?? {}));
  const headers = { 'x-hub-signature-256': valid ? 'sha256=' + createHmac('sha256', config.appSecret).update(raw).digest('hex') : 'sha256=00' };
  const req = Object.assign(Readable.from([raw]), { method, url: path, headers });
  const res = {
    writeHead(status) { this.status = status; this.headersSent = true; },
    end(text) { this.text = text; },
  };
  await handler(req, res);
  return res;
}

function pilot(t, extra = {}, { clock = () => now, debounceMs = 0 } = {}) {
  const store = openStore({ path: ':memory:', ...scope });
  t.after(store.close);
  const backendCalls = [];
  const backend = createBackendClient({
    baseUrl: 'http://127.0.0.1:4000',
    tenantSlug: scope.tenantSlug,
    fetchImpl: async (url) => {
      backendCalls.push(url);
      if (url.pathname.endsWith('/services')) return Response.json({ currency: 'COP', categories: [{ services: [service] }] });
      return Response.json({
        date: url.searchParams.get('date'), serviceId: '12', timezone: 'America/Bogota',
        professionals: [{
          professionalId: '18', name: professional.name,
          slots: [{ localTime: '09:00', branchId: '20' }, { localTime: '15:00', branchId: '20' }],
        }],
      });
    },
  });
  const assistant = createAssistant({
    backend, knowledge, timezone: 'America/Bogota', bookingUrl: 'https://salon.example/reservar', ...extra,
  });
  const sent = [];
  const send = createWhatsAppSender(config, async (url, init) => {
    assert.match(url, /\/8675309\/messages$/);
    sent.push(JSON.parse(init.body));
    return Response.json({ messages: [{ id: `wamid.out${sent.length}` }] });
  });
  return {
    store, assistant, sent, backendCalls,
    webhook: createWebhook({ config, store, now: clock }),
    worker: createWorker({ store, assistant, send, now: clock, debounceMs }),
  };
}

test('valida el challenge, la firma y el número conectado antes de encolar', async (t) => {
  const { webhook, store, worker, sent } = pilot(t);
  const path = '/webhooks/whatsapp?hub.mode=subscribe&hub.challenge=001234&hub.verify_token=';
  assert.equal((await request(webhook, null, { method: 'GET', path: path + config.verifyToken })).text, '001234');
  assert.equal((await request(webhook, null, { method: 'GET', path: path + 'otro' })).status, 403);
  assert.equal((await request(webhook, payload([event('Hola')]), { valid: false })).status, 401);
  assert.equal((await request(webhook, '{')).status, 400);
  assert.equal((await request(webhook, payload([event('Hola')], [], 'otro'))).status, 200);
  assert.equal((await request(webhook, payload([event('', 'wamid.system', { type: 'system' })]))).status, 200);
  assert.equal((await request(webhook, payload([event('Hola')]))).status, 200);
  assert.equal((await request(webhook, payload([event('Hola')]))).status, 200);
  assert.equal(sent.length, 0);
  await worker.run();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].recipient, 'CO.USER1');
  assert.equal(sent[0].to, undefined);
  assert.equal(sent[0].type, 'text');
  assert.match(sent[0].text.body, /¿En qué te puedo ayudar\?/);
  assert.equal(store.history(1).length, 2);
});

test('agrupa cinco textos consecutivos usando la hora de recepción y cita los datos del backend una sola vez', async (t) => {
  let time = now;
  const { webhook, worker, sent, backendCalls, store } = pilot(t, {}, { clock: () => time, debounceMs: 4000 });
  const parts = ['Hola', 'quiero ver cupos', 'para manicure', 'mañana', 'en la tarde'];
  for (const [index, part] of parts.entries()) {
    time = now + index * 1000;
    await request(webhook, payload([event(part, `wamid.burst${index}`)]));
    await worker.run();
    assert.equal(sent.length, 0);
  }
  time += 3999;
  await request(webhook, payload([event(parts[0], 'wamid.burst0')]));
  await worker.run();
  assert.equal(sent.length, 0);
  time += 1;
  await worker.run();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text.body, /15:00 · Ana Ruiz/);
  assert.doesNotMatch(sent[0].text.body, /09:00/);
  assert.equal(backendCalls.length, 2);
  assert.equal(store.history(1).length, 6);
});

test('ejecuta un botón al recibirlo y mantiene el procesamiento de los demás contactos separado', async (t) => {
  let time = now;
  let modelCalls = 0;
  const { webhook, worker, sent, store } = pilot(t, {
    interpret: async () => { modelCalls++; return null; },
  }, { clock: () => time, debounceMs: 4000 });
  const button = (id) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id } } });
  await request(webhook, payload([
    event('Hola', 'wamid.other', { from_user_id: 'CO.USER2' }),
    event('', 'wamid.slots', button('citas_disponibilidad')),
  ]));
  await worker.run();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].recipient, 'CO.USER1');
  assert.match(sent[0].text.body, /¿Para qué día\?/);
  await request(webhook, payload([event('', 'wamid.human', button('citas_recepcion'))]));
  await worker.run();
  assert.equal(store.getContact(2).mode, 'waiting');
  assert.equal(modelCalls, 0);
  time += 4000;
  await worker.run();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].recipient, 'CO.USER2');
});

test('consulta precio efectivo y agenda en la fecha local con contexto entre mensajes', async (t) => {
  const { webhook, worker, sent, backendCalls } = pilot(t);
  await request(webhook, payload([event('¿Cuánto cuesta manicure?')]));
  await worker.run();
  assert.match(sent[0].text.body, /\$50\.000.*45 min.*\$15\.000/);
  assert.doesNotMatch(sent[0].text.body, /\$45\.000/);
  await request(webhook, payload([event('¿Hay cupo mañana en la tarde en Centro?', 'wamid.in2')]));
  await worker.run();
  const message = sent[1].text.body;
  assert.match(message, /domingo 29 de noviembre de 2026/);
  assert.match(message, /15:00 · Ana Ruiz · Centro · \$50\.000/);
  assert.doesNotMatch(message, /09:00/);
  assert.match(message, /https:\/\/salon.example\/reservar/);
  assert.equal(backendCalls.at(-1).searchParams.get('date'), '2026-11-29');
  assert.equal(backendCalls.at(-1).searchParams.get('branchId'), '20');
  assert.equal(backendCalls.at(-1).pathname, '/api/v1/public/tenants/salon-demo/availability');
  await request(webhook, payload([event('¿Y el 2026-02-30?', 'wamid.in3')]));
  await worker.run();
  assert.match(sent[2].text.body, /¿Para qué día\?/);
});

test('WhatsApp usa texto libre para consultar y pedir el cupo exacto', async (t) => {
  const { webhook, worker, sent, backendCalls } = pilot(t);
  await request(webhook, payload([event('quiero agendar manicure mañana')]));
  await worker.run();
  assert.equal(sent[0].type, 'text');
  assert.match(sent[0].text.body, /09:00[\s\S]*15:00/);
  assert.equal(sent[0].interactive, undefined);
  await request(webhook, payload([event('Me queda bien el de las tres de la tarde con Ana', 'wamid.hora1')]));
  await worker.run();
  assert.equal(sent[1].type, 'text');
  assert.match(sent[1].text.body, /15:00 · Ana Ruiz[\s\S]*pendiente de confirmación/);
  assert.doesNotMatch(sent[1].text.body, /09:00/);
  const query = backendCalls.at(-1).searchParams;
  assert.deepEqual(Object.fromEntries(query), { serviceId: '12', date: '2026-11-29', professionalId: '18' });
});

test('aclara qué corte quiere el cliente y conserva la reserva hasta que elija servicio y fecha', async () => {
  const agenda = [];
  const backend = {
    catalog: async () => ({
      categories: [{ services: [
        { ...service, name: 'Corte clásico' },
        { ...service, id: '13', name: 'Corte + barba' },
      ] }],
    }),
    availability: async (query) => {
      agenda.push(query);
      return {
        timezone: 'America/Bogota',
        professionals: [{ professionalId: '18', name: 'Ana Ruiz', slots: [
          { localTime: '09:00', branchId: '20' }, { localTime: '15:00', branchId: '20' },
        ] }],
      };
    },
  };
  const bot = createAssistant({ backend, timezone: 'America/Bogota', knowledge });
  const time = new Date(now);
  const cut = await bot.respond('quiero un corte', {}, time);
  assert.match(cut.text, /Corte clásico/);
  assert.match(cut.text, /Corte \+ barba/);
  assert.equal(cut.handoff, undefined);
  const reserve = await bot.respond('quiero una reserva', cut.context, time);
  assert.match(reserve.text, /¿Para qué servicio quieres reservar\?/);
  assert.equal(reserve.context.pending, 'booking');
  const catalog = await bot.respond('servicios', reserve.context, time);
  const select = await bot.respond('Corte clásico', catalog.context, time);
  assert.match(select.text, /¿Para qué día\?/);
  assert.equal(agenda.length, 0);
  const slots = await bot.respond('mañana en la tarde', select.context, time);
  assert.match(slots.text, /15:00/);
  assert.doesNotMatch(slots.text, /09:00/);
  assert.equal(agenda[0].serviceId, '12');

  const dateFirst = await bot.respond('Quiero un corte mañana en la tarde', {}, time);
  const otherCut = await bot.respond('Corte + barba', dateFirst.context, time);
  assert.match(otherCut.text, /15:00/);
  assert.doesNotMatch(otherCut.text, /09:00/);
  assert.equal(agenda[1].serviceId, '13');
});

test('otro no transfiere a recepción y conserva la reserva después de mostrar todos los servicios', async (t) => {
  const { assistant, backendCalls } = pilot(t);
  const time = new Date(now);
  const booking = await assistant.respond('quiero reservar', {}, time);
  const catalog = await assistant.respond('servicios', booking.context, time);
  const more = await assistant.respond('otro', catalog.context, time);
  assert.equal(more.text, 'Por ahora solo ofrecemos Manicure.');
  assert.equal(more.handoff, undefined);

  const stillBooking = await assistant.respond('quiero reservar', more.context, time);
  assert.match(stillBooking.text, /¿Para qué servicio quieres reservar\?/);
  assert.match(stillBooking.text, /Manicure/);
  const select = await assistant.respond('Manicure', stillBooking.context, time);
  assert.match(select.text, /¿Para qué día\?/);
  assert.equal(select.context.pending, 'booking');
  assert.ok(backendCalls.every((url) => url.pathname.endsWith('/services')));
});

test('más opciones muestra la siguiente página del catálogo', async () => {
  const services = Array.from({ length: 11 }, (_, index) => ({
    ...service, id: String(index + 1), name: `Servicio ${index + 1}`,
  }));
  const assistant = createAssistant({
    backend: { catalog: async () => ({ categories: [{ services }] }) }, timezone: 'America/Bogota',
  });
  const time = new Date(now);
  const first = await assistant.respond('servicios', {}, time);
  assert.match(first.text, /Servicio 10/);
  assert.doesNotMatch(first.text, /Servicio 11/);
  const next = await assistant.respond('otra opción', first.context, time);
  assert.match(next.text, /Más servicios disponibles\n• Servicio 11/);
  assert.doesNotMatch(next.text, /Servicio 10/);
  const end = await assistant.respond('más opciones', next.context, time);
  assert.match(end.text, /Ya te mostré todos los servicios disponibles/);
  assert.equal(end.handoff, undefined);
});

test('salir cierra la demo incluso después de pasar a recepción', () => {
  const demo = fileURLToPath(new URL('../src/demo.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [demo], {
    input: 'hablar con recepción\nsalir\nservicios\n',
    encoding: 'utf8',
    timeout: 5_000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Pasé tu consulta a recepción/);
  assert.doesNotMatch(run.stdout, /Recepción pendiente|Servicios disponibles/);
});

test('FAQ publicado y transferencia a recepción con pausa, respuesta y reanudación', async (t) => {
  const { webhook, worker, store, sent, backendCalls } = pilot(t);
  await request(webhook, payload([event('¿Cuál es la dirección?')]));
  await worker.run();
  assert.match(sent[0].text.body, /sede Centro/);
  assert.equal(backendCalls.length, 0);
  await request(webhook, payload([event('Quiero cambiar mi cita', 'wamid.in2')]));
  await worker.run();
  assert.equal(store.getContact(1).mode, 'waiting');
  assert.match(sent[1].text.body, /recepción/);
  store.take(1, 'María');
  await request(webhook, payload([event('Mañana, por favor', 'wamid.in3')]));
  await worker.run();
  assert.equal(sent.length, 2);
  store.reply(1, 'Con gusto te ayudo con tu solicitud.', now);
  assert.throws(() => store.resume(1), /pendientes de envío/);
  await worker.run();
  store.resume(1);
  await request(webhook, payload([event('Hola', 'wamid.in4')], [{ id: 'wamid.out3', status: 'read' }, { id: 'wamid.out3', status: 'sent' }]));
  await worker.run();
  assert.equal(store.history(1).find(({ source }) => source === 'operator').delivery, 'read');
  assert.equal(sent.length, 4);
  assert.equal(store.getContact(1).mode, 'bot');
});

test('la toma humana durante una consulta cancela la respuesta que todavía se preparaba', async (t) => {
  const { webhook, store, sent } = pilot(t);
  let entered, release;
  const started = new Promise((resolve) => { entered = resolve; });
  const pending = new Promise((resolve) => { release = resolve; });
  const worker = createWorker({
    store, now: () => now, debounceMs: 0, send: (message) => sent.push(message),
    assistant: { respond: () => { entered(); return pending; } },
  });
  await request(webhook, payload([event('¿Tienen cupos?')]));
  const run = worker.run();
  await started;
  store.take(1, 'Recepción');
  release({ text: 'Texto calculado antes del pase', context: {} });
  await run;
  assert.equal(sent.length, 0);
  assert.equal(store.history(1).length, 1);
});

test('conserva la pausa al vincular teléfono y BSUID y expira salidas fuera de ventana', async (t) => {
  const { webhook, worker, store, sent } = pilot(t);
  const phone = '573001234567';
  await request(webhook, payload([event('Persona real', 'wamid.in1', { from: phone, from_user_id: undefined })]));
  await worker.run();
  assert.equal(sent[0].to, phone);
  await request(webhook, payload([event('Hola', 'wamid.in2', { from: phone }), event('Hola', 'wamid.in3', { from: phone, from_user_id: undefined })]));
  await worker.run();
  assert.equal(store.listContacts().length, 1);
  assert.equal(store.getContact(1).bsuid, 'CO.USER1');
  assert.equal(sent.length, 1);
  store.take(1, 'Recepción');
  store.reply(1, 'Hola', now);
  const later = now + SERVICE_WINDOW_MS;
  assert.throws(() => store.reply(1, 'Hola de nuevo', later), /ventana de atención/);
  const lateWorker = createWorker({ store, now: () => later, send: (message) => sent.push(message) });
  await lateWorker.run();
  assert.equal(sent.length, 1);
  assert.equal(store.history(1).at(-1).state, 'expired');
});

test('persiste en disco y conserva un envío incierto al reiniciar', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'chatbot-citas-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const options = { ...scope, path: join(directory, 'pilot.sqlite') };
  const first = openStore(options);
  first.ingest({ messages: [{ id: 'wamid.1', bsuid: 'CO.USER1', phone: null, timestamp: now, text: 'Hola' }], statuses: [] });
  const inbound = first.next();
  first.finishInbound([inbound], first.getContact(1), { text: 'Hola', context: {} }, now);
  first.claimOutbound(first.next(), now);
  first.close();
  const previous = new DatabaseSync(options.path);
  previous.exec('DROP INDEX pending_by_contact; ALTER TABLE messages DROP COLUMN received_at; ALTER TABLE messages DROP COLUMN interaction');
  previous.close();
  assert.throws(() => openStore({ ...options, tenantSlug: 'otro-negocio' }), /otro negocio/);
  const reopened = openStore(options);
  t.after(reopened.close);
  reopened.recover();
  assert.deepEqual(reopened.history(1).map(({ state }) => state), ['done', 'uncertain']);
  assert.equal(reopened.next(), undefined);
});

test('el modelo interpreta y el catálogo controla los datos que se pueden usar', async (t) => {
  const interpret = createInterpreter({ url: 'https://modelo.example/v1/chat/completions', model: 'mock', key: 'fake' }, async (_, init) => {
    const request = JSON.parse(init.body);
    assert.doesNotMatch(request.messages[1].content, /persona@example\.test|573001234567/);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ intent: 'price', service: 'Servicio inventado', price: '1' }) } }] });
  });
  const { assistant } = pilot(t, { interpret });
  const result = await assistant.respond('cuánto vale el manicu persona@example.test 573001234567', {}, new Date(now));
  assert.match(result.text, /¿Para qué servicio\?/);
});

test('la función del modelo usa el catálogo y la agenda para verificar los cupos', async (t) => {
  let functionName = 'interpretar_consulta';
  const interpret = createInterpreter({ url: 'https://modelo.example/v1/chat/completions', model: 'mock', key: 'fake', format: 'tools' }, async (_, init) => {
    const request = JSON.parse(init.body);
    assert.equal(request.tools.length, 1);
    assert.equal(request.tools[0].function.name, 'interpretar_consulta');
    assert.equal(request.tool_choice.function.name, 'interpretar_consulta');
    assert.equal(request.response_format, undefined);
    const call = {
      type: 'function',
      function: {
        name: functionName,
        arguments: JSON.stringify({ intent: 'availability', service: 'Manicure', date: '2026-11-30', part: 'afternoon', slot: '17:00' }),
      },
    };
    return Response.json({ choices: [{ message: { tool_calls: [call] } }] });
  });
  const { assistant, backendCalls } = pilot(t, { interpret });
  const query = '¿Me hacen las uñas cuando termine de trabajar?';
  const result = await assistant.respond(query, {}, new Date(now));
  assert.match(result.text, /Cupos para Manicure el lunes 30 de noviembre de 2026/);
  assert.match(result.text, /15:00/);
  assert.doesNotMatch(result.text, /17:00|09:00/);
  assert.equal(backendCalls[1].searchParams.get('serviceId'), '12');
  assert.equal(backendCalls[1].searchParams.get('date'), '2026-11-30');

  functionName = 'reservar_cita';
  const rejected = await assistant.respond(query, {}, new Date(now));
  assert.match(rejected.text, /¿Me cuentas un poco más/);
  assert.equal(backendCalls.length, 3);
});
