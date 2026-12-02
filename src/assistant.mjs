import { addDays, dateInZone, requestedDate, requestedPart, requestedTime, validDate } from './conversation-time.mjs';

const HUMAN = /\b(human[oa]|asesor[ae]?|operador[ae]?|agente|recepcionista|persona real)\b|\b(hablar con|chatear con|comunicas con|comuniques con|pasame a) (una persona|alguien|recepcion)\b|\b(cancelar|cancelame|reprogramar|cambiar|mover|mueve|ver|consultar|confirmar) (mi|la|una) (cita|reserva)\b|\bmi (proxima )?(cita|reserva)\b/;
const NEGATED_HANDOFF = /\b(?:no quiero|no quisiera|no necesito|no deseo|sin) (?:hablar con |chatear con )?(?:un |una )?(?:asesor|asesora|agente|persona real|persona|recepcion|alguien|operador|operadora)\b/g;
const BOOK = /\b(agendar(?:me)?|agendame|agendas|agenda|reservar(?:me)?|reserva|reservame|apartar|apartame|(?:sacar|dar|dame) (?:un |una )?(?:turno|cita)|(?:quiero|necesito|me gustaria) (?:una )?cita|me sirve)\b/;
const AVAILABLE = /\b(cupos?|espacios?|disponib\w*|horarios?|que horas|turnos?|libres?)\b/;
const PRICE = /\b(precios?|cuanto (cuesta|vale|cobran|sale|queda)|a como|costos?|tarifas?|valor|anticipo)\b/;
const CATALOG = /\b(servicios|menu|catalogo|que (?:ofrecen|hacen|manejan|puedo reservar|tienen para hacerme))\b/;
const MORE_SERVICES = new Set([
  'otro', 'otra', 'otros', 'otras', 'otro servicio', 'otros servicios', 'otra opcion', 'otras opciones',
  'mas', 'ver mas', 'algo mas', 'mas servicios', 'mas opciones', 'ver mas servicios', 'ver mas opciones',
  'otra cosa', 'otras cosas', 'algo diferente', 'algo distinto', 'otra alternativa', 'otras alternativas',
]);
const CHANGE_DATE = /\b(otro dia|otra fecha|dia distinto|fecha distinta|cambiar (el dia|la fecha))\b/;
const MORE_TIMES = /\b(otra hora|otro horario|otro cupo|mas cupos|mas horarios)\b/;
const CATALOG_PAGE_SIZE = 10;
const GREETING = /\b(hol+a+|holi+|hey|que mas|que tal|buen(?:os)? dias?|(?:muy )?buenas(?: tardes| noches)?)\b/g;
const THANKS = /^(?:(?:listo|perfecto|vale|bueno|ok|entendido|de acuerdo) )?(?:muchas |muchisimas |mil )?gracias(?: por (?:la ayuda|tu ayuda|la informacion|atenderme)| igual)?$/;
const DECLINE = /^(?:(?:por ahora )?no(?:(?: quiero| quisiera| necesito| deseo| voy a) (?:agendar|reservar|nada|(?:(?:un[ao]?|ningun[ao]?) )?(?:servicios?|citas?|reservas?|turnos?)))?|nop|mejor (?:despues|en otro momento))(?: por ahora)?(?: (?:muchas )?gracias)?$/;
const ORDINALS = ['primero', 'segundo', 'tercero', 'cuarto', 'quinto', 'sexto', 'septimo', 'octavo', 'noveno', 'decimo'];
const SERVICE_STOP_WORDS = new Set([
  'con', 'del', 'las', 'los', 'para', 'por', 'que', 'una', 'uno',
  'quiero', 'quisiera', 'necesito', 'servicio', 'servicios', 'reservar',
]);

const normalize = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .replace(/[^a-z0-9-]+/g, ' ').trim();
const mentions = (query, value) => {
  const phrase = normalize(value);
  return phrase.length > 0 && ` ${query} `.includes(` ${phrase} `);
};

function matchName(query, entries, nameOf = (entry) => entry.name) {
  return entries.filter((entry) => mentions(query, nameOf(entry)))
    .sort((a, b) => nameOf(b).length - nameOf(a).length)[0];
}

function matchServices(query, services) {
  const exact = matchName(query, services);
  if (exact) return [exact];

  const words = new Set(query.split(' ').filter((word) => word.length >= 3 && !SERVICE_STOP_WORDS.has(word)));
  const ranked = services.map((service) => {
    const name = new Set(normalize(service.name).split(' '));
    const score = [...name].filter((word) => words.has(word) || words.has(`${word}s`) || words.has(`${word}es`)).length;
    return { service, score };
  });
  const best = Math.max(0, ...ranked.map(({ score }) => score));
  return best > 0 ? ranked.filter(({ score }) => score === best).map(({ service }) => service) : [];
}

function selectedIndex(query) {
  const number = query.match(/^(?:(?:opcion|numero|el|la) )?(\d{1,2})$/);
  if (number) return Number(number[1]) - 1;
  const ordinal = query.replace(/^(el|la|opcion) /, '');
  if (ordinal === 'primer' || ordinal === 'tercer') return ORDINALS.indexOf(`${ordinal}o`);
  return ORDINALS.indexOf(ordinal.replace(/a$/, 'o'));
}

const serviceLines = (services) => services.map(({ name }, index) => `• ${index + 1}. ${name}`);

function quote(service, professional) {
  const rates = professional ? [professional] : service.professionals.length ? service.professionals : [service];
  const prices = [...new Set(rates.map((rate) => rate.priceFormatted).filter(Boolean))];
  const durations = [...new Set(rates.map((rate) => rate.durationMinutes).filter(Number.isFinite))];
  const deposits = [...new Set(rates.map((rate) => Number(rate.depositAmount) > 0 ? rate.depositFormatted : null))];
  const result = [professional ? `${service.name} con ${professional.name}` : service.name];
  if (prices.length) result.push(prices.length > 1 ? `tarifas según profesional (${prices.join(' / ')})` : prices[0]);
  if (durations.length) result.push(`${durations.sort((a, b) => a - b).join(' / ')} min`);
  if (deposits.length > 1) result.push('anticipo según profesional');
  else if (deposits[0]) result.push(`anticipo ${deposits[0]}`);
  return result.join(' · ');
}

function listSlots(available, service, branches, part, times) {
  const lines = [];
  const rates = new Map(service.professionals.map((professional) => [professional.id, professional]));
  for (const professional of available.professionals) {
    for (const slot of professional.slots) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.localTime)) continue;
      if ((part === 'morning' && slot.localTime >= '12:00')
        || (part === 'afternoon' && (slot.localTime < '12:00' || slot.localTime >= '18:00'))
        || (part === 'evening' && slot.localTime < '18:00')) continue;
      if (times && !times.includes(slot.localTime)) continue;
      const label = branches[slot.branchId];
      const price = rates.get(professional.professionalId)?.priceFormatted;
      lines.push({
        time: slot.localTime,
        line: [slot.localTime, professional.name, label, price].filter(Boolean).join(' · '),
      });
    }
  }
  return [...new Set(lines.sort((a, b) => a.time.localeCompare(b.time)).map(({ line }) => line))];
}

function handoff(reason, message = 'Pasé tu consulta a recepción. Una persona podrá continuar por aquí.') {
  return { text: message, handoff: reason, context: {} };
}
const answer = (text, context = {}) => ({ text: text.slice(0, 2000), context });
const welcome = 'Soy el asistente de citas. Puedo consultar precios y horarios. Dime el servicio que buscas o escribe «hablar con una persona».';

function listCatalog(services, context, more) {
  if (!services.length) return handoff('Catálogo vacío');
  const offset = more && context.catalogOffset !== undefined ? context.catalogOffset + CATALOG_PAGE_SIZE : 0;
  const onlyService = more && services.length === 1 ? services[0] : undefined;
  if (onlyService || offset >= services.length) {
    const text = onlyService ? `Por ahora solo ofrecemos ${onlyService.name}.` : 'Ya te mostré todos los servicios disponibles.';
    return answer(text, { ...context, clarificationAsked: undefined });
  }
  const page = services.slice(offset, offset + CATALOG_PAGE_SIZE);
  const heading = offset ? 'Más servicios disponibles' : 'Servicios disponibles';
  const prompt = offset + page.length < services.length
    ? 'Escribe el número o nombre de un servicio, o «más» para ver otras opciones.'
    : '¿Cuál te interesa? Escribe su número o nombre.';
  return answer([heading, ...serviceLines(page), prompt].join('\n'), {
    pending: context.pending,
    date: context.date,
    part: context.part,
    times: context.times,
    branchId: context.branchId,
    catalogOffset: offset,
    serviceOptions: page.map(({ id }) => id),
  });
}

export function createAssistant({ backend, knowledge = { articles: [], branches: {} }, timezone, bookingUrl, interpret }) {
  return {
    async respond(text, context = {}, now = new Date(), { shortcut = false } = {}) {
      const query = normalize(text);
      if (THANKS.test(query)) return answer('¡Con gusto! Aquí estoy si necesitas algo más.');
      if (DECLINE.test(query)) return answer('Entendido. Aquí estoy si necesitas algo más.');
      if (!text.trim() || HUMAN.test(query.replace(NEGATED_HANDOFF, ''))) return handoff(query ? 'Solicitó recepción' : 'Mensaje sin texto');
      if (!query.replace(GREETING, '').trim()) {
        return { ...answer(welcome, { ...context, clarificationAsked: undefined }), interaction: 'menu' };
      }
      const article = knowledge.articles.find(({ aliases }) => aliases.some((alias) => mentions(query, alias)));
      if (article) return answer(article.answer, { ...context, clarificationAsked: undefined });

      try {
        const today = dateInZone(now, timezone);
        const mentionedDate = requestedDate(text, query, today);
        const mentionedTimes = requestedTime(text, query);
        const mentionedPart = requestedPart(query);
        const changeDate = mentionedDate === undefined && CHANGE_DATE.test(query);
        const moreTimes = MORE_TIMES.test(query);
        const asksPrice = PRICE.test(query);
        const wantsBooking = BOOK.test(query);
        const wantsSlots = AVAILABLE.test(query) || mentionedDate !== undefined || mentionedTimes || mentionedPart || changeDate || moreTimes;
        const localIntent = CATALOG.test(query) && !wantsSlots && !asksPrice ? 'catalog'
          : wantsBooking ? 'booking' : wantsSlots ? 'availability' : asksPrice ? 'price' : null;
        const classify = shortcut ? undefined : interpret;
        const { categories } = await backend.catalog();
        const services = categories.flatMap(({ services }) => services).filter(({ name }) => typeof name === 'string')
          .map((service) => ({ ...service, professionals: service.professionals ?? [] }));
        const alternative = query.replace(/^(?:no(?: gracias)? |gracias )?(?:que )?/, '')
          .replace(/^(?:quiero|quisiera|muestrame|dame|hay|tiene[ns]?) /, '')
          .replace(/^algun[oa] | (?:ofrecen|manejan|hay|tiene[ns]?)$/g, '');
        const more = MORE_SERVICES.has(alternative);
        if (more || localIntent === 'catalog') return listCatalog(services, context, more);

        const selected = context.serviceOptions?.[selectedIndex(query)];
        const choice = selected ? services.find(({ id }) => id === selected) : undefined;
        const matches = choice ? [choice] : matchServices(query, services);
        const needsService = !context.serviceId && !context.serviceOptions?.length;
        const prediction = classify && matches.length === 0
          && (!localIntent || needsService) ? await classify({
            text,
            today,
            serviceNames: services.slice(0, 30).map(({ name }) => name),
            selectedService: services.find(({ id }) => id === context.serviceId)?.name,
            pending: localIntent ?? context.pending,
          }) : undefined;
        if (prediction?.intent === 'human') return handoff('La consulta requiere recepción');
        const mentionedService = matches.length === 1 ? matches[0]
          : prediction?.service ? services.find(({ name }) => normalize(name) === normalize(prediction.service)) : undefined;
        const service = mentionedService ?? (matches.length === 0 ? services.find(({ id }) => id === context.serviceId) : undefined);
        const intent = localIntent ?? (prediction?.intent !== 'unknown' ? prediction?.intent : null)
          ?? (matches.length || mentionedService ? context.pending ?? 'price' : null);

        if (intent === 'catalog') return listCatalog(services, context, false);
        if (!intent) {
          if (context.clarificationAsked) return handoff('Consulta sin una respuesta disponible');
          return answer('¿Quieres consultar un precio, buscar cupos o ver los servicios? También puedes pedir «hablar con recepción».',
            { ...context, clarificationAsked: true });
        }
        const branch = Object.entries(knowledge.branches).find(([, name]) => mentions(query, name))?.[0];
        const date = changeDate ? null : mentionedDate === undefined ? validDate(prediction?.date) ?? context.date : mentionedDate;
        const sameDate = !context.date || date === context.date;
        const part = mentionedPart ?? prediction?.part ?? (sameDate || changeDate ? context.part : undefined);
        const times = mentionedTimes ?? (sameDate && !changeDate && !moreTimes ? context.times : undefined);
        const selection = { branchId: branch ?? context.branchId, date, part, times };
        if (!service) {
          const choices = matches.length ? matches.slice(0, 6)
            : services.filter(({ id }) => context.serviceOptions?.includes(id));
          const question = intent === 'booking' ? '¿Para qué servicio quieres reservar?' : '¿Para qué servicio?';
          return choices.length
            ? answer([question, ...serviceLines(choices), 'Escribe el número o el nombre de tu opción.'].join('\n'),
              { ...selection, pending: intent, catalogOffset: matches.length ? undefined : context.catalogOffset, serviceOptions: choices.map(({ id }) => id) })
            : answer(`${question} Puedes escribir «servicios» para ver el catálogo.`, { ...selection, pending: intent });
        }
        const professional = matchName(query, service.professionals)
          ?? service.professionals.find(({ id }) => id === context.professionalId);
        const next = { serviceId: service.id, professionalId: professional?.id, branchId: selection.branchId };
        if (intent === 'price') return answer(quote(service, professional) + '\nSi quieres ver cupos, dime para qué día.', next);

        if (!date || date < today || date > addDays(today, 60)) {
          return answer('¿Para qué día? Indica una fecha entre hoy y los próximos 60 días.', { ...next, part, times, pending: intent });
        }
        if (times?.length === 0) return answer('¿A qué hora? Indícame una hora válida, por ejemplo 15:00.', { ...next, date, part, pending: intent });
        const available = await backend.availability({ ...next, date });
        const alreadyOffered = moreTimes && date === context.date && service.id === context.serviceId ? context.offeredSlots ?? [] : [];
        const slots = listSlots(available, service, knowledge.branches, part, times)
          .filter((slot) => !alreadyOffered.includes(slot)).slice(0, 5);
        const availableContext = { ...next, date, part, pending: intent, offeredSlots: [...alreadyOffered, ...slots] };
        if (!slots.length) {
          const missing = moreTimes ? 'Ya te mostré los cupos disponibles con esas opciones.'
            : `No encontré cupos para ${service.name} el ${date} con esas opciones.`;
          return answer(`${missing} ¿Quieres consultar otro día?`, availableContext);
        }
        const booking = bookingUrl
          ? `Completa la reserva en la app del negocio: ${bookingUrl}`
          : 'Escribe «hablar con una persona» para que recepción te ayude a reservar.';
        return answer([
          `Cupos para ${service.name} el ${date} (${available.timezone})`,
          ...slots.map((slot) => `• ${slot}`),
          ...(asksPrice ? [quote(service, professional)] : []),
          booking,
        ].join('\n'), availableContext);
      } catch {
        return handoff('Falló la consulta de catálogo o agenda', 'No pude verificar la información en la agenda. Pasé tu consulta a recepción.');
      }
    },
  };
}
