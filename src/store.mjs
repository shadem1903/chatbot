import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
const STALE_SEND_MS = 60_000;
const READY_MESSAGES = `
  FROM messages m JOIN contacts c ON c.id = m.contact_id
  WHERE m.state = 'pending' AND (
    m.source <> 'customer' OR c.mode <> 'bot'
    OR EXISTS (
      SELECT 1 FROM messages b WHERE b.contact_id = m.contact_id
      AND b.state = 'pending' AND b.source = 'customer' AND b.interaction = 'shortcut'
    )
    OR NOT EXISTS (
      SELECT 1 FROM messages recent WHERE recent.contact_id = m.contact_id
      AND recent.state = 'pending' AND recent.source = 'customer' AND recent.received_at > ?
    )
  )`;

export function openStore({ path, tenantSlug, phoneNumberId }) {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    closeSync(openSync(path, 'a', 0o600));
  }
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      tenant_slug TEXT NOT NULL,
      phone_number_id TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY,
      bsuid TEXT UNIQUE,
      phone TEXT,
      mode TEXT NOT NULL DEFAULT 'bot' CHECK (mode IN ('bot', 'waiting', 'human')),
      assigned_to TEXT,
      handoff_reason TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      last_inbound_at INTEGER NOT NULL,
      context TEXT NOT NULL DEFAULT '{}'
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS contact_legacy_phone ON contacts(phone) WHERE bsuid IS NULL;

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      contact_id INTEGER NOT NULL REFERENCES contacts(id),
      source TEXT NOT NULL CHECK (source IN ('customer', 'bot', 'handoff', 'operator')),
      external_id TEXT UNIQUE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      state TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS message_queue ON messages(state, id);
    CREATE INDEX IF NOT EXISTS contact_history ON messages(contact_id, id);

    CREATE TABLE IF NOT EXISTS receipts (
      external_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      rank INTEGER NOT NULL
    ) STRICT;
  `);

  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  run('INSERT OR IGNORE INTO settings VALUES (1, ?, ?)', tenantSlug, phoneNumberId);
  const scope = get('SELECT tenant_slug, phone_number_id FROM settings WHERE id = 1');
  if (scope.tenant_slug !== tenantSlug || scope.phone_number_id !== phoneNumberId) {
    db.close();
    throw new Error('CHATBOT_DB pertenece a otro negocio o número de WhatsApp.');
  }

  transaction(() => {
    const columns = all('PRAGMA table_info(messages)').map(({ name }) => name);
    if (!columns.includes('received_at')) db.exec('ALTER TABLE messages ADD COLUMN received_at INTEGER');
    if (!columns.includes('interaction')) db.exec('ALTER TABLE messages ADD COLUMN interaction TEXT');
    if (!columns.includes('interaction_data')) db.exec('ALTER TABLE messages ADD COLUMN interaction_data TEXT');
    if (!columns.includes('send_started_at')) db.exec('ALTER TABLE messages ADD COLUMN send_started_at INTEGER');
    db.exec('CREATE INDEX IF NOT EXISTS pending_by_contact ON messages(contact_id, state, source, id)');
  });

  const getContact = (id) => get('SELECT * FROM contacts WHERE id = ?', id);
  const getMessage = (id) => get('SELECT * FROM messages WHERE id = ?', id);
  const enqueue = (id, source, body, now, interaction = null) => run(
    "INSERT INTO messages (contact_id, source, body, created_at, interaction, state) VALUES (?, ?, ?, ?, ?, 'pending')",
    id, source, body, now, interaction,
  );

  function ingestMessage(message, receivedAt) {
    if (get('SELECT id FROM messages WHERE external_id = ?', message.id)) return;
    let contact = message.bsuid && get('SELECT * FROM contacts WHERE bsuid = ?', message.bsuid);
    if (!contact && message.phone) {
      contact = get('SELECT * FROM contacts WHERE phone = ? AND bsuid IS NULL', message.phone);
      if (!contact && !message.bsuid) {
        const samePhone = all('SELECT * FROM contacts WHERE phone = ? LIMIT 2', message.phone);
        if (samePhone.length === 1) contact = samePhone[0];
      }
    }
    const contactId = contact?.id ?? run(
      'INSERT INTO contacts (bsuid, phone, last_inbound_at) VALUES (?, ?, ?)',
      message.bsuid, message.phone, message.timestamp,
    ).lastInsertRowid;
    if (contact) {
      run(
        'UPDATE contacts SET bsuid = COALESCE(bsuid, ?), phone = COALESCE(?, phone), last_inbound_at = MAX(last_inbound_at, ?) WHERE id = ?',
        message.bsuid, message.phone, message.timestamp, contactId,
      );
    }
    run(
      `INSERT INTO messages (contact_id, source, external_id, body, created_at, received_at, interaction, interaction_data, state)
      VALUES (?, 'customer', ?, ?, ?, ?, ?, ?, 'pending')`,
      contactId, message.id, message.text, message.timestamp, receivedAt, message.interaction ?? null,
      message.interactionData ? JSON.stringify(message.interactionData) : null,
    );
  }

  function updateDelivery(status) {
    run(`INSERT INTO receipts VALUES (?, ?, ?)
      ON CONFLICT(external_id) DO UPDATE SET status = excluded.status, rank = excluded.rank
      WHERE excluded.rank > receipts.rank`, status.id, status.status, status.rank);
  }

  return {
    close: () => db.close(),
    ingest: ({ messages, statuses }, receivedAt = Date.now()) => transaction(() => {
      for (const message of messages) ingestMessage(message, receivedAt);
      for (const status of statuses) updateDelivery(status);
    }),
    next: (now = Date.now(), debounceMs = 0, contactId) => contactId === undefined
      ? get(`SELECT m.* ${READY_MESSAGES} ORDER BY m.id LIMIT 1`, now - debounceMs)
      : get(`SELECT m.* ${READY_MESSAGES} AND m.contact_id = ? ORDER BY m.id LIMIT 1`, now - debounceMs, contactId),
    readyContacts: (now, debounceMs, limit = 250) => all(`
      SELECT m.contact_id, MIN(m.id) AS first_id ${READY_MESSAGES}
      GROUP BY m.contact_id ORDER BY first_id LIMIT ?`, now - debounceMs, limit).map(({ contact_id }) => contact_id),
    inboundBatch(message) {
      if (message.interaction === 'shortcut') return [message];
      const pending = all(`SELECT * FROM messages
        WHERE contact_id = ? AND state = 'pending' AND source = 'customer' AND id >= ?
        ORDER BY id LIMIT 20`, message.contact_id, message.id);
      const boundary = pending.findIndex(({ interaction }) => interaction === 'shortcut');
      return boundary === -1 ? pending : pending.slice(0, boundary);
    },
    getContact,
    recover: () => run("UPDATE messages SET state = 'uncertain' WHERE state = 'sending'"),
    recoverStale: (now) => run(`UPDATE messages SET state = 'uncertain' WHERE state = 'sending'
      AND COALESCE(send_started_at, created_at) <= ?`, now - STALE_SEND_MS),

    finishInbound(messages, contact, result, now) {
      transaction(() => {
        if (!messages.length || messages.some(({ id }) => getMessage(id)?.state !== 'pending')) return;
        const current = getContact(contact.id);
        if (result && current.mode === 'bot' && current.revision === contact.revision) {
          const mode = result.handoff ? 'waiting' : 'bot';
          run('UPDATE contacts SET mode = ?, handoff_reason = ?, context = ? WHERE id = ?',
            mode, result.handoff ?? null, JSON.stringify(result.context), current.id);
          enqueue(current.id, result.handoff ? 'handoff' : 'bot', result.text, now, result.handoff ? 'handoff' : null);
        }
        for (const { id } of messages) run("UPDATE messages SET state = 'done' WHERE id = ?", id);
      });
    },

    claimOutbound(message, now) {
      return transaction(() => {
        if (getMessage(message.id)?.state !== 'pending') return null;
        const contact = getContact(message.contact_id);
        const modeAllowed = (message.source === 'operator' && contact.mode === 'human')
          || (message.source === 'bot' && contact.mode === 'bot')
          || (message.source === 'handoff' && contact.mode === 'waiting');
        let state = 'skipped';
        if (modeAllowed) state = isWindowOpen(contact, now) ? 'sending' : 'expired';
        run('UPDATE messages SET state = ?, send_started_at = ? WHERE id = ?', state, state === 'sending' ? now : null, message.id);
        return state === 'sending' ? contact : null;
      });
    },

    finishOutbound(messageId, result) {
      run("UPDATE messages SET state = ?, external_id = ? WHERE id = ? AND state = 'sending'",
        result.state, result.id ?? null, messageId);
    },

    listContacts: () => all(`SELECT id, bsuid, phone, mode, assigned_to, handoff_reason, last_inbound_at
      FROM contacts ORDER BY CASE mode WHEN 'waiting' THEN 0 WHEN 'human' THEN 1 ELSE 2 END, last_inbound_at DESC LIMIT 100`),
    history: (id) => all(`SELECT m.id, m.source, m.body, m.created_at, m.state, r.status AS delivery
      FROM messages m LEFT JOIN receipts r ON m.external_id = r.external_id
      WHERE m.contact_id = ? ORDER BY m.id DESC LIMIT 30`, id).reverse(),

    take(id, operator) {
      transaction(() => {
        if (!getContact(id)) throw new Error('Conversación inexistente.');
        run("UPDATE contacts SET mode = 'human', revision = revision + 1, assigned_to = ? WHERE id = ?", operator, id);
        run("UPDATE messages SET state = 'skipped' WHERE contact_id = ? AND source IN ('bot', 'handoff') AND state = 'pending'", id);
      });
    },

    reply(id, text, now) {
      return transaction(() => {
        const contact = getContact(id);
        if (contact?.mode !== 'human') throw new Error('Toma la conversación antes de responder.');
        if (!isWindowOpen(contact, now)) throw new Error('La ventana de atención cerró. Espera un nuevo mensaje del cliente.');
        return enqueue(id, 'operator', text, now).lastInsertRowid;
      });
    },

    resume(id) {
      transaction(() => {
        if (getContact(id)?.mode !== 'human') throw new Error('Toma la conversación antes de devolverla al bot.');
        if (get("SELECT id FROM messages WHERE contact_id = ? AND source = 'operator' AND state IN ('pending', 'sending')", id)) {
          throw new Error('Todavía hay respuestas del operador pendientes de envío.');
        }
        run("UPDATE messages SET state = 'done' WHERE contact_id = ? AND source = 'customer' AND state = 'pending'", id);
        run("UPDATE contacts SET mode = 'bot', revision = revision + 1, assigned_to = NULL, handoff_reason = NULL, context = '{}' WHERE id = ?", id);
      });
    },
  };
}

export function isWindowOpen(contact, now) {
  return contact.last_inbound_at > now - SERVICE_WINDOW_MS;
}
