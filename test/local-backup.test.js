const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Pool } = require('pg');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { createPostgresStorage } = require('../postgres-storage');
const { localConnection, createBackup, restoreBackup } = require('../local-backup');

test('backup local protege destino e restaura apenas banco de teste vazio', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'music-beat-backup-'));
  const file = path.join(temp, 'backup.json');
  const invalid = path.join(temp, 'invalido.json');
  const db = await PGlite.create();
  await db.exec('CREATE SCHEMA music_beat_academy');
  const socket = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 4 });
  await socket.start();
  const port = Number(socket.getServerConn().split(':').at(-1));
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`;
  const storage = createPostgresStorage(url);
  const pool = new Pool(localConnection(url));
  const empty = { students: [], lessons: [], materials: [], studies: [], bands: [], users: [], invitations: [] };
  try {
    assert.throws(() => localConnection('postgresql://user:pass@remote.example/db'), /127.0.0.1/);
    assert.throws(() => localConnection('postgresql://user:pass@127.0.0.1/db?host=remote.example'), /sem parâmetros/);
    assert.equal(localConnection('postgresql://u:p@[::1]:5432/db').host, '::1');
    assert.throws(() => execFileSync(process.execPath, [path.join(__dirname, '..', 'local-backup.js'), 'restore', file], {
      env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe'
    }), /terminal interativo/);
    await storage.initialize();
    const data = { ...empty, students: [{ id: 'student', name: 'Fictício' }], users: [{ id: 'admin' }], waitlist: [{ status: 'waiting' }] };
    const stored = { ...data, sessions: [{ tokenHash: 'sessão-de-teste', csrf: 'csrf-de-teste' }] };
    await pool.query('UPDATE music_beat_academy.app_data SET data = $1 WHERE id = 1', [JSON.stringify(stored)]);
    await assert.rejects(createBackup(pool, path.join(__dirname, 'backup.json')), /fora do projeto/);
    await createBackup(pool, file);
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).data, data);
    await assert.rejects(createBackup(pool, file), { code: 'EEXIST' });
    await assert.rejects(restoreBackup(pool, file), /recém-inicializada e vazia/);
    assert.deepEqual(await storage.read(), stored);
    await pool.query('UPDATE music_beat_academy.app_data SET data = $1 WHERE id = 1', [JSON.stringify(empty)]);
    await pool.query('CREATE SCHEMA condoger');
    await assert.rejects(restoreBackup(pool, file), /outro schema/);
    assert.deepEqual(await storage.read(), empty);
    await pool.query('DROP SCHEMA condoger');
    await pool.query('CREATE TABLE public.outro_sistema (valor text)');
    await assert.rejects(restoreBackup(pool, file), /não está vazio/);
    assert.deepEqual(await storage.read(), empty);
    await pool.query('DROP TABLE public.outro_sistema');
    await fs.writeFile(invalid, 'PGDMP');
    await assert.rejects(restoreBackup(pool, invalid), /JSON válido/);
    await fs.writeFile(invalid, '{"format":"inválido"}');
    await assert.rejects(restoreBackup(pool, invalid), /incompatível/);
    assert.deepEqual(await storage.read(), empty);
    const oldBackup = JSON.parse(await fs.readFile(file, 'utf8'));
    oldBackup.data.sessions = stored.sessions;
    await fs.writeFile(file, JSON.stringify(oldBackup));
    await restoreBackup(pool, file);
    assert.deepEqual(await storage.read(), data);
    assert.ok((await db.query("SELECT 1 FROM pg_namespace WHERE nspname = 'music_beat_academy'")).rows.length);
  } finally {
    await pool.end();
    await storage.close();
    await socket.stop();
    await db.close();
    await fs.rm(file, { force: true });
    await fs.rm(invalid, { force: true });
    await fs.rmdir(temp);
  }
});
