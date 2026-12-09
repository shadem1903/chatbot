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

function scenario(extra = {}, listedServices = services) {
  const calls = [];
  const backend = {
    catalog: async () => ({ categories: [{ services: listedServices }] }),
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
  'Buenas noches parce', 'aló', 'qué hubo', 'quiubo', 'saludos', 'ey', 'Buen díaaa',
  'Buenas noches, ¿me puedes ayudar?', '¿Quién habla?',
], async ({ say }, text) => {
  const response = await say(text);
  assert.match(response.text, /¡Hola!.*¿En qué te puedo ayudar\?/);
  assert.equal(response.interaction, undefined);
  assert.equal(response.handoff, undefined);
});

variants('saludo de cortesía', [
  'como estas', '¿Cómo estás tú?', 'Hola, ¿cómo estás?', '¿Cómo te va?',
  'Buenas, ¿cómo va todo?', '¿Qué tal estás?', '¿Cómo están hoy?',
], async ({ say, calls }, text) => {
  await say('quiero reservar');
  const result = await say(text);
  assert.match(result.text, /¡Bien, gracias!/);
  assert.equal(result.context.pending, 'booking');
  assert.equal(result.handoff, undefined);
  assert.equal(calls.length, 0);
});

variants('precio efectivo', [
  '¿Cuánto cuesta el corte clásico?', 'CUANTO CUESTA EL CORTE CLASICO',
  'cuánto sale el corte clásico', 'en cuánto queda el corte clásico',
  '¿Qué precio tiene Corte clásico?', 'tarifa de corte clásico',
  'me pasa el valor de corte clásico', 'cuanto cobran por un corte clásico',
  'a cómo el clásico', 'precio del clásico', 'corte clásico precio 👍', 'cuanto cuesta un corte clasico porfa',
  '¿Qué tarifas manejan para el corte clásico?', 'lista de precios del corte clásico',
  'Hola, ¿cómo estás? ¿Cuánto cuesta el corte clásico?',
], async ({ say, calls }, text) => {
  const response = await say(text);
  assert.match(response.text, /Corte clásico.*30\.000/);
  assert.doesNotMatch(response.text, /35\.000/);
  assert.equal(response.handoff, undefined);
  assert.equal(calls.length, 0);
});

variants('precios de todo el catálogo', [
  'solo quiero saber precios que manejas con los servicios que tengas',
  'quiero saber los valores de todos los servicios y cada uno',
  '¿Cuánto cuestan sus servicios?', '¿Cuánto cuesta cada servicio?', '¿Qué precios manejas?',
  '¿Cuáles son sus tarifas?', 'dime los precios', 'precios porfa', 'tarifario',
  'Muéstrame la lista de precios', 'costos de los servicios', 'valor de cada uno',
], async ({ say, calls }, text) => {
  await say('quiero un precio');
  const result = await say(text);
  assert.match(result.text, /^Precios de los servicios/);
  const lines = result.text.split('\n').filter((line) => line.startsWith('•'));
  assert.equal(lines.length, services.length);
  services.forEach(({ name }, index) => assert.ok(lines[index].includes(`${name} · $30.000`)));
  assert.doesNotMatch(result.text, /35\.000|¿Para qué servicio\?/);
  assert.equal(result.handoff, undefined);
  assert.equal(calls.length, 0);
});

test('el diálogo distingue pedir un precio, ver los nombres y pedir los valores de todos', async () => {
  const { say } = scenario({
    backend: {
      catalog: async () => ({ currency: 'COP', categories: [{ services: services.slice(0, 1) }] }),
      availability: async () => { throw new Error('No se pidieron cupos'); },
    },
  });
  assert.match((await say('hola')).text, /¿En qué te puedo ayudar\?/);
  assert.match((await say('como estas')).text, /¡Bien, gracias!/);
  assert.match((await say('quiero un precio')).text, /¿Para qué servicio\?/);
  assert.match((await say('solo quiero saber precios que manejas con los servicios que tengas')).text, /Corte clásico · \$30\.000/);
  const names = await say('quiero saber todos los servicios');
  assert.match(names.text, /^Servicios disponibles/);
  assert.doesNotMatch(names.text, /\$30\.000/);
  assert.match((await say('quiero saber los valores de todos los servicios y cada uno')).text, /Corte clásico · \$30\.000/);
});

test('la lista de precios usa las tarifas efectivas e indica cuando falta un precio', async () => {
  const priced = [
    { ...services[0], professionals: [professional, { ...professional, id: '11', priceFormatted: '$32.000' }] },
    { ...services[2], professionals: [] },
    { id: '5', name: 'Peinado', professionals: [] },
  ];
  const { say } = scenario({
    backend: {
      catalog: async () => ({ currency: 'COP', categories: [{ services: priced }] }),
      availability: async () => { throw new Error('No se pidieron cupos'); },
    },
  });
  const result = await say('lista de precios');
  assert.match(result.text, /Corte clásico · tarifas según profesional \(\$30\.000 \/ \$32\.000\)/);
  assert.match(result.text, /Manicure · \$35\.000/);
  assert.match(result.text, /Peinado · precio por consultar/);
});

test('un catálogo largo conserva precios al avanzar sin saltar servicios', async () => {
  const priced = Array.from({ length: 12 }, (_, index) => ({
    id: String(index + 1), name: `Servicio ${index + 1} ${'x'.repeat(160)}`,
    professionals: [professional, { ...professional, id: '11', priceFormatted: '$32.000' }],
  }));
  const { say } = scenario({
    backend: {
      catalog: async () => ({ currency: 'COP', categories: [{ services: priced }] }),
      availability: async () => { throw new Error('No se pidieron cupos'); },
    },
  });
  await say('servicios');
  const first = await say('más precios');
  const lines = (text) => text.split('\n').filter((line) => line.startsWith('•'));
  const count = lines(first.text).length;
  assert.ok(count > 0 && count < 10);
  assert.match(first.text, /• Servicio 1 /);
  assert.match(first.text, /El catálogo tiene más servicios/);
  assert.ok(first.text.length <= 2000);
  const second = await say('más');
  assert.match(second.text, /^Más precios de servicios/);
  assert.ok(second.text.includes(`• Servicio ${count + 1} `));
  assert.ok([...lines(first.text), ...lines(second.text)].every((line) => line.includes('$30.000')));
  assert.equal(count + lines(second.text).length, priced.length);
  assert.match((await say('más precios')).text, /todos los precios/);
});

variants('catálogo', [
  'servicios', 'SERVICIOS 👀', 'catálogo', 'menú', 'Qué ofrecen',
  '¿Qué hacen?', '¿Qué manejan?', '¿Qué manejas?', '¿Qué puedo reservar?', '¿Me muestras el catálogo?',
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
  assert.match(response.text, /Cupos para Corte clásico el martes 1 de diciembre de 2026/);
  assert.equal(response.handoff, undefined);
  assert.deepEqual(calls.map(({ serviceId, date }) => [serviceId, date]), [['1', '2026-12-01']]);
});

test('consulta agenda hoy, mañana y el jueves sin volver a preguntar por el único servicio', async () => {
  const { say, calls } = scenario({ bookingUrl: undefined }, services.slice(0, 1));
  assert.match((await say('que servicios tienes')).text, /Corte clásico/);
  for (const [input, label] of [
    ['tienes agenda para hoy', 'lunes 30 de noviembre de 2026'],
    ['tienes agenda para hoy ', 'lunes 30 de noviembre de 2026'],
    ['para mañana', 'martes 1 de diciembre de 2026'],
    ['para el jueves', 'jueves 3 de diciembre de 2026'],
  ]) {
    const result = await say(input);
    assert.ok(result.text.includes(`Cupos para Corte clásico el ${label}`));
    assert.doesNotMatch(result.text, /reservar|confirmar la cita|¿Para qué servicio/);
    assert.equal(result.context.pending, 'availability');
  }
  const last = await say('no quiero recervar solo quiero saber');
  assert.match(last.text, /Te puedo mostrar los horarios disponibles/);
  assert.equal(last.handoff, undefined);
  assert.equal(last.context.pending, 'availability');
  assert.deepEqual(calls.map(({ date }) => date), ['2026-11-30', '2026-11-30', '2026-12-01', '2026-12-03']);
});

test('una consulta de agenda con varios servicios conserva la última fecha y pide elegir servicio', async () => {
  const { say, calls } = scenario();
  await say('servicios');
  for (const input of ['tienes agenda para hoy', 'para mañana', 'para el jueves']) {
    const result = await say(input);
    assert.match(result.text, /¿Para qué servicio\?/);
    assert.equal(result.context.pending, 'availability');
  }
  assert.equal(calls.length, 0);
  assert.match((await say('3')).text, /Cupos para Manicure el jueves 3 de diciembre de 2026/);
  assert.deepEqual(calls.map(({ serviceId, date }) => [serviceId, date]), [['3', '2026-12-03']]);
});

test('saber si hay agenda cambia una reserva pendiente a una consulta', async () => {
  const { say, calls } = scenario({}, services.slice(0, 1));
  await say('quiero reservar corte clásico mañana');
  const result = await say('no quiero recervar solo quiero saber si tienen agenda el jueves a las 10 am');
  assert.match(result.text, /Cupos para Corte clásico el jueves 3 de diciembre de 2026[\s\S]*• 10:00/);
  assert.doesNotMatch(result.text, /pendiente de confirmación|reservar/);
  assert.equal(result.context.pending, 'availability');
  assert.equal(result.handoff, undefined);
  assert.equal(calls.at(-1)?.date, '2026-12-03');
});

test('una consulta con otro servicio mencionado no elige el único servicio por defecto', async () => {
  const { say, calls } = scenario({}, services.slice(0, 1));
  await say('servicios');
  assert.match((await say('¿Tienes agenda para pedicure mañana?')).text, /¿Para qué servicio\?/);
  assert.equal(calls.length, 0);
});

test('una consulta sencilla usa el único servicio aunque la IA esté configurada', async () => {
  let predictions = 0;
  const { say } = scenario({ interpret: async () => { predictions++; return null; } }, services.slice(0, 1));
  const result = await say('tienes agenda para el jueves 3 de diciembre de 2026 a las 10 am');
  assert.match(result.text, /Cupos para Corte clásico el jueves 3 de diciembre de 2026[\s\S]*• 10:00/);
  assert.equal(predictions, 0);
});

test('agenda una cita sigue siendo una petición de reserva', async () => {
  const { say } = scenario({}, services.slice(0, 1));
  const result = await say('agenda una cita para el jueves');
  assert.match(result.text, /¿Para qué servicio quieres reservar\?/);
  assert.equal(result.context.pending, 'booking');
});

for (const [input, date, label] of [
  ['el jueves', '2026-12-03', 'jueves 3 de diciembre de 2026'],
  ['viernes', '2026-12-04', 'viernes 4 de diciembre de 2026'],
  ['miércoles 2 de diciembre 2026', '2026-12-02', 'miércoles 2 de diciembre de 2026'],
  ['el viernes 4 de diciembre de 2026', '2026-12-04', 'viernes 4 de diciembre de 2026'],
  ['miércoles, 2 de diciembre de 2026', '2026-12-02', 'miércoles 2 de diciembre de 2026'],
]) {
  test(`entiende ${input} y muestra la fecha completa`, async () => {
    const { say, calls } = scenario();
    const result = await say(`Corte clásico ${input} a las 10 am`);
    assert.ok(result.text.includes(`Cupos para Corte clásico el ${label}`));
    assert.equal(calls[0]?.date, date);
  });
}

test('las opciones de fecha se pueden copiar desde la respuesta del bot', async () => {
  const { say, calls } = scenario();
  const prompt = await say('quiero reservar corte clásico');
  assert.match(prompt.text, /por ejemplo «martes 1 de diciembre de 2026»/);

  const proposed = await say('¿qué fechas hay?');
  assert.match(proposed.text, /• miércoles 2 de diciembre de 2026 ·/);
  const time = await say('dame una de la 10');
  assert.match(time.text, /miércoles 2 de diciembre de 2026/);
  assert.match((await say('¿quedó reservado?')).text, /miércoles 2 de diciembre de 2026/);
  const selected = await say('miércoles 2 de diciembre de 2026');
  assert.match(selected.text, /Cupos para Corte clásico el miércoles 2 de diciembre de 2026[\s\S]*• 10:00/);
  assert.doesNotMatch(selected.text, /2026-12-02/);
  assert.equal(calls.at(-1)?.date, '2026-12-02');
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
  assert.match(result.text, /¿Me cuentas un poco más/);
  assert.equal(result.handoff, undefined);
  assert.equal(result.context.pending, 'booking');
  assert.match((await say('2')).text, /Cupos para Corte \+ barba el martes 1 de diciembre de 2026/);
});

test('una selección ambigua conserva la intención de reservar', async () => {
  const { say } = scenario();
  await say('quiero reservar mañana');
  assert.match((await say('corte')).text, /¿Para qué servicio quieres reservar/);
  assert.match((await say('2')).text, /Cupos para Corte \+ barba el martes 1 de diciembre de 2026/);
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
    assert.match(response.text, /Cupos para .+ el martes 1 de diciembre de 2026/);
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
  assert.match(first.text, /¿Me cuentas un poco más/);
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
    assert.match(first.text, /¿Me cuentas un poco más/);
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
  assert.match(change.text, /Cupos para Manicure el martes 1 de diciembre de 2026/);
  assert.deepEqual(calls.map(({ serviceId, date }) => [serviceId, date]), [
    ['1', '2026-12-01'], ['3', '2026-12-01'],
  ]);
});

const dayQueries = [
  'que dias teines libre', 'o que dia esta disponible', 'que dia tienes disponible',
  'si no hay cupos que dias tienes', '¿Qué fechas tienen libres?', '¿Qué día puedes?',
  'q dias hay', 'ke fechas dispnibles hay', 'cuál es el próximo cupo', 'primer horario disponible',
  '¿Cuáles son los días libres?', 'qué día tiene cupos', 'q fecha teinen', 'qué días tienes disponivles',
];

variants('buscar días con servicio elegido', dayQueries, async ({ say, calls }, text) => {
  await say('precio Corte clásico');
  const result = await say(text);
  assert.match(result.text, /Próximos días con cupos para Corte clásico/);
  assert.match(result.text, /martes 1 de diciembre de 2026/);
  assert.equal(result.handoff, undefined);
  assert.deepEqual(calls.map(({ date }) => date), ['2026-11-30', '2026-12-01', '2026-12-02']);
});

variants('buscar días después de elegir servicio', dayQueries, async ({ say, calls }, text) => {
  const request = await say(text);
  assert.match(request.text, /¿Para qué servicio\?/);
  assert.equal(calls.length, 0);
  assert.match((await say('Corte clásico')).text, /Próximos días con cupos para Corte clásico/);
  assert.ok(calls.every(({ serviceId }) => serviceId === '1'));
});

for (const [phrase, date] of [
  ['para duespues de 3 dias', '2026-12-03'], ['en 3 días', '2026-12-03'],
  ['dentro de tres días', '2026-12-03'], ['de aquí a 3 días', '2026-12-03'],
  ['tres días después', '2026-12-03'], ['para despeus de 3 días', '2026-12-03'],
  ['en una semana', '2026-12-07'], ['en quince días', '2026-12-15'],
  ['para mñn', '2026-12-01'], ['para mannaa', '2026-12-01'],
  ['pasado maniana', '2026-12-02'], ['para oy', '2026-11-30'],
]) {
  for (const time of ['a las 12 pm', 'al mediodía', 'a las 12pm']) {
    test(`fecha y hora · ${phrase} ${time}`, async () => {
      const { say, calls } = scenario();
      await say('Corte clásico mañana a las 3 pm');
      const result = await say(`${phrase} ${time}`);
      assert.match(result.text, /• 12:00/);
      assert.doesNotMatch(result.text, /• 15:00/);
      assert.equal(calls.at(-1)?.date, date);
    });
  }
}

variants('ver valores en mitad de una reserva', [
  'y los valores', 'y las tarifas', 'y los precos', 'y los valroes',
  'precios de cada servcio', 'y los vaolres', 'cuanto cuestan todos los servcios',
], async ({ say, calls }, text) => {
  await say('quireo reserbar para oy');
  await say('q servcios tienes');
  assert.match((await say(text)).text, /Precios de los servicios/);
  const chosen = await say('quiero el corte 1');
  assert.match(chosen.text, /Cupos para Corte clásico el lunes 30 de noviembre de 2026/);
  assert.deepEqual(calls.map(({ serviceId, date }) => [serviceId, date]), [['1', '2026-11-30']]);
});

variants('elegir una hora ofrecida', [
  'entonces dame una de la 10', 'dame las diez', 'me quedo con la de las 10',
  'las 10', 'y las 10', '10am', 'a las 10 a. m.', 'quiero la de 10:00', '10 am porfa',
], async ({ say, calls }, text) => {
  await say('quiero reservar corte clásico mañana');
  const picked = await say(text);
  assert.match(picked.text, /• 10:00/);
  assert.doesNotMatch(picked.text, /• 09:00|• 15:00/);
  assert.match(picked.text, /pendiente de confirmación/);
  assert.equal(calls.at(-1)?.date, '2026-12-01');
  assert.equal(picked.handoff, undefined);
});

variants('explicar el estado de una reserva', [
  'quedo reservado ?', 'y por que no reservo', 'xq no se reservo', 'ya se agendó', 'quedó reserbado',
  '¿Ya quedó confirmada?', '¿Reservaste mi cita?', 'ya se confirmó', 'entonces quedo mi cita confirmada',
], async ({ say, calls }, text) => {
  await say('quiero reservar corte clásico mañana');
  const status = await say(text);
  assert.match(status.text, /La cita se confirma al completar la reserva/);
  assert.match(status.text, /https:\/\/negocio\.example\/reservar/);
  assert.equal(status.handoff, undefined);
  assert.equal(calls.length, 1);
});

test('reproduce el diálogo con errores de escritura y continúa hasta una hora concreta', async () => {
  const checked = [];
  const { say } = scenario({
    backend: {
      catalog: async () => ({ currency: 'COP', categories: [{ services }] }),
      availability: async ({ date }) => {
        checked.push(date);
        return { timezone, professionals: [{ professionalId: '10', name: professional.name,
          slots: ['10:00', '15:00', '16:30'].map((localTime) => ({ localTime, branchId: '20' })),
        }] };
      },
    },
  });
  for (const [text, expected] of [
    ['que dias teines libre', /¿Para qué servicio\?/],
    ['quiero reservar para el dia de hoy', /¿Para qué servicio quieres reservar\?/],
    ['que servicios tienes', /Servicios disponibles/],
    ['y los valores', /Precios de los servicios/],
    ['y los valores de cada servicio', /Precios de los servicios/],
    ['quiero el corte 1', /Cupos para Corte clásico el lunes 30 de noviembre de 2026/],
    ['que dia tienes', /Próximos días con cupos/],
    ['o que dia esta disponible', /Próximos días con cupos/],
    ['que dia tienes disponible', /Próximos días con cupos/],
    ['hoy a las 5 pm', /lunes 30 de noviembre de 2026[\s\S]*otros horarios/],
    ['para mañana a las 9 am', /martes 1 de diciembre de 2026[\s\S]*otros horarios/],
    ['para duespues de 3 dias a las 12 pm', /jueves 3 de diciembre de 2026[\s\S]*otros horarios/],
    ['si no hay cupos que dias tienes', /Próximos días con cupos/],
    ['entonces dame una de la 10', /¿Para qué día\?.*martes 1 de diciembre de 2026/],
    ['quedo reservado ?', /La cita se confirma al completar la reserva/],
    ['y por que no reservo', /La cita se confirma al completar la reserva/],
    ['el segundo día', /Cupos para Corte clásico el martes 1 de diciembre de 2026[\s\S]*• 10:00[\s\S]*pendiente de confirmación/],
  ]) {
    const result = await say(text);
    assert.match(result.text, expected, text);
    assert.equal(result.handoff, undefined, text);
  }
  assert.equal(checked.at(-1), '2026-12-01');
});

test('revisa solo una semana de agenda, conserva filtros y omite los días sin cupos', async () => {
  const calls = [];
  const { say } = scenario({
    backend: {
      catalog: async () => ({ currency: 'COP', categories: [{ services }] }),
      availability: async (query) => {
        calls.push(query);
        return { timezone, professionals: [{ professionalId: '10', name: professional.name,
          slots: query.date === '2026-12-03' ? [{ localTime: '15:00', branchId: '20' }] : [],
        }] };
      },
    },
  });
  const result = await say('q dias hay para corte clásico con Ana Ruiz en Sede Centro en la tarde');
  assert.match(result.text, /• jueves 3 de diciembre de 2026 · 15:00/);
  assert.equal(calls.length, 7);
  assert.equal(calls.at(-1)?.date, '2026-12-06');
  assert.ok(calls.every(({ professionalId, branchId }) => professionalId === '10' && branchId === '20'));
  const picked = await say('dame la de las 3 pm');
  assert.match(picked.text, /jueves 3 de diciembre de 2026[\s\S]*• 15:00/);
  assert.equal(calls.at(-1)?.date, '2026-12-03');
});

test('una fecha fuera de rango requiere aclaración y no reutiliza la última fecha', async () => {
  const { say, calls } = scenario();
  await say('Corte clásico mañana');
  assert.match((await say('en 120 días')).text, /¿Para qué día\?/);
  assert.equal(calls.length, 1);
});

test('un sí después de que falta un cupo busca otros días', async () => {
  const { say } = scenario();
  const unavailable = await say('Corte clásico mañana a las 8 pm');
  assert.match(unavailable.text, /otros horarios/);
  assert.match((await say('sí porfa')).text, /Próximos días con cupos/);
});

test('filtra por el profesional citado por su primer nombre y muestra duración del catálogo', async () => {
  const { say, calls } = scenario();
  assert.match((await say('¿cuánto dura el corte clásico?')).text, /30 min/);
  const result = await say('Necesito un corte clásico el viernes por la tarde con Ana');
  assert.match(result.text, /Corte clásico el viernes 4 de diciembre de 2026/);
  assert.equal(calls[0].professionalId, '10');
});

test('la IA extrae profesional y hora y el código verifica el dato en la agenda', async () => {
  const interpret = createInterpreter({ url: 'https://modelo.example/chat', key: 'demo', model: 'demo', format: 'tools' }, async (_, init) => {
    const request = JSON.parse(init?.body ?? 'null');
    assert.equal(request.tool_choice.function.name, 'interpretar_consulta');
    assert.ok(JSON.parse(request.messages[1].content).professionalNames.includes('Ana Ruiz'));
    const args = { intent: 'availability', service: 'Manicure', professional: 'Ana Ruiz', date: '2026-12-01', time: '15:30', part: null };
    return Response.json({ choices: [{ message: { tool_calls: [{
      type: 'function', function: { name: 'interpretar_consulta', arguments: JSON.stringify(args) },
    }] } }] });
  });
  const { say, calls } = scenario({ interpret });
  const result = await say('Me organizas las uñas cuando termine la jornada con la misma persona');
  assert.match(result.text, /• 15:30 · Ana Ruiz/);
  assert.doesNotMatch(result.text, /• 15:00/);
  assert.deepEqual(calls.map(({ serviceId, date, professionalId }) => [serviceId, date, professionalId]), [['3', '2026-12-01', '10']]);
});

test('un profesional ajeno al servicio requiere aclaración sin consultar su agenda', async () => {
  const { say, calls } = scenario({ interpret: async () => ({
    intent: 'availability', service: 'Manicure', professional: 'Nombre ajeno', date: '2026-12-01', time: '15:30', part: null,
  }) });
  assert.match((await say('Me organizas las uñas con mi profesional habitual')).text, /No encontré a ese profesional/);
  assert.equal(calls.length, 0);
});

test('deriva a recepción cuando hay frustración explícita', async () => {
  const { say, calls } = scenario();
  const result = await say('No me estás entendiendo. Ya es la tercera vez que pregunto');
  assert.match(result.text, /recepción/);
  assert.ok(result.handoff);
  assert.equal(calls.length, 0);
});

test('vuelve a comprobar el horario que el cliente escribe', async () => {
  let available = true;
  const { say } = scenario({ backend: {
    catalog: async () => ({ currency: 'COP', categories: [{ services }] }),
    availability: async () => ({ timezone, professionals: [{
      professionalId: '10', name: professional.name,
      slots: available ? [{ localTime: '15:00', branchId: '20' }] : [],
    }] }),
  } });
  const listing = await say('precio corte clásico');
  assert.match(listing.text, /30\.000/);
  const options = await say('corte clásico mañana');
  assert.equal(options.interaction, undefined);
  assert.match(options.text, /15:00/);
  available = false;
  const picked = await say('Me sirve el de las tres de la tarde');
  assert.match(picked.text, /No encontré cupos/);
  assert.doesNotMatch(picked.text, /pendiente de confirmación/);
});

variants('despedida escrita naturalmente', ['chao', 'hasta luego', 'gracias, que tengas un buen día'], async ({ say }, text) => {
  await say('quiero agendar manicure mañana');
  const goodbye = await say(text);
  assert.match(goodbye.text, /Hasta luego/);
  assert.deepEqual(goodbye.context, {});
});

test('la IA relaciona una pregunta nueva con información publicada y el código responde', async () => {
  const interpret = createInterpreter({ url: 'https://modelo.example/chat', key: 'demo', model: 'demo' }, async (_, init) => {
    const request = JSON.parse(init?.body ?? 'null');
    const input = JSON.parse(request.messages[1].content);
    assert.deepEqual(input.faqCandidates, [{ id: '1', topics: ['dirección', 'dónde quedan'] }]);
    assert.doesNotMatch(request.messages[1].content, /La sede Centro queda/);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ intent: 'faq', faqId: '1', answer: 'Dirección inventada' }) } }] });
  });
  const { say, calls } = scenario({ interpret });
  assert.equal((await say('¿A qué parte de la ciudad les caigo?')).text, knowledge.articles[0].answer);
  assert.equal(calls.length, 0);
});

test('la IA solo puede identificar preguntas frecuentes entre las que recibió', async () => {
  const { say, calls } = scenario({ interpret: async () => ({ intent: 'faq', faqId: '2' }) });
  const reply = await say('¿A qué parte de la ciudad les caigo?');
  assert.match(reply.text, /¿Me cuentas un poco más/);
  assert.equal(reply.handoff, undefined);
  assert.equal(calls.length, 0);
});

test('saludo, tarifa y cupos reconocidos se resuelven sin llamar al modelo', async () => {
  let predictions = 0;
  const { say } = scenario({ interpret: async () => { predictions++; return null; } });
  await say('quiubo parce');
  await say('¿Cuánto vale Manicure?');
  const response = await say('¿Tienes cupo mañana en la tarde?');
  assert.match(response.text, /Cupos para Manicure/);
  assert.equal(predictions, 0);
});
