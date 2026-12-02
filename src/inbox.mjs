import { loadStorageConfig } from './config.mjs';
import { openStore } from './store.mjs';

const usage = [
  'npm run inbox -- list',
  'npm run inbox -- show ID',
  'npm run inbox -- take ID "Operador"',
  'npm run inbox -- reply ID "Respuesta"',
  'npm run inbox -- resume ID',
].join('\n');

function commandFor([command, ...args]) {
  if (!command || command === 'help') return () => console.log(usage);
  if (command === 'list' && !args.length) return (store) => console.table(store.listContacts());

  const [rawId, rawText] = args;
  const id = Number(rawId);
  const text = rawText?.trim();
  if (!/^\d+$/.test(rawId ?? '') || !Number.isSafeInteger(id) || id < 1) throw new Error(usage);

  if (command === 'show' && args.length === 1) {
    return (store) => {
      const contact = store.getContact(id);
      if (!contact) throw new Error('Conversación inexistente.');
      const { context, revision, ...details } = contact;
      console.log(JSON.stringify({ ...details, messages: store.history(id) }, null, 2));
    };
  }
  if (command === 'take' && args.length === 2 && text?.length > 0 && text.length <= 100) {
    return (store) => {
      store.take(id, text);
      console.log('Conversación asignada.');
    };
  }
  if (command === 'reply' && args.length === 2 && text?.length > 0 && text.length <= 2000) {
    return (store) => console.log(`Respuesta en cola. Mensaje ${store.reply(id, text, Date.now())}.`);
  }
  if (command === 'resume' && args.length === 1) {
    return (store) => {
      store.resume(id);
      console.log('El bot responderá los próximos mensajes.');
    };
  }
  throw new Error(usage);
}

let store;
try {
  const args = process.argv.slice(2);
  const run = commandFor(args);
  if (args.length && args[0] !== 'help') store = openStore(loadStorageConfig());
  run(store);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  store?.close();
}
