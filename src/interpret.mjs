import { assistantPrompt } from './domain/prompts.mjs';
import { interpretationTool, parseInterpretation } from './domain/tools.mjs';
import { readFlowisePrediction } from './infrastructure/flowise.mjs';

function redact(text) {
  return text.replace(/\S+@\S+/g, '[correo]')
    .replace(/\+?\d[\d \t().-]+/g, (value) => {
      const number = value.trimEnd();
      if (number.replace(/\D/g, '').length < 7 || /^\d{4}-\d{2}-\d{2}$/.test(number)) return value;
      return '[número]' + value.slice(number.length);
    })
    .slice(0, 600);
}

export function createInterpreter({ provider, url, key, model, format = 'json' }, fetchImpl = globalThis.fetch) {
  const flowise = provider === 'flowise';
  const toolName = interpretationTool.function.name;
  const useTools = format === 'tools';
  const responseOptions = useTools ? {
    tools: [interpretationTool],
    tool_choice: { type: 'function', function: { name: toolName } },
  } : { response_format: { type: 'json_object' } };
  const instruction = useTools ? `Llama a ${toolName} con los campos identificados.` : 'Devuelve solo un objeto JSON.';
  return async ({ text, today, serviceNames = [], professionalNames, selectedService, selectedDate, pending, faqCandidates }) => {
    try {
      const input = JSON.stringify({ today, message: redact(text), serviceNames, professionalNames, selectedService, selectedDate, pending, faqCandidates });
      const response = await fetchImpl(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(flowise ? 8_000 : 5_000),
        headers: { ...(key && { authorization: `Bearer ${key}` }), 'content-type': 'application/json' },
        body: JSON.stringify(flowise ? { question: input, streaming: false } : {
          model,
          ...responseOptions,
          messages: [
            {
              role: 'system',
              content: `${assistantPrompt} ${instruction}`,
            },
            {
              role: 'user',
              content: input,
            },
          ],
        }),
      });
      if (!response.ok) return null;
      const body = await response.json();
      if (flowise) return parseInterpretation(readFlowisePrediction(body));
      const message = body?.choices?.[0]?.message;
      if (!useTools) return parseInterpretation(JSON.parse(message?.content ?? 'null'));
      const calls = message?.tool_calls;
      if (!Array.isArray(calls) || calls.length !== 1) return null;
      const [call] = calls;
      if (call?.type !== 'function' || call.function?.name !== toolName) return null;
      return parseInterpretation(JSON.parse(call.function.arguments));
    } catch {
      return null;
    }
  };
}
