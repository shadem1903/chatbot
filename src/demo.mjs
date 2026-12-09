import { createInterface } from 'node:readline';
import { createAssistant } from './assistant.mjs';
import { createBackendClient } from './backend.mjs';
import { loadAiConfig, loadBookingUrl, loadKnowledge } from './config.mjs';
import { dateInZone } from './conversation-time.mjs';
import { createInterpreter } from './interpret.mjs';

const demoTimezone = 'America/Bogota';
const demoClock = new Intl.DateTimeFormat('en-GB', { timeZone: demoTimezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const demoService = {
  id: '12',
  name: 'Corte clásico',
  priceFormatted: '$30.000 COP',
  durationMinutes: 30,
  depositAmount: '6000',
  depositFormatted: '$6.000 COP',
};
const demoProfessional = { ...demoService, id: '18', name: 'Ana Ruiz' };
const demoBackend = {
  async catalog() {
    return { currency: 'COP', categories: [{ services: [{ ...demoService, professionals: [demoProfessional] }] }] };
  },
  async availability({ date, serviceId, professionalId, branchId }) {
    const matches = (!professionalId || professionalId === '18') && (!branchId || branchId === '20');
    const now = new Date();
    const minimumTime = date === dateInZone(now, demoTimezone) ? demoClock.format(now) : '';
    return {
      date, serviceId, timezone: demoTimezone,
      professionals: matches ? [{
        professionalId: '18', name: demoProfessional.name,
        slots: ['10:00', '15:00', '16:30'].filter((localTime) => localTime > minimumTime)
          .map((localTime) => ({ localTime, branchId: '20' })),
      }] : [],
    };
  },
};

async function run() {
  const args = process.argv.slice(2);
  if (args.some((arg) => !['--backend', '--ai'].includes(arg))) {
    throw new Error('Usa npm run demo con las opciones --backend o --ai según lo que quieras probar.');
  }
  const live = args.includes('--backend');
  const withAi = args.includes('--ai');
  const ai = withAi ? loadAiConfig() : undefined;
  if (withAi && !ai) throw new Error('Configura CHATBOT_FLOWISE_URL y CHATBOT_FLOWISE_FLOW_ID, o las variables CHATBOT_AI_* para usar --ai.');
  const timezone = live && process.env.CHATBOT_TIMEZONE ? process.env.CHATBOT_TIMEZONE : demoTimezone;
  new Intl.DateTimeFormat('es', { timeZone: timezone });
  const backend = live
    ? createBackendClient({
      baseUrl: process.env.CHATBOT_BACKEND_URL,
      tenantSlug: process.env.CHATBOT_TENANT_SLUG,
    })
    : demoBackend;
  const knowledge = live && process.env.CHATBOT_KNOWLEDGE_FILE
    ? loadKnowledge(process.env.CHATBOT_KNOWLEDGE_FILE)
    : loadKnowledge(new URL('../knowledge.example.json', import.meta.url));
  if (!live) knowledge.branches = { 20: 'Sede Centro' };
  const bot = createAssistant({
    backend, knowledge, timezone, bookingUrl: live ? loadBookingUrl() : undefined,
    interpret: ai ? createInterpreter(ai) : undefined,
  });

  console.log(live ? 'Prueba del asistente local con el catálogo y la agenda del backend.' : 'Prueba del asistente con datos simulados.');
  if (ai?.provider === 'flowise') console.log('Flowise se usa cuando el asistente necesita interpretar texto libre.');
  if (!live) console.log('Prueba «¿Cuánto cuesta Corte clásico?» y luego «¿Hay cupos mañana en la tarde?».');
  console.log('Escribe reiniciar para volver a empezar o salir para cerrar.');

  const input = createInterface({ input: process.stdin, output: process.stdout });
  let context = {};
  let waiting = false;
  input.setPrompt('Tú > ');
  if (process.stdin.isTTY) input.prompt();
  try {
    for await (const line of input) {
      const text = line.trim();
      const command = text.toLowerCase().replace(/^\//, '');
      if (command === 'salir') break;
      if (command === 'reiniciar') {
        context = {};
        waiting = false;
        console.log('Conversación reiniciada.');
      } else if (text && waiting) {
        console.log('Recepción pendiente en esta prueba. Escribe reiniciar para volver al asistente.');
      } else if (text) {
        const result = await bot.respond(text, context);
        context = result.context;
        waiting = Boolean(result.handoff);
        console.log(`Bot > ${result.text}`);
      }
      if (process.stdin.isTTY) input.prompt();
    }
  } finally {
    input.close();
  }
}

try {
  await run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
