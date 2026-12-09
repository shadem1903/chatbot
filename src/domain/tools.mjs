const intents = ['price', 'availability', 'booking', 'catalog', 'human', 'greeting', 'thanks', 'farewell', 'faq', 'unknown'];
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
        professional: { type: 'string', description: 'Nombre exacto del profesional del catálogo.' },
        date: { type: 'string', description: 'Fecha local en formato AAAA-MM-DD.' },
        time: { type: 'string', description: 'Hora local solicitada en formato HH:MM de 24 horas.' },
        faqId: { type: 'string', description: 'ID de una pregunta frecuente incluida en faqCandidates.' },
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
    professional: typeof result.professional === 'string' ? result.professional.slice(0, 120) : null,
    date: typeof result.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(result.date) ? result.date : null,
    time: typeof result.time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(result.time) ? result.time : null,
    faqId: typeof result.faqId === 'string' && /^[1-9]\d{0,2}$/.test(result.faqId) ? result.faqId : null,
    part: parts.includes(result.part) ? result.part : null,
  };
}
