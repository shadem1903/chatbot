import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assistantPrompt } from '../src/domain/prompts.mjs';
import { interpretationTool } from '../src/domain/tools.mjs';

const defaultFlowisePath = fileURLToPath(new URL('../../flowise/', import.meta.url));
const templatePath = resolve(process.argv[2] ?? defaultFlowisePath, 'packages/server/marketplaces/agentflowsv2/Structured Output.json');
const { nodes, edges } = JSON.parse(await readFile(templatePath, 'utf8'));
const start = nodes.find(({ data }) => data.name === 'startAgentflow');
const llm = nodes.find(({ data }) => data.name === 'llmAgentflow');
if (!start || !llm || nodes.length !== 2 || edges.length !== 1 ||
    edges[0].source !== start.id || edges[0].target !== llm.id) {
  throw new Error('Se esperaba la plantilla Structured Output con un inicio conectado a un nodo LLM.');
}

start.data.inputs.startEphemeralMemory = true;
start.data.inputs.startPersistState = false;
const inputs = llm.data.inputs;
const question = inputs.llmMessages.find(({ role }) => role === 'user');
const model = 'gemini-3.1-flash-lite';
inputs.llmModel = 'chatGoogleGenerativeAI';
inputs.llmModelConfig = {
  llmModel: inputs.llmModel,
  modelName: model,
  customModelName: model,
  temperature: 0.1,
  streaming: false,
  maxOutputTokens: 1024,
};
inputs.llmEnableMemory = false;
inputs.llmMessages = [
  { role: 'system', content: `<p>${assistantPrompt} Devuelve una cadena vacía para los campos de texto que no apliquen y unknown si la intención es ambigua.</p>` },
  question,
];
inputs.llmStructuredOutput = Object.entries(interpretationTool.function.parameters.properties).map(([key, field]) => ({
  key,
  type: key === 'intent' ? 'enum' : 'string',
  enumValues: key === 'intent' ? field.enum.join(',') : '',
  description: field.description ?? (key === 'part' ? 'morning, afternoon, evening o cadena vacía.' : 'Intención identificada.'),
}));

const directory = new URL('../data/', import.meta.url);
const output = new URL('flowise-citas.json', directory);
await mkdir(directory, { recursive: true });
await writeFile(output, JSON.stringify({ nodes, edges }, null, 2) + '\n');
console.log(`Agentflow Citas generado en ${fileURLToPath(output)}`);
