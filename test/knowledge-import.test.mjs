import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStaffBackendClient } from '../src/backend.mjs';
import { importDrafts, readArticles } from '../scripts/ingest-knowledge.mjs';

test('fragmenta texto y valida el lote antes de enviar artículos', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'chatbot-faq-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'Politicas.txt');
  const contents = 'Una política de prueba. '.repeat(90).trim();
  writeFileSync(file, contents);
  const articles = readArticles(file);
  assert.ok(articles.length > 1);
  assert.ok(articles.every(({ answer }) => answer.length <= 1_000));
  assert.equal(articles.map(({ answer }) => answer).join(' '), contents);

  const invalid = join(directory, 'invalid.json');
  writeFileSync(invalid, JSON.stringify([{ question: 'Pregunta válida', answer: 'x\u0001y' }]));
  assert.throws(() => readArticles(invalid), /artículo 1/);
});

test('importa exclusivamente borradores nuevos por la API de MySQL', async () => {
  const requests = [];
  const backend = createStaffBackendClient({
    baseUrl: 'http://127.0.0.1:4000', token: 'token-test',
    fetchImpl: async (url, options) => {
      assert.equal(url.pathname, '/api/v1/assistant/articles');
      assert.equal(options.headers.Authorization, 'Bearer token-test');
      if (!options.method) return Response.json({ data: [{ question: '¿Dónde quedan?', branch: null }] });
      assert.equal(options.method, 'POST');
      requests.push(JSON.parse(options.body));
      return Response.json({ id: '1' }, { status: 201 });
    },
  });
  const result = await importDrafts([
    { question: '¿DÓNDE QUEDAN?', answer: 'Ya estaba', aliases: [], branchId: null },
    { question: '¿Cómo llegar?', answer: 'Una guía de prueba.', aliases: [], branchId: '1', status: 'published' },
  ], backend);
  assert.deepEqual(result, { created: 1, skipped: 1 });
  assert.deepEqual(requests, [{ question: '¿Cómo llegar?', answer: 'Una guía de prueba.', aliases: [], branchId: '1', status: 'draft' }]);
});
