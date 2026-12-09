import { addDays, correctChatSpelling, dateInZone, formatCalendarDate, formatCalendarOptions, requestedDate, requestedPart, requestedTime, validDate } from './conversation-time.mjs';

const HUMAN = /\b(human[oa]|asesor[ae]?|operador[ae]?|agente|recepcionista|persona real)\b|\b(hablar con|chatear con|comunicas con|comuniques con|pasame a) (una persona|alguien|recepcion)\b|\b(cancelar|cancelame|reprogramar|cambiar|mover|mueve|ver|consultar|confirmar) (mi|la|una) (cita|reserva)\b|\bmi (proxima )?(cita|reserva)\b/;
const NEGATED_HANDOFF = /\b(?:no quiero|no quisiera|no necesito|no deseo|sin) (?:hablar con |chatear con )?(?:un |una )?(?:asesor|asesora|agente|persona real|persona|recepcion|alguien|operador|operadora)\b/g;
const BOOK = /\b(agendar(?:me)?|agendame|agendas|agenda (?:un[ao]?|el|la) (?:turno|cita|reserva|corte|servicio|sesion)|reservar(?:me)?|reserva|reservame|apartar|apartame|(?:sacar|dar|dame) (?:un |una )?(?:turno|cita)|(?:quiero|necesito|me gustaria) (?:una )?cita|me sirve)\b/;
const NEGATED_BOOKING = /\b(?:no (?:quiero|quisiera|necesito|deseo|voy a) (?:(?:reservar|agendar|apartar)(?: (?:una|la|mi) (?:cita|reserva))?|(?:hacer )?(?:una )?(?:reserva|cita))|sin (?:reservar|agendar))\b/g;
const INFORMATION_REQUEST = /^(?:pero )?solo (?:quiero|quisiera|necesito) (?:saber|ver|consultar)\b/;
const AVAILABLE = /\b(agenda|cupos?|espacios?|disponib\w*|horarios?|que horas|turnos?|libres?)\b/;
const SCHEDULE_PREFIX = /^(?:(?:y|o) )?(?:(?:tiene[ns]?|hay|queda[ns]?|ver|consultar) )?(?:la |algun )?(?:agenda|cupos?|espacios?|horarios?|disponibilidad)(?: (?:libres?|disponibles?))?(?: |$)/;
const SCHEDULE_DETAILS = /^(?:para |de )?(?:el )?(?:dia de )?(?:hoy|manana|pasado manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo)?(?: ?\d{1,2} de [a-z]+(?:(?: de)? \d{4})?)?(?: (?:en|por) la (?:manana|tarde|noche))?(?: a las? \d{1,2}(?: ?[ap] ?m)?)?$/;
const AVAILABLE_DAYS = /\b(?:(?:que|cual(?:es)?) (?:son las? )?(?:dias?|fechas?) (?:tiene[ns]?|hay|esta[ns]?|puedo|puedes|abre[ns]|queda[ns]|pueden)|(?:proxim[oa]|primer) (?:cupo|dia|horario|turno|fecha)(?: (?:libre|disponible))?|(?:dias?|fechas?) (?:libres?|disponibles?))\b/;
const CHOOSE_SLOT = /\b(dame|apartame|reservame|agendame|quiero(?! (?:saber|ver|consultar)\b)|elijo|me sirve|me quedo con)\b/;
const AGREES = /^(?:si+|dale|claro|porfa|por favor|bueno|ok)(?: (?:porfa|por favor))?$/;
const BOOKING_STATUS = /^(?:(?:y|entonces|pero) )?(?:(?:ya )?(?:(?:quedo|esta) (?:reservad[oa]|agendad[oa]|confirmad[oa])|(?:quedo|esta) (?:mi|la) cita (?:reservada|agendada|confirmada)|se (?:reservo|agendo|confirmo)|(?:reservaste|agendaste|confirmaste)(?: (?:la|mi) (?:cita|reserva))?)|por que no (?:reservo|reservaste|agendo|agendaste|se reservo|se confirmo))(?: ya)?$/;
const PRICE = /\b(precios?|cuanto (cuestan?|valen?|cobra[ns]|salen?|quedan?|duran?)|duracion|a como|costos?|tarifas?|valor(?:es)?|anticipo)\b/;
const CATALOG = /\b(servicios|menu|catalogo|que (?:ofrece[ns]|hace[ns]|maneja[ns]|puedo reservar|tienen para hacerme))\b/;
const PRICE_LIST = /\b(tarifario|(?:lista|tabla) de (?:los |las )?(?:precios|tarifas|costos|valores))\b/;
const EVERY_SERVICE = /\b(todos los servicios|cada (?:servicio|uno))\b/;
const GENERAL_PRICES = /^(?:y )?(?:(?:dime|muestrame|(?:solo )?quiero (?:saber|ver)|cuales son) )?(?:(?:los|las|sus|tus) )?(?:precios|tarifas|costos|valores)(?: (?:por favor|porfa))?$|\b(?:precios|tarifas|costos|valores) (?:que )?(?:maneja[ns]|tiene[ns]|ofrece[ns])\b/;
const MORE_PRICES = /^(?:ver )?mas (?:precios|tarifas|costos|valores)$/;
const MORE_SERVICES = new Set([
  'otro', 'otra', 'otros', 'otras', 'otro servicio', 'otros servicios', 'otra opcion', 'otras opciones',
  'mas', 'ver mas', 'algo mas', 'mas servicios', 'mas opciones', 'ver mas servicios', 'ver mas opciones',
  'otra cosa', 'otras cosas', 'algo diferente', 'algo distinto', 'otra alternativa', 'otras alternativas',
]);
const CHANGE_DATE = /\b(otro dia|otra fecha|dia distinto|fecha distinta|cambiar (el dia|la fecha))\b/;
const MORE_TIMES = /\b(otra hora|otro horario|otro cupo|mas cupos|mas horarios)\b/;
const CATALOG_PAGE_SIZE = 10;
const DAYS_TO_CHECK = 7;
const DAY_OPTIONS_LIMIT = 3;
const MAX_REPLY_LENGTH = 2000;
const LOCAL_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const FRUSTRATION = /\b(?:no me (?:estas )?entiendes|no me estas entendiendo|llevo rato intentando|ya es la tercera vez que pregunto)\b/;
const GREETING = /\b(hol+a+|holi+|hey|ey|alo|saludos|que mas|que tal|que hubo|quiubo|buen(?:os)? dia+s?|(?:muy )?buenas+(?: tardes| noches)?)\b/g;
const HOW_ARE_YOU = /\b(como (?:esta[sn]?(?: tu| usted(?:es)?)?|te va|les va|vas|va todo)|que tal estas|todo bien)(?: hoy)?\b/;
const THANKS = /^(?:(?:listo|perfecto|vale|bueno|ok|entendido|de acuerdo) )?(?:muchas |muchisimas |mil )?gracias(?: por (?:la ayuda|tu ayuda|la informacion|atenderme)| igual)?$/;
const FAREWELL = /^(?:(?:muchas )?gracias )?(?:chao|chau|adios|hasta (?:luego|pronto|manana)|que (?:tengas|tengan) (?:un )?buen dia)$/;
const HELP = /^(?:(?:hola|buenas) )?(?:(?:me )?puede[ns]? (?:ayudar|orientar)(?: porfa| por favor)?|necesito ayuda|quien habla|quien eres|que puedes hacer)$/;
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

function matchProfessional(query, professionals) {
  const exact = matchName(query, professionals);
  if (exact) return exact;
  const firstName = query.match(/\bcon ([a-z]+)\b/)?.[1];
  const matching = firstName ? professionals.filter(({ name }) => normalize(name).split(' ')[0] === firstName) : [];
  return matching.length === 1 ? matching[0] : undefined;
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
  const number = query.match(/^(?:(?:quiero|elijo|prefiero|dame|me sirve) )?(?:(?:el|la) )?(?:(?:opcion|numero|corte|servicio|dia) )?(?:numero )?(\d{1,2})$/);
  if (number) return Number(number[1]) - 1;
  const ordinal = query.replace(/^(el|la|opcion) /, '').replace(/ dia$/, '');
  if (ordinal === 'primer' || ordinal === 'tercer') return ORDINALS.indexOf(`${ordinal}o`);
  return ORDINALS.indexOf(ordinal.replace(/a$/, 'o'));
}

const serviceNames = new Intl.ListFormat('es-CO', { type: 'disjunction' });

function findFaqCandidates(articles, query) {
  const terms = new Set(query.split(' ').filter((word) => word.length >= 4));
  return articles.map(({ aliases }, index) => {
    const words = new Set(aliases.flatMap((alias) => normalize(alias).split(' ')));
    const score = [...terms].filter((word) => words.has(word)).length;
    return { id: String(index + 1), topics: aliases.slice(0, 2).map((alias) => alias.slice(0, 80)), score };
  }).sort((a, b) => b.score - a.score).slice(0, 12).map(({ id, topics }) => ({ id, topics }));
}

function quote(service, professional, { pricesOnly = false } = {}) {
  const rates = professional ? [professional] : service.professionals.length ? service.professionals : [service];
  const prices = [...new Set(rates.map((rate) => rate.priceFormatted).filter(Boolean))];
  const shownPrices = pricesOnly && prices.length > 3 ? [...prices.slice(0, 3), '…'] : prices;
  const result = [professional ? `${service.name} con ${professional.name}` : service.name];
  if (prices.length) result.push(prices.length > 1 ? `tarifas según profesional (${shownPrices.join(' / ')})` : prices[0]);
  else if (pricesOnly) result.push('precio por consultar');
  if (pricesOnly) return result.join(' · ');

  const durations = [...new Set(rates.map((rate) => rate.durationMinutes).filter(Number.isFinite))];
  const deposits = [...new Set(rates.map((rate) => Number(rate.depositAmount) > 0 ? rate.depositFormatted : null))];
  if (durations.length) result.push(`${durations.sort((a, b) => a - b).join(' / ')} min`);
  if (deposits.length > 1) result.push('anticipo según profesional');
  else if (deposits[0]) result.push(`anticipo ${deposits[0]}`);
  return result.join(' · ');
}

function listSlots(available, service, branches, part, times) {
  const slots = new Map();
  const rates = new Map(service.professionals.map((professional) => [professional.id, professional]));
  for (const professional of available.professionals) {
    for (const slot of professional.slots) {
      if (!LOCAL_TIME.test(slot.localTime)) continue;
      if ((part === 'morning' && slot.localTime >= '12:00')
        || (part === 'afternoon' && (slot.localTime < '12:00' || slot.localTime >= '18:00'))
        || (part === 'evening' && slot.localTime < '18:00')) continue;
      if (times && !times.includes(slot.localTime)) continue;
      const label = branches[slot.branchId];
      const price = rates.get(professional.professionalId)?.priceFormatted;
      const line = [slot.localTime, professional.name, label, price].filter(Boolean).join(' · ');
      if (!slots.has(line)) slots.set(line, { time: slot.localTime, line });
    }
  }
  return [...slots.values()].sort((a, b) => a.time.localeCompare(b.time));
}

async function availableDays(backend, service, query, branches, today, part, times) {
  const days = [];
  for (let index = 0; index < DAYS_TO_CHECK && days.length < DAY_OPTIONS_LIMIT; index++) {
    const date = addDays(today, index);
    const available = await backend.availability({ ...query, date });
    const first = listSlots(available, service, branches, part, times)[0];
    if (first) days.push({ date, first: first.line });
  }
  return days;
}

function handoff(reason, message = 'Pasé tu consulta a recepción. Una persona podrá continuar por aquí.') {
  return { text: message, handoff: reason, context: {} };
}
const answer = (text, context = {}) => ({ text: text.slice(0, MAX_REPLY_LENGTH), context });
const welcome = '¡Hola! Soy el asistente de citas. ¿En qué te puedo ayudar?';
const thanks = '¡Con gusto! Aquí estoy si necesitas algo más.';
const farewell = '¡Hasta luego! Que estés bien.';

function listCatalog(services, context, { more = false, prices = false } = {}) {
  if (!services.length) return handoff('Catálogo vacío');
  const offset = more && prices === Boolean(context.catalogWithPrices) && context.catalogOffset !== undefined
    ? context.catalogOffset + (context.serviceOptions?.length ?? CATALOG_PAGE_SIZE) : 0;
  const onlyService = more && !prices && services.length === 1 ? services[0] : undefined;
  const current = { ...context, clarificationAsked: undefined };
  if (onlyService) return answer(`Por ahora solo ofrecemos ${onlyService.name}.`, current);
  if (offset >= services.length) {
    return answer(prices ? 'Ya te mostré todos los precios del catálogo.' : 'Ya te mostré todos los servicios disponibles.', current);
  }
  const heading = prices ? (offset ? 'Más precios de servicios' : 'Precios de los servicios')
    : (offset ? 'Más servicios disponibles' : 'Servicios disponibles');
  const morePrompt = 'El catálogo tiene más servicios. Si buscas algo en particular, dime qué necesitas.';
  let remaining = MAX_REPLY_LENGTH - heading.length - morePrompt.length - 2;
  const lines = [];
  const page = services.slice(offset, offset + CATALOG_PAGE_SIZE);
  for (const service of page) {
    const label = prices ? quote(service, undefined, { pricesOnly: true }) : service.name;
    const line = `• ${label}`;
    if (line.length > remaining) {
      if (!lines.length) lines.push(`${line.slice(0, remaining - 1)}…`);
      break;
    }
    lines.push(line);
    remaining -= line.length + 1;
  }
  const tail = offset + lines.length < services.length ? [morePrompt] : [];
  return answer([heading, ...lines, ...tail].join('\n'), {
    pending: context.pending,
    date: context.date,
    part: context.part,
    times: context.times,
    searchDays: context.searchDays,
    branchId: context.branchId,
    catalogOffset: offset,
    catalogWithPrices: prices,
    serviceOptions: page.slice(0, lines.length).map(({ id }) => id),
  });
}

export function createAssistant({ backend, knowledge = { articles: [], branches: {} }, timezone, bookingUrl, interpret }) {
  const booking = bookingUrl
    ? `Completa la reserva en la app del negocio: ${bookingUrl}`
    : 'Para confirmar la cita, escribe «hablar con una persona» y recepción te ayudará.';
  return {
    async respond(text, previous = {}, now = new Date(), { shortcut = false, slotId } = {}) {
      const query = correctChatSpelling(normalize(text));
      if (slotId) {
        const { slotOptions, date, serviceId, ...rest } = previous;
        const option = slotOptions?.find(({ id }) => id === slotId);
        if (!option || !serviceId || !validDate(date) || date < dateInZone(now, timezone)) {
          return answer('La lista de horarios ya cambió. Escribe «ver cupos» para consultar las opciones actuales.', previous);
        }
        const { time, professionalId, branchId } = option;
        try {
          const available = await backend.availability({ serviceId, date, professionalId, branchId });
          const professional = available.professionals.find((item) => item.professionalId === professionalId
            && item.slots.some((slot) => slot.localTime === time && slot.branchId === branchId));
          const context = { ...rest, serviceId, date };
          if (!professional) return answer('Ese horario ya no está disponible. Escribe «ver cupos» para consultar otras opciones.', context);
          return answer(`El cupo del ${formatCalendarDate(date)} a las ${time} con ${professional.name} está disponible. La cita queda pendiente de confirmación. ${booking}`,
            { ...context, professionalId, branchId, pending: 'booking' });
        } catch {
          return handoff('Falló la verificación del horario', 'No pude volver a verificar el horario en la agenda. Pasé tu consulta a recepción.');
        }
      }
      if (THANKS.test(query)) return answer(thanks);
      if (FAREWELL.test(query)) return answer(farewell);
      if (DECLINE.test(query)) return answer('Entendido. Aquí estoy si necesitas algo más.');
      const bookingQuery = query.replace(NEGATED_BOOKING, '').trim();
      const wantsBooking = BOOK.test(bookingQuery);
      const informationOnly = !wantsBooking && (bookingQuery !== query || INFORMATION_REQUEST.test(bookingQuery));
      const context = informationOnly && previous.pending === 'booking' ? { ...previous, pending: 'availability' } : previous;
      const scheduleQuery = bookingQuery.replace(INFORMATION_REQUEST, '').trim().replace(/^si /, '');
      if (informationOnly && !scheduleQuery) {
        const nextDay = context.date ? 'Puedes decirme otra fecha.' : '¿Qué día quieres consultar?';
        return answer(`Claro. Te puedo mostrar los horarios disponibles. ${nextDay}`, { ...context, pending: 'availability', clarificationAsked: undefined });
      }
      if (BOOKING_STATUS.test(query)) {
        const dateNeeded = !context.date && context.availableDays?.length ? ` ¿Qué día prefieres entre ${formatCalendarOptions(context.availableDays)}?` : '';
        return answer(`En este chat solo puedo consultar cupos. La cita se confirma al completar la reserva. ${booking}${dateNeeded}`, { ...context, clarificationAsked: undefined });
      }
      if (!text.trim() || HUMAN.test(bookingQuery.replace(NEGATED_HANDOFF, ''))) return handoff(query ? 'Solicitó recepción' : 'Mensaje sin texto');
      if (FRUSTRATION.test(query)) return handoff('El cliente necesita atención personal', 'Entiendo que esto ha sido frustrante. Pasé tu consulta a recepción para que una persona te ayude.');
      const afterGreeting = query.replace(HOW_ARE_YOU, '').replace(GREETING, '').trim();
      if (!afterGreeting || /^(?:parce|parcero|amig[oa])$/.test(afterGreeting) || HELP.test(afterGreeting)) {
        const greeting = HOW_ARE_YOU.test(query) ? '¡Bien, gracias! ¿En qué te puedo ayudar?' : welcome;
        return answer(greeting, { ...context, clarificationAsked: undefined });
      }
      const article = knowledge.articles.find(({ aliases }) => aliases.some((alias) => mentions(query, alias)));
      if (article) return answer(article.answer, { ...context, clarificationAsked: undefined });

      try {
        const today = dateInZone(now, timezone);
        const mentionedDate = requestedDate(text, query, today);
        const mentionedTimes = requestedTime(text, query);
        const mentionedPart = requestedPart(query);
        const changeDate = mentionedDate === undefined && CHANGE_DATE.test(query);
        const dayChoice = context.serviceId ? context.availableDays?.[selectedIndex(query)] : undefined;
        const moreTimes = MORE_TIMES.test(query);
        const explicitPriceList = PRICE_LIST.test(query);
        const asksPrice = explicitPriceList || PRICE.test(query);
        const asksCatalog = CATALOG.test(query);
        const acceptsAnotherDay = context.offeredSlots?.length === 0 && AGREES.test(query);
        const searchDays = mentionedDate === undefined && !changeDate
          && (AVAILABLE_DAYS.test(query) || acceptsAnotherDay || (context.searchDays && !context.serviceId && !asksCatalog && !asksPrice && !wantsBooking));
        const wantsSlots = AVAILABLE.test(query) || mentionedDate !== undefined || mentionedTimes || mentionedPart || changeDate || moreTimes || searchDays || dayChoice;
        const localIntent = asksCatalog && !wantsSlots && !asksPrice ? 'catalog'
          : wantsBooking ? 'booking' : wantsSlots ? 'availability' : asksPrice ? 'price' : null;
        const classify = shortcut ? undefined : interpret;
        const { categories } = await backend.catalog();
        const services = categories.flatMap(({ services }) => services).filter(({ name }) => typeof name === 'string')
          .map((service) => ({ ...service, professionals: service.professionals ?? [] }));
        const alternative = query.replace(/^(?:no(?: gracias)? |gracias )?(?:que )?/, '')
          .replace(/^(?:quiero|quisiera|muestrame|dame|hay|tiene[ns]?) /, '')
          .replace(/^algun[oa] | (?:ofrecen|manejan|hay|tiene[ns]?)$/g, '');
        const morePrices = MORE_PRICES.test(alternative);
        const more = morePrices || MORE_SERVICES.has(alternative);
        if (more || localIntent === 'catalog') {
          return listCatalog(services, context, { more, prices: morePrices || (more && context.catalogWithPrices) });
        }

        const selected = context.serviceOptions?.[selectedIndex(query)];
        const choice = selected ? services.find(({ id }) => id === selected) : undefined;
        const matches = choice ? [choice] : matchServices(query, services);
        const allPrices = EVERY_SERVICE.test(query)
          || (!matches.length && (explicitPriceList || asksCatalog || GENERAL_PRICES.test(query)));
        if (asksPrice && allPrices && !wantsSlots && !wantsBooking) return listCatalog(services, context, { prices: true });
        const soleService = localIntent === 'availability' && services.length === 1
          && SCHEDULE_DETAILS.test(scheduleQuery.replace(SCHEDULE_PREFIX, '')) ? services[0] : undefined;
        const needsService = !context.serviceId && !context.serviceOptions?.length;
        const namedService = matches.length === 1 && normalize(matches[0].name) === query;
        const needsInterpretation = classify && !soleService && !choice && !namedService
          && (!localIntent || (matches.length !== 1 && needsService));
        const faqCandidates = needsInterpretation && !localIntent && knowledge.articles.length ? findFaqCandidates(knowledge.articles, query) : undefined;
        const prediction = needsInterpretation ? await classify({
            text,
            today,
            serviceNames: services.slice(0, 30).map(({ name }) => name),
            professionalNames: [...new Set((matches.length ? matches : services.slice(0, 30))
              .flatMap(({ professionals }) => professionals.map(({ name }) => name)))].slice(0, 30),
            selectedService: services.find(({ id }) => id === context.serviceId)?.name,
            selectedDate: context.date,
            pending: localIntent ?? context.pending,
            faqCandidates,
          }) : undefined;
        if (prediction?.intent === 'human') return handoff('La consulta requiere recepción');
        if (!localIntent) {
          if (prediction?.intent === 'greeting') return answer(welcome, { ...context, clarificationAsked: undefined });
          if (prediction?.intent === 'thanks') return answer(thanks);
          if (prediction?.intent === 'farewell') return answer(farewell);
          if (prediction?.intent === 'faq' && faqCandidates?.some(({ id }) => id === prediction.faqId)) {
            const article = knowledge.articles[Number(prediction.faqId) - 1];
            if (article) return answer(article.answer, { ...context, clarificationAsked: undefined });
          }
        }
        const mentionedService = matches.length === 1 ? matches[0]
          : prediction?.service ? services.find(({ name }) => normalize(name) === normalize(prediction.service)) : undefined;
        const predictedIntent = ['price', 'availability', 'booking', 'catalog'].includes(prediction?.intent) ? prediction.intent : null;
        const intent = localIntent ?? predictedIntent
          ?? (matches.length || mentionedService ? context.pending ?? 'price' : null);
        const service = mentionedService ?? (matches.length === 0 ? services.find(({ id }) => id === context.serviceId) ?? soleService : undefined);

        if (intent === 'catalog') return listCatalog(services, context);
        if (!intent) {
          if (context.clarificationAsked) return handoff('Consulta sin una respuesta disponible');
          return answer('¿Me cuentas un poco más sobre lo que necesitas? Así puedo ayudarte mejor.',
            { ...context, clarificationAsked: true });
        }
        const branch = Object.entries(knowledge.branches).find(([, name]) => mentions(query, name))?.[0];
        const date = changeDate ? null : mentionedDate === undefined ? dayChoice ?? validDate(prediction?.date) ?? context.date : mentionedDate;
        const sameDate = !context.date || date === context.date;
        const part = mentionedPart ?? prediction?.part ?? (sameDate || changeDate ? context.part : undefined);
        const predictedTime = prediction?.time && LOCAL_TIME.test(prediction.time) ? [prediction.time] : undefined;
        const times = mentionedTimes ?? predictedTime ?? (sameDate && !changeDate && !moreTimes ? context.times : undefined);
        const selection = { branchId: branch ?? context.branchId, date, part, times };
        const pending = intent === 'availability' && context.pending === 'booking' ? 'booking' : intent;
        if (!service) {
          const choices = matches.length ? matches.slice(0, 6)
            : services.filter(({ id }) => context.serviceOptions?.includes(id));
          const question = pending === 'booking' ? '¿Para qué servicio quieres reservar?' : '¿Para qué servicio?';
          return choices.length
            ? answer(`${question} Por ejemplo, ${serviceNames.format(choices.slice(0, 3).map(({ name }) => name))}.`,
              { ...selection, pending, searchDays, catalogOffset: matches.length ? undefined : context.catalogOffset, serviceOptions: choices.map(({ id }) => id) })
            : answer(question, { ...selection, pending, searchDays });
        }
        const requestedProfessional = matchProfessional(query, service.professionals)
          ?? service.professionals.find(({ name }) => prediction?.professional && normalize(name) === normalize(prediction.professional));
        if (prediction?.professional && !requestedProfessional) {
          return answer(`No encontré a ese profesional para ${service.name}. ¿Quieres que revise los horarios del equipo?`,
            { ...selection, serviceId: service.id, pending });
        }
        const professional = requestedProfessional
          ?? service.professionals.find(({ id }) => id === context.professionalId);
        const next = { serviceId: service.id, professionalId: professional?.id, branchId: selection.branchId };
        if (intent === 'price') {
          const continuing = context.pending === 'booking';
          return answer(quote(service, professional) + '\nSi quieres ver cupos, dime para qué día.',
            continuing ? { ...selection, ...next, pending: 'booking' } : next);
        }

        if (searchDays) {
          if (mentionedTimes?.length === 0) return answer('¿A qué hora? Indícame una hora válida, por ejemplo 15:00.', { ...next, pending });
          const filters = context.searchDays ? { part, times } : { part: mentionedPart, times: mentionedTimes };
          const days = await availableDays(backend, service, next, knowledge.branches, today, filters.part, filters.times);
          const nextContext = { ...next, ...filters, pending, availableDays: days.map(({ date }) => date), date: days.length === 1 ? days[0]?.date : undefined };
          if (!days.length) return answer(`No encontré cupos para ${service.name} en los próximos ${DAYS_TO_CHECK} días con esas opciones. Indícame otra fecha para revisar.`, nextContext);
          return answer([
            `Próximos días con cupos para ${service.name}`,
            ...days.map(({ date, first }) => `• ${formatCalendarDate(date)} · ${first}`),
            '¿Qué día y a qué hora te queda bien?',
          ].join('\n'), nextContext);
        }

        if (!date || date < today || date > addDays(today, 60)) {
          const days = mentionedDate === undefined && !changeDate && service.id === context.serviceId ? context.availableDays : undefined;
          const options = days?.length ? ` Tengo horarios para ${formatCalendarOptions(days)}.`
            : ` Dime un día de la semana o una fecha, por ejemplo «${formatCalendarDate(addDays(today, 1))}». Puedo revisar los próximos 60 días.`;
          return answer(`¿Para qué día?${options}`, { ...next, part, times, pending, availableDays: days });
        }
        if (times?.length === 0) return answer('¿A qué hora? Indícame una hora válida, por ejemplo 15:00.', { ...next, date, part, pending });
        const available = await backend.availability({ ...next, date });
        const dateLabel = formatCalendarDate(date);
        const alreadyOffered = moreTimes && date === context.date && service.id === context.serviceId ? context.offeredSlots ?? [] : [];
        const slots = listSlots(available, service, knowledge.branches, part, times)
          .filter(({ line }) => !alreadyOffered.includes(line)).slice(0, 5);
        const availableContext = { ...next, date, part, pending, offeredSlots: [...alreadyOffered, ...slots.map(({ line }) => line)] };
        if (!slots.length) {
          const missing = moreTimes ? 'Ya te mostré los cupos disponibles con esas opciones.'
            : `No encontré cupos para ${service.name} el ${dateLabel} con esas opciones.`;
          const alternatives = !moreTimes && (times || part) ? listSlots(available, service, knowledge.branches).slice(0, 3) : [];
          if (alternatives.length) {
            return answer([missing, 'Ese día tengo estos otros horarios:', ...alternatives.map(({ line }) => `• ${line}`), 'Puedes elegir uno o preguntar qué otros días hay.'].join('\n'), availableContext);
          }
          return answer(`${missing} ¿Quieres consultar otro día?`, availableContext);
        }
        const choseTime = !informationOnly && times?.length && slots.length === 1 && (CHOOSE_SLOT.test(query) || pending === 'booking');
        const bookingHint = pending === 'booking' || choseTime ? booking
          : bookingUrl && !informationOnly ? `Si quieres reservar, puedes hacerlo en la app del negocio: ${bookingUrl}` : undefined;
        return answer([
          `Cupos para ${service.name} el ${dateLabel} (${available.timezone})`,
          ...slots.map(({ line }) => `• ${line}`),
          ...(asksPrice ? [quote(service, professional)] : []),
          ...(choseTime ? ['El cupo está disponible. La cita queda pendiente de confirmación.'] : []),
          ...(bookingHint ? [bookingHint] : []),
        ].join('\n'), availableContext);
      } catch {
        return handoff('Falló la consulta de catálogo o agenda', 'No pude verificar la información en la agenda. Pasé tu consulta a recepción.');
      }
    },
  };
}
