const DAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const HOURS = ['cero', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce'];
const has = (query, phrase) => ` ${query} `.includes(` ${phrase} `);
const pad = (number) => String(number).padStart(2, '0');

export function dateInZone(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone,
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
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
  const spoken = query.match(/\b(?:a las?|tipo|sobre las?) ([a-z0-9]+)\b/);
  if (!spoken) return undefined;
  const hour = /^\d+$/.test(spoken[1]) ? Number(spoken[1]) : HOURS.indexOf(spoken[1]);
  const after = query.slice(spoken.index + spoken[0].length);
  return readings(hour, 0, after.match(/^ (a ?m|p ?m|de la manana|de la tarde|de la noche)\b/)?.[1], false);
}
