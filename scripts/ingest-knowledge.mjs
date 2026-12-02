import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createStaffBackendClient } from '../src/backend.mjs';

const MAX_ARTICLES = 300;
const MAX_ANSWER = 1_000;
const key = (question, branch) => JSON.stringify([branch ?? null, question.trim().toLowerCase()]);

export function readArticles(file) {
  const path = resolve(file);
  const extension = extname(path).toLowerCase();
  if (statSync(path).size > 20_000_000) throw new Error('El archivo supera 20 MB.');
  if (extension === '.json') {
    const json = JSON.parse(readFileSync(path, 'utf8'));
    return validateArticles(Array.isArray(json) ? json : json?.articles);
  }
  if (!['.txt', '.md', '.pdf'].includes(extension)) throw new Error('Usa un archivo .json, .txt, .md o .pdf.');
  let text;
  if (extension === '.pdf') {
    try {
      text = execFileSync('pdftotext', ['-enc', 'UTF-8', path, '-'], { encoding: 'utf8', timeout: 15_000, maxBuffer: 800_000, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('Para leer PDF instala pdftotext (Poppler) o exporta el documento a .txt.');
      throw new Error('No se pudo extraer el texto del PDF.');
    }
  } else {
    text = readFileSync(path, 'utf8');
  }
  const title = basename(path, extension).trim().slice(0, 160) || 'Documento';
  const clean = text.replace(/\s+/g, ' ').trim();
  const articles = [];
  for (let chunk = clean; chunk;) {
    const boundary = chunk.length <= MAX_ANSWER ? chunk.length : chunk.lastIndexOf(' ', MAX_ANSWER);
    const end = boundary > 0 ? boundary : MAX_ANSWER;
    articles.push({ question: `${title} · Parte ${articles.length + 1}`, answer: chunk.slice(0, end) });
    if (articles.length > MAX_ARTICLES) break;
    chunk = chunk.slice(end).trimStart();
  }
  return validateArticles(articles);
}

function validateArticles(articles) {
  if (!Array.isArray(articles) || !articles.length || articles.length > MAX_ARTICLES) {
    throw new Error('El archivo debe contener entre 1 y 300 artículos.');
  }
  const seen = new Set();
  const controls = /[\u0000-\u001f\u007f]/;
  const valid = (value, min, max) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
  const line = (value, min, max) => valid(value, min, max) && !controls.test(value.trim());
  return articles.map((row, index) => {
    const question = row?.question ?? row?.aliases?.[0];
    const { answer, aliases = [], branchId = null } = row ?? {};
    if (!line(question, 3, 200) || !valid(answer, 2, MAX_ANSWER) || controls.test(answer.trim().replace(/[\r\n\t]/g, ' '))
      || !Array.isArray(aliases) || aliases.length > 10 || aliases.some((alias) => !line(alias, 2, 120))
      || (branchId !== null && (typeof branchId !== 'string' || !/^[1-9]\d{0,19}$/.test(branchId) || BigInt(branchId) > 18_446_744_073_709_551_615n))) {
      throw new Error(`Revisa los campos del artículo ${index + 1}.`);
    }
    const entry = key(question, branchId);
    if (seen.has(entry)) throw new Error(`Pregunta duplicada en el artículo ${index + 1}.`);
    seen.add(entry);
    return { question: question.trim(), answer: answer.trim(), aliases: aliases.map((alias) => alias.trim()), branchId };
  });
}

export async function importDrafts(articles, backend) {
  const existing = await backend.articles();
  if (!Array.isArray(existing?.data)) throw new Error('No se pudo verificar la lista de artículos del negocio.');
  const present = new Set(existing.data.map(({ question, branch }) => key(question, branch?.id)));
  let created = 0;
  for (const article of articles) {
    const id = key(article.question, article.branchId);
    if (present.has(id)) continue;
    await backend.createDraftArticle(article);
    present.add(id);
    created++;
  }
  return { created, skipped: articles.length - created };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { positionals: [file, ...rest], values } = parseArgs({ allowPositionals: true, options: { apply: { type: 'boolean' } } });
    if (!file || rest.length) throw new Error('Usa npm run knowledge:import -- ARCHIVO [--apply].');
    const articles = readArticles(file);
    if (values.apply) {
      const backend = createStaffBackendClient({ baseUrl: process.env.CHATBOT_BACKEND_URL, token: process.env.CHATBOT_BACKEND_STAFF_TOKEN });
      const result = await importDrafts(articles, backend);
      console.log(`${result.created} borradores creados y ${result.skipped} artículos existentes omitidos.`);
    } else {
      console.log(`${articles.length} artículos válidos.`);
      for (const { question } of articles) console.log(`• ${question}`);
      console.log('Usa --apply para guardarlos como borradores en el backend.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
