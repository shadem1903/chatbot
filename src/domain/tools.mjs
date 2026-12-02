const intents = ['price', 'availability', 'booking', 'catalog', 'human', 'unknown'];
const parts = ['morning', 'afternoon', 'evening'];

export const interpretationTool = {
  type: 'function',
  function: {
    name: 'interpretar_consulta',
    description: 'Identifica los datos mencionados por el cliente para que el asistente consulte el catálogo o la agenda.',
    parameters: {
      type: 'object',
      properties: {
        intent: { type: 'string', enum: intents },
        service: { type: 'string', description: 'Nombre exacto del servicio en el catálogo.' },
        date: { type: 'string', description: 'Fecha local en formato AAAA-MM-DD.' },
        part: { type: 'string', enum: parts },
      },
      required: ['intent'],
      additionalProperties: false,
    },
  },
};

export function parseInterpretation(result) {
  if (!result || !intents.includes(result.intent)) return null;
  return {
    intent: result.intent,
    service: typeof result.service === 'string' ? result.service.slice(0, 120) : null,
    date: typeof result.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(result.date) ? result.date : null,
    part: parts.includes(result.part) ? result.part : null,
  };
}
