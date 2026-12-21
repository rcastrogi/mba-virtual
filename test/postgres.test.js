const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { createPostgresStorage } = require('../postgres-storage');

test('PostgreSQL isolado e aplicação no caminho /mba', async () => {
  const db = await PGlite.create();
  await db.exec("CREATE SCHEMA music_beat_academy; CREATE SCHEMA condoger; CREATE TABLE condoger.exemplo (valor text); INSERT INTO condoger.exemplo VALUES ('preservado')");
  const socket = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 4 });
  await socket.start();
  const port = Number(socket.getServerConn().split(':').at(-1));
  const url = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`;
  const setup = createPostgresStorage(url);
  let server;
  try {
    await setup.initialize();
    await assert.rejects(setup.initialize());
    await setup.close();

    process.env.DATABASE_URL = url;
    process.env.BASE_PATH = '/mba';
    server = require('../server');
    await server.createInitialAdmin('Admin teste', 'admin@example.com', 'senha-segura-para-teste');
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const redirect = await fetch(`${base}/mba`, { redirect: 'manual' });
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('location'), '/mba/');
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await fetch(`${base}/mba/app.js`)).status, 200);
    const logo = await fetch(`${base}/mba/logo-music-beat.png`);
    assert.equal(logo.status, 200);
    assert.equal(logo.headers.get('content-type'), 'image/png');
    assert.equal((await fetch(`${base}/api/data`)).status, 404);
    const login = await fetch(`${base}/mba/api/login`, {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'senha-segura-para-teste' })
    });
    assert.equal(login.status, 200);
    assert.match(login.headers.get('set-cookie'), /Path=\/mba\//);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const { csrf } = await login.json();
    const add = await fetch(`${base}/mba/api/students`, {
      method: 'POST',
      headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ name: 'Aluno teste', email: 'aluno@example.com', instruments: ['Piano', 'Violão'] })
    });
    assert.equal(add.status, 201);
    const student = await add.json();
    const post = (path, body) => fetch(`${base}/mba${path}`, {
      method: 'POST',
      headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(body)
    });
    const invitation = await post('/api/invitations', { name: 'Professor teste', email: 'professor@example.com', role: 'teacher', studentIds: [] });
    assert.equal(invitation.status, 201);
    const { token } = await invitation.json();
    const activation = await fetch(`${base}/mba/api/activate`, {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password: 'senha-professor-teste' })
    });
    assert.equal(activation.status, 200);
    const users = await (await fetch(`${base}/mba/api/users`, { headers: { Cookie: cookie } })).json();
    const teacherId = users.find(user => user.role === 'teacher').id;
    const lessonResponse = await post('/api/lessons', {
      studentId: student.id, teacherId, title: 'Piano', course: 'Piano',
      duration: 60, startsAt: new Date(Date.now() + 86400000).toISOString()
    });
    assert.equal(lessonResponse.status, 201);
    const lesson = await lessonResponse.json();
    const report = { outcome: 'held', attendance: 'present', content: 'Escalas', progress: 'Bom progresso', difficulties: '', recommendations: '', goals: '', materials: '' };
    assert.equal((await post(`/api/lessons/${lesson.id}/report`, report)).status, 400);
    const edit = createPostgresStorage(url);
    try {
      await edit.update(data => { data.lessons.find(item => item.id === lesson.id).startsAt = new Date(Date.now() - 86400000).toISOString(); });
    } finally { await edit.close(); }
    assert.equal((await post(`/api/lessons/${lesson.id}/report`, report)).status, 200);
    const abort = new AbortController();
    const events = await fetch(`${base}/mba/api/rooms/${lesson.id}/events?client=first`, {
      headers: { Cookie: cookie }, signal: abort.signal
    });
    assert.equal(events.status, 200);
    assert.match(new TextDecoder().decode((await events.body.getReader().read()).value), /event: peers/);
    abort.abort();
    assert.equal((await post('/api/modalities', { name: 'Clarinete' })).status, 201);
    assert.equal((await post('/api/modalities/rename', { oldName: 'Violão', name: 'Violão acústico' })).status, 200);
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await server.closeStorage();
    server = null;

    const reopened = createPostgresStorage(url);
    try {
      const saved = await reopened.read();
      assert.equal(saved.students[0].name, 'Aluno teste');
      assert.deepEqual(saved.students[0].instruments, ['Piano', 'Violão acústico']);
      assert.ok(saved.modalities.includes('Clarinete'));
      assert.equal(saved.lessons.find(item => item.id === lesson.id).report.progress, 'Bom progresso');
      await assert.rejects(reopened.update(data => { data.students.length = 0; throw new Error('cancelar'); }), /cancelar/);
      assert.equal((await reopened.read()).students.length, 1);
    } finally { await reopened.close(); }
    assert.equal((await db.query('SELECT valor FROM condoger.exemplo')).rows[0].valor, 'preservado');
  } finally {
    if (server) {
      await new Promise(resolve => server.close(resolve));
      await server.closeStorage();
    }
    await socket.stop();
    await db.close();
  }
});
