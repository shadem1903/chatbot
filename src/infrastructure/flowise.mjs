export function loadFlowiseConfig(env) {
  const baseUrl = env.CHATBOT_FLOWISE_URL?.trim();
  const flowId = env.CHATBOT_FLOWISE_FLOW_ID?.trim();
  const key = env.CHATBOT_FLOWISE_API_KEY?.trim();
  if (!baseUrl && !flowId && !key) return;
  if (!flowId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(flowId)) {
    throw new Error('Configura CHATBOT_FLOWISE_FLOW_ID con el ID del Agentflow.');
  }

  let origin;
  try {
    origin = new URL(baseUrl);
  } catch {
    throw new Error('Configura CHATBOT_FLOWISE_URL con la URL de Flowise.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if ((origin.protocol !== 'https:' && !(local && origin.protocol === 'http:')) ||
      origin.username || origin.password || origin.search || origin.hash) {
    throw new Error('Usa HTTPS para CHATBOT_FLOWISE_URL. HTTP está disponible en loopback.');
  }
  if ((!local && !key) || (key && !/^[!-~]{1,500}$/.test(key))) {
    throw new Error('Configura CHATBOT_FLOWISE_API_KEY con la clave del Agentflow.');
  }

  origin.pathname = `${origin.pathname.replace(/\/+$/, '')}/api/v1/prediction/${flowId}`;
  return { provider: 'flowise', url: origin.href, key };
}

export function readFlowisePrediction(body) {
  const result = body?.text;
  if (typeof result !== 'string') return result;
  if (result.length > 4096) return null;
  const fenced = result.trim().match(/^```(?:json)?\s*([\s\S]+?)\s*```$/i);
  return JSON.parse(fenced?.[1] ?? result);
}
