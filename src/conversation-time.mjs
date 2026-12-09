const DAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const HOURS = ['cero', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce'];
const DAY_COUNTS = [...HOURS, 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte'];
const CHAT_SPELLINGS = new Map(Object.entries({
  q: 'que', k: 'que', ke: 'que', d: 'de', xq: 'por que', pq: 'por que',
  duespues: 'despues', dispnible: 'disponible', dispnibles: 'disponibles', disponivle: 'disponible', disponivles: 'disponibles',
  reserbar: 'reservar', recervar: 'reservar', rezervar: 'reservar', reserba: 'reserva', reserbado: 'reservado',
  maniana: 'manana', mna: 'manana', mnn: 'manana', oy: 'hoy', precos: 'precios',
  servcio: 'servicio', servcios: 'servicios', orarios: 'horarios', tienens: 'tienen',
}));
for (const word of ['tienes', 'tienen', 'fecha', 'disponible', 'disponibles', 'cupos', 'horario', 'horarios',
  'reserva', 'reservar', 'reservado', 'agendar', 'manana', 'despues', 'servicio', 'servicios',
  'valores', 'precio', 'precios', 'quiero', 'corte', 'clasico', 'manicure']) {
  for (let index = 0; index < word.length - 1; index++) {
    const typo = word.slice(0, index) + word.charAt(index + 1) + word.charAt(index) + word.slice(index + 2);
    if (typo !== word && !CHAT_SPELLINGS.has(typo)) CHAT_SPELLINGS.set(typo, word);
  }
}
const has = (query, phrase) => ` ${query} `.includes(` ${phrase} `);
const pad = (number) => String(number).padStart(2, '0');
const calendarDateLabel = new Intl.DateTimeFormat('es-CO', { dateStyle: 'full', timeZone: 'UTC' });
const calendarDateList = new Intl.ListFormat('es-CO', { type: 'disjunction' });

export function correctChatSpelling(query) {
  return query.replace(/\b[a-z]+\b/g, (word) => CHAT_SPELLINGS.get(word) ?? word);
}

export function dateInZone(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone,
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// The calendar day is already local to the business. UTC preserves that day when formatting its label.
export function formatCalendarDate(day) {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) ? calendarDateLabel.format(date).replace(',', '') : day;
}

export function formatCalendarOptions(days) {
  return calendarDateList.format(days.map(formatCalendarDate));
}

export function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return null;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : null;
}

export function addDays(day, amount) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function calendarDate(day, month, year, today) {
  const currentYear = today.slice(0, 4);
  const suffix = `-${pad(month)}-${pad(day)}`;
  const date = validDate(`${year ?? currentYear}${suffix}`);
  if (year || !date || date >= today) return date;
  const nextYear = validDate(`${Number(currentYear) + 1}${suffix}`);
  return nextYear && nextYear <= addDays(today, 60) ? nextYear : date;
}

// Null signals an explicit invalid date. Undefined means the customer supplied no date.
export function requestedDate(text, query, today) {
  const iso = text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (iso) return validDate(iso);
  const numeric = text.match(/\b\d+\/[\d/]*/)?.[0];
  if (numeric) {
    const [day, month, year, extra] = numeric.split('/');
    if (!/^\d{1,2}$/.test(day ?? '') || !/^\d{1,2}$/.test(month ?? '') || (year !== undefined && !/^\d{4}$/.test(year)) || extra !== undefined) return null;
    return calendarDate(day, month, year, today);
  }
  const named = query.match(/\b(\d{1,2}) de ([a-z]+)\b/);
  const month = MONTHS.indexOf(named?.[2]) + 1;
  if (named && month) {
    const after = query.slice(named.index + named[0].length);
    return calendarDate(named[1], month, after.match(/^(?: de | del | )(\d{4})\b/)?.[1], today);
  }
  const relative = query.match(/\b(?:dentro de|despues de|de aqui a|en) (\d+|[a-z]+) (dias?|semanas?)\b/)
    ?? query.match(/\b(\d+|[a-z]+) (dias?|semanas?) (?:despues|mas tarde)\b/);
  if (relative) {
    const [, count, unit] = relative;
    const days = (/^\d+$/.test(count) ? Number(count) : DAY_COUNTS.indexOf(count === 'un' ? 'una' : count))
      * (unit.startsWith('semana') ? 7 : 1);
    if (days >= 0) return days <= 60 ? addDays(today, days) : null;
  }
  if (has(query, 'pasado manana')) return addDays(today, 2);
  if (has(query, 'ayer')) return addDays(today, -1);
  if (has(query.replace(/\b(por|en|de) la manana\b/g, ''), 'manana')) return addDays(today, 1);
  if (has(query, 'hoy')) return today;
  const weekday = DAYS.findIndex((day) => has(query, day));
  if (weekday < 0) return undefined;
  const current = new Date(`${today}T00:00:00Z`).getUTCDay();
  const offset = (7 + weekday - current) % 7;
  return addDays(today, offset || (has(query, 'proximo') || has(query, 'siguiente') ? 7 : 0));
}

export function requestedPart(query) {
  if (/\b((por|en|de) la manana|temprano)\b/.test(query)) return 'morning';
  if (has(query, 'tarde')) return 'afternoon';
  if (has(query, 'noche')) return 'evening';
}

function readings(hour, minute, qualifier, is24Hour) {
  if (hour > 23 || minute > 59 || hour < 0) return [];
  const period = qualifier?.replace(/[.\s]/g, '').toLowerCase();
  if (period && hour > 12) return [];
  if (period === 'am' || period === 'delamanana') return [`${pad(hour % 12)}:${pad(minute)}`];
  if (period) return [`${pad((hour % 12) + 12)}:${pad(minute)}`];
  if (is24Hour || hour === 0 || hour > 12) return [`${pad(hour)}:${pad(minute)}`];
  return [hour % 12, (hour % 12) + 12].map((candidate) => `${pad(candidate)}:${pad(minute)}`);
}

export function requestedTime(text, query) {
  const colon = text.match(/\b(\d{1,2}):(\d{2})(?!\d)/);
  if (colon) {
    const after = text.slice(colon.index + colon[0].length).trimStart();
    return readings(Number(colon[1]), Number(colon[2]), after.match(/^[ap][ .]*m\b/i)?.[0], true);
  }
  if (/\b(?:al mediodia|a medio dia)\b/.test(query)) return ['12:00'];
  const spoken = query.match(/\b(\d{1,2})(?=[ap]m\b)/)
    ?? query.match(/\b(?:a las?|tipo|sobre las?) ([a-z0-9]+)\b/)
    ?? query.match(/\b(?:de|dame) las? (\d{1,2}|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\b/)
    ?? query.match(/^(?:(?:y|o) )?las (\d{1,2})$/)
    ?? query.match(/\b(\d{1,2})(?= ?[ap] ?m\b)/);
  if (!spoken) return undefined;
  const hour = /^\d+$/.test(spoken[1]) ? Number(spoken[1]) : HOURS.indexOf(spoken[1]);
  const after = query.slice(spoken.index + spoken[0].length);
  return readings(hour, 0, after.match(/^ ?(a ?m|p ?m|de la manana|de la tarde|de la noche)\b/)?.[1], false);
}
