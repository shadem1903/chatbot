import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAssistant } from '../src/assistant.mjs';
import { createInterpreter } from '../src/interpret.mjs';

const now = new Date('2026-11-30T15:00:00Z');
const timezone = 'America/Bogota';
const professional = { id: '10', name: 'Ana Ruiz', priceFormatted: '$30.000', durationMinutes: 30 };
const services = ['Corte clásico', 'Corte + barba', 'Manicure', 'Coloración'].map((name, index) => ({
  name, id: String(index + 1), priceFormatted: '$35.000', professionals: [professional],
}));
const knowledge = {
  branches: { 20: 'Sede Centro' },
  articles: [{ aliases: ['dirección', 'dónde quedan', 'ubicación', 'cómo llego', 'en qué calle', 'dónde están ubicados'], answer: 'La sede Centro queda en la Calle 10.' }],
};

function scenario(extra = {}) {
  const calls = [];
  const backend = {
    catalog: async () => ({ categories: [{ services }] }),
    availability: async (query) => {
      calls.push(query);
      return {
        timezone,
        professionals: [{
          professionalId: '10', name: professional.name,
          slots: ['09:00', '09:30', '10:00', '11:00', '12:00', '15:00', '15:30', '16:00', '18:15'].map((localTime) => ({ localTime, branchId: '20' })),
        }],
      };
    },
  };
  const assistant = createAssistant({ timezone, backend, knowledge, bookingUrl: 'https://negocio.example/reservar', ...extra });
  let context = {};
  return {
    calls,
    async say(text, options) {
      const result = await assistant.respond(text, context, now, options);
      context = result.context;
      return result;
    },
  };
}

function variants(group, messages, verify) {
  for (const text of messages) {
    test(`${group} · ${text}`, async () => verify(scenario(), text));
  }
}

variants('saludo', [
  'Hola', 'HOLAAA', 'Buenas', 'Buen día', 'Buen dia 👋', 'qué más',
  'qué tal', 'Holi', 'Hey', 'buenas tardes', 'muy buenas', '👋',
], async ({ say }, text) => {
  const response = await say(text);
  assert.equal(response.interaction, 'menu');
  assert.equal(response.handoff, undefined);
});

variants('precio efectivo', [
  '¿Cuánto cuesta el corte clásico?', 'CUANTO CUESTA EL CORTE CLASICO',
  'cuánto sale el corte clásico', 'en cuánto queda el corte clásico',
  '¿Qué precio tiene Corte clásico?', 'tarifa de corte clásico',
  'me pasa el valor de corte clásico', 'cuanto cobran por un corte clásico',
  'a cómo el clásico', 'precio del clásico', 'corte clásico precio 👍', 'cuanto cuesta un corte clasico porfa',
], async ({ say, calls }, text) => {
  const response = await say(text);
  assert.match(response.text, /Corte clásico.*30\.000/);
  assert.doesNotMatch(response.text, /35\.000/);
  assert.equal(response.handoff, undefined);
  assert.equal(calls.length, 0);
});

variants('catálogo', [
  'servicios', 'SERVICIOS 👀', 'catálogo', 'menú', 'Qué ofrecen',
  '¿Qué hacen?', '¿Qué manejan?', '¿Qué puedo reservar?', '¿Me muestras el catálogo?',
  '¿Qué tienen para hacerme?', 'ver lista de servicios', 'muéstrame lo que ofrecen',
], async ({ say, calls }, text) => {
  const response = await say(text);
  assert.match(response.text, /Servicios disponibles/);
  assert.match(response.text, /Corte clásico/);
  assert.match(response.text, /Manicure/);
  assert.equal(response.handoff, undefined);
  assert.equal(calls.length, 0);
});

variants('pedir reserva sin servicio', [
  'quiero reservar', 'quiero una reserva', 'necesito agendar', 'puedo sacar una cita',
  'quisiera apartar un turno', 'me agendas por favor', 'agéndame', 'quiero sacar turno',
  'me gustaría una cita', 'dame una cita', 'me puedes dar un turno', 'quiero agendar por fa',
], async ({ say, calls }, text) => {
  const response = await say(text);
  assert.match(response.text, /¿Para qué servicio quieres reservar\?/);
  assert.equal(response.context.pending, 'booking');
  assert.equal(response.handoff, undefined);
  assert.equal(calls.length, 0);
});

variants('disponibilidad mañana', [
  '¿Hay cupos para corte clásico mañana?', 'para corte clásico, qué horario hay mañana',
  'para mañana un corte clásico', 'MAÑANA corte CLASICO 👋',
  'hay algo libre mañana para el clásico', 'algún turno para corte clásico mañana',
  'tienen espacio para el clásico mañana', 'corte clásico 01/12', 'corte clásico el 1/12/2026',
  'corte clásico el 1 de diciembre', 'corte clásico 2026-12-01', 'el martes un corte clásico',
], async ({ say, calls }, text) => {
  const response = await say(text);
  assert.match(response.text, /Cupos para Corte clásico el 2026-12-01/);
  assert.equal(response.handoff, undefined);
  assert.deepEqual(calls.map(({ serviceId, date }) => [serviceId, date]), [['1', '2026-12-01']]);
});

variants('aclarar corte ambiguo', [
  'quiero un corte', 'un corte porfa', '¿Qué cortes tienen?', 'cuánto cuesta el corte',
  'para un corte mañana', 'quiero un corte de pelo', 'corte', 'corte por favor',
  'dame opciones de corte', 'quiero agendar un corte', 'precio de un corte', 'un corte para hoy',
], async ({ say, calls }, text) => {
  const response = await say(text);
  assert.match(response.text, /Corte clásico/);
  assert.match(response.text, /Corte \+ barba/);
  assert.doesNotMatch(response.text, /•.*Manicure|Cupos para Corte/);
  assert.equal(response.handoff, undefined);
  assert.equal(calls.length, 0);
});

variants('otro después del catálogo', [
  'otro', 'otra', 'otros', 'otra opción', 'otras opciones', 'más',
  'ver más', 'más opciones', 'tienen otros servicios', 'hay otro',
  'hay algo más', 'tienes alguna otra opción',
  '¿Qué otra cosa tienes?', '¿Qué otras opciones manejan?', '¿Hay algo diferente?',
  '¿Tienes algo distinto?', 'Muéstrame otras alternativas', 'No, ¿qué otra cosa hay?',
], async ({ say, calls }, text) => {
  await say('quiero reservar');
  await say('servicios');
  const response = await say(text);
  assert.match(response.text, /todos los servicios disponibles/);
  assert.equal(response.context.pending, 'booking');
  assert.equal(response.handoff, undefined);
  assert.equal(calls.length, 0);
});

variants('agradecer cierra la consulta pendiente', [
  'Gracias', 'Listo, muchas gracias', 'Perfecto, gracias', 'Mil gracias',
  'Gracias por la ayuda', '¡Muchas gracias por la información! 😊',
], async ({ say, calls }, text) => {
  await say('quiero reservar mañana en la tarde');
  await say('servicios');
  const result = await say(text);
  assert.match(result.text, /¡Con gusto!/);
  assert.deepEqual(result.context, {});
  assert.equal(result.handoff, undefined);
  assert.equal(calls.length, 0);
});

variants('rechazar cierra la consulta pendiente', [
  'no', 'Nop', 'No, gracias', 'Por ahora no', 'no quiero servicio',
  'No necesito ningún servicio', 'No quiero reservar', 'No deseo cita por ahora',
  'No quiero nada, gracias', 'Mejor en otro momento',
], async ({ say, calls }, text) => {
  await say('quiero reservar mañana');
  const result = await say(text);
  assert.match(result.text, /Entendido/);
  assert.deepEqual(result.context, {});
  assert.equal(result.handoff, undefined);
  assert.equal(calls.length, 0);
});

test('con un solo servicio, se puede agradecer, rechazar y volver a preguntar por alternativas', async () => {
  let catalogRequests = 0;
  const { say } = scenario({
    backend: {
      catalog: async () => {
        catalogRequests++;
        return { currency: 'COP', categories: [{ services: services.slice(0, 1) }] };
      },
      availability: async () => { throw new Error('No se pidieron cupos'); },
    },
  });
  assert.match((await say('hola')).text, /asistente de citas/);
  assert.match((await say('que servicios tienes')).text, /Corte clásico/);
  assert.equal((await say('quiero otro')).text, 'Por ahora solo ofrecemos Corte clásico.');
  for (const text of ['listo muchas gracias', 'no quiero servicio', 'no']) {
    const response = await say(text);
    assert.equal(response.handoff, undefined);
    assert.deepEqual(response.context, {});
  }
  assert.equal(catalogRequests, 2);
  assert.equal((await say('que otra cosa tienes')).text, 'Por ahora solo ofrecemos Corte clásico.');
});

test('un agradecimiento seguido por una nueva pregunta conserva esa pregunta', async () => {
  const { say } = scenario();
  await say('servicios');
  const price = await say('Gracias, ¿cuánto cuesta Manicure?');
  assert.match(price.text, /Manicure.*30\.000/);
  const options = await say('Gracias, ¿qué otra cosa tienes?');
  assert.match(options.text, /Servicios disponibles/);
});

test('una respuesta que no elige un servicio obtiene una aclaración diferente', async () => {
  const { say } = scenario();
  await say('quiero reservar mañana');
  await say('servicios');
  const result = await say('mmm qué raro');
  assert.match(result.text, /¿Quieres consultar un precio/);
  assert.equal(result.handoff, undefined);
  assert.equal(result.context.pending, 'booking');
  assert.match((await say('2')).text, /Cupos para Corte \+ barba el 2026-12-01/);
});

test('una selección ambigua conserva la intención de reservar', async () => {
  const { say } = scenario();
  await say('quiero reservar mañana');
  assert.match((await say('corte')).text, /¿Para qué servicio quieres reservar/);
  assert.match((await say('2')).text, /Cupos para Corte \+ barba el 2026-12-01/);
});

variants('recepción y cita existente', [
  'hablar con recepción', 'Quiero hablar con alguien', 'Pásame a recepción',
  'Me comunicas con alguien', 'Quiero hablar con alguien del equipo', 'atención humana',
  'un operador porfa', 'me gustaría chatear con un agente', '¿A qué hora es mi cita?',
  'cancélame la cita', 'quiero cambiar una cita', 'mueve mi reserva',
], async ({ say, calls }, text) => {
  const response = await say(text);
  assert.ok(response.handoff);
  assert.match(response.text, /recepción/);
  assert.equal(calls.length, 0);
});

variants('pregunta frecuente publicada', [
  '¿Cuál es la dirección?', 'donde quedan?', 'dónde quedan ustedes', 'ubicación',
  '¿Cómo llego?', 'COMO LLEGO A LA SEDE', 'en qué calle están', '¿Dónde están ubicados?',
  'Me pasas la dirección porfa', 'ubicacion de la sede', 'direccion 📍', 'por fa cómo llego',
], async ({ say, calls }, text) => {
  assert.equal((await say(text)).text, knowledge.articles[0].answer);
  assert.equal(calls.length, 0);
});

variants('hora exacta', [
  'corte clásico mañana a las 3 pm', 'corte clásico mañana a las 3 p. m.',
  'corte clásico mañana a las 15:00', 'corte clásico mañana a las 3 de la tarde',
  '15:00 para corte clásico mañana', 'mañana corte clásico a las tres de la tarde',
], async ({ say }, text) => {
  const response = await say(text);
  assert.match(response.text, /•.*15:00/);
  assert.equal(response.text.match(/^•/gm)?.length, 1);
});

for (const [choice, id] of [['1', '1'], ['la segunda', '2'], ['opción 2', '2'], ['el primero', '1']]) {
  test(`elegir ${choice} mantiene el día y la franja de la reserva`, async () => {
    const { say, calls } = scenario();
    await say('quiero un corte mañana en la tarde');
    const response = await say(choice);
    assert.match(response.text, /Cupos para .+ el 2026-12-01/);
    assert.match(response.text, /15:00/);
    assert.doesNotMatch(response.text, /09:00/);
    assert.equal(calls[0].serviceId, id);
  });
}

for (const text of ['otro día', 'otra fecha', 'me sirve un día distinto']) {
  test(`${text} solicita una nueva fecha y mantiene el servicio`, async () => {
    const { say, calls } = scenario();
    await say('Corte clásico mañana en la tarde');
    const change = await say(text);
    assert.match(change.text, /¿Para qué día\?/);
    assert.equal(change.context.serviceId, '1');
    assert.equal(change.handoff, undefined);
    assert.equal(calls.length, 1);
    await say('pasado mañana');
    assert.equal(calls[1].date, '2026-12-02');
  });
}

for (const text of ['otra hora', 'otro horario', 'más cupos']) {
  test(`${text} muestra cupos distintos para el mismo servicio y fecha`, async () => {
    const { say, calls } = scenario();
    const initial = await say('Corte clásico mañana');
    const next = await say(text);
    const lines = (value) => value.split('\n').filter((line) => line.startsWith('•'));
    assert.ok(lines(next.text).length > 0);
    assert.ok(lines(next.text).every((line) => !lines(initial.text).includes(line)));
    assert.deepEqual(calls.map(({ date, serviceId }) => [date, serviceId]), [['2026-12-01', '1'], ['2026-12-01', '1']]);
  });
}

test('pide una aclaración y luego retoma la consulta sin una transferencia', async () => {
  const { say } = scenario();
  const first = await say('mm nop');
  assert.match(first.text, /servicio|recepción/);
  assert.equal(first.handoff, undefined);
  const second = await say('quiero reservar');
  assert.equal(second.context.pending, 'booking');
});

test('una petición ambigua de fecha no reutiliza el día anterior', async () => {
  const { say, calls } = scenario();
  await say('Corte clásico mañana');
  assert.match((await say('31/11')).text, /¿Para qué día\?/);
  assert.equal(calls.length, 1);
});

test('una negación de recepción conserva la petición de catálogo', async () => {
  const { say } = scenario();
  const result = await say('no quiero hablar con recepción, solo quiero ver servicios');
  assert.match(result.text, /Servicios disponibles/);
  assert.equal(result.handoff, undefined);
});

test('los cupos agotados explican la situación y conservan la posibilidad de cambiar de fecha', async () => {
  const backend = {
    catalog: async () => ({ categories: [{ services }] }),
    availability: async () => ({ timezone, professionals: [] }),
  };
  const { say } = scenario({ backend });
  const result = await say('Corte clásico mañana');
  assert.match(result.text, /No encontré cupos/);
  assert.doesNotMatch(result.text, /^•/m);
  assert.match((await say('otro día')).text, /¿Para qué día\?/);
});

test('el LLM recibe el contexto mínimo y el precio se calcula con el catálogo', async () => {
  const interpret = createInterpreter({ url: 'https://modelo.example/chat', key: 'demo', model: 'demo' }, async (_, init) => {
    const request = JSON.parse(init.body);
    const input = JSON.parse(request.messages[1].content);
    assert.equal(input.today, '2026-11-30');
    assert.equal(input.pending, 'booking');
    assert.ok(input.serviceNames.includes('Manicure'));
    assert.match(input.message, /\[correo\]/);
    assert.match(input.message, /\[número\]/);
    assert.doesNotMatch(input.message, /nombre@example\.test|300\) 123-4567/);
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      intent: 'price', service: 'Manicure', price: '123.456',
    }) } }] });
  });
  const { say, calls } = scenario({ interpret });
  await say('quiero reservar', { shortcut: true });
  const result = await say('Quisiera saber cuánto me cobran por arreglarme las uñas. nombre@example.test +57 (300) 123-4567');
  assert.match(result.text, /Manicure.*30\.000/);
  assert.doesNotMatch(result.text, /123\.456/);
  assert.equal(calls.length, 0);
});

for (const [name, fakeFetch] of [
  ['HTTP 503', async () => new Response(null, { status: 503 })],
  ['respuesta sin JSON del modelo', async () => Response.json({ choices: [{ message: { content: 'texto libre' } }] })],
  ['intención ajena al esquema', async () => Response.json({ choices: [{ message: { content: '{"intent":"otro","service":"Manicure"}' } }] })],
  ['fallo de conexión', async () => { throw new Error('Modelo inaccesible'); }],
]) {
  test(`el fallo de IA ${name} permite continuar con reglas locales`, async () => {
    const interpret = createInterpreter({ url: 'https://modelo.example/chat', key: 'demo', model: 'demo' }, fakeFetch);
    const { say } = scenario({ interpret });
    const first = await say('me gustaría arreglarme las uñas');
    assert.equal(first.handoff, undefined);
    assert.match(first.text, /consultar un precio|buscar cupos/);
    assert.match((await say('precio Manicure')).text, /Manicure.*30\.000/);
  });
}

test('un servicio propuesto por el LLM fuera del catálogo requiere aclaración', async () => {
  const { say, calls } = scenario({ interpret: async () => ({ intent: 'booking', service: 'Servicio inventado', date: '2026-12-01' }) });
  const result = await say('quiero un tratamiento distinto');
  assert.match(result.text, /¿Para qué servicio quieres reservar\?/);
  assert.doesNotMatch(result.text, /Servicio inventado|Cita confirmada/);
  assert.equal(calls.length, 0);
});

test('una hora inválida requiere aclaración y una hora válida consulta únicamente los cupos de esa hora', async () => {
  const { say, calls } = scenario();
  const invalid = await say('Corte clásico mañana a las 24:00');
  assert.match(invalid.text, /¿A qué hora\?/);
  assert.equal(calls.length, 0);
  const found = await say('15:30');
  assert.match(found.text, /•.*15:30/);
  assert.equal(found.text.match(/^•/gm)?.length, 1);
});

test('se puede cambiar de servicio manteniendo la fecha de una consulta de reserva', async () => {
  const { say, calls } = scenario();
  await say('quiero reservar corte clásico mañana');
  const change = await say('mejor Manicure');
  assert.match(change.text, /Cupos para Manicure el 2026-12-01/);
  assert.deepEqual(calls.map(({ serviceId, date }) => [serviceId, date]), [
    ['1', '2026-12-01'], ['3', '2026-12-01'],
  ]);
});
