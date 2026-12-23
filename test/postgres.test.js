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
    const health = await fetch(`${base}/mba/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await health.json(), { status: 'ok' });
    assert.equal((await fetch(`${base}/health`)).status, 404);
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
    const privacyResponse = await post('/api/privacy-requests', { studentId: '', type: 'access', details: '' });
    assert.equal(privacyResponse.status, 201);
    const privacy = await privacyResponse.json();
    assert.equal((await post(`/api/privacy-requests/${privacy.id}/responses`, { message: 'Resposta fictícia' })).status, 201);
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
    assert.equal((await post(`/api/teachers/${teacherId}/profile`, {
      name: 'Professor teste', email: 'professor@example.com', modalities: ['Piano'], branchId: 'branch-matriz'
    })).status, 200);
    assert.equal((await post('/api/financial/password', { newPassword: 'senha-financeira' })).status, 200);
    assert.equal((await post('/api/financial/fees/save', { password: 'senha-financeira', teacherId, course: 'Piano', amountCents: 12345 })).status, 200);
    const spaceResponse = await post('/api/spaces', { name: 'Estúdio', type: 'studio', equipment: 'Piano', active: true, modalities: ['Piano'] });
    assert.equal(spaceResponse.status, 201);
    const space = await spaceResponse.json();
    const bandResponse = await post('/api/bands', { title: 'Banda', studentIds: [student.id], repertoire: 'Canção' });
    assert.equal(bandResponse.status, 201);
    const band = await bandResponse.json();
    const bookingResponse = await post('/api/bookings', { bandId: band.id, spaceId: space.id, startsAt: new Date(Date.now() + 6 * 86400000).toISOString(), duration: 60 });
    assert.equal(bookingResponse.status, 201);
    const booking = await bookingResponse.json();
    assert.equal((await post('/api/lessons', { studentId: student.id, teacherId, title: 'Presencial', course: 'Piano',
      mode: 'in_person', spaceId: space.id, duration: 60, startsAt: new Date(Date.now() + 4 * 86400000).toISOString() })).status, 201);
    const lessonResponse = await post('/api/lessons', {
      studentId: student.id, teacherId, title: 'Piano', course: 'Piano',
      duration: 60, startsAt: new Date(Date.now() + 86400000).toISOString()
    });
    assert.equal(lessonResponse.status, 201);
    const lesson = await lessonResponse.json();
    const evaluationResponse = await post('/api/evaluations', { studentId: student.id, teacherId, course: 'Piano', date: '2020-01-01',
      summary: 'Evolução fictícia', strengths: '', difficulties: '', recommendations: '', goals: '' });
    assert.equal(evaluationResponse.status, 201);
    const evaluation = await evaluationResponse.json();
    const noticeResponse = await post('/api/notices', { audience: 'student', studentId: student.id, title: 'Comunicado', message: 'Aviso fictício' });
    assert.equal(noticeResponse.status, 201);
    const notice = await noticeResponse.json();
    const waitingResponse = await post('/api/waitlist', { studentId: student.id, course: 'Piano', notes: 'Depois do almoço' });
    assert.equal(waitingResponse.status, 201);
    const waiting = await waitingResponse.json();
    const replacementResponse = await post('/api/lessons', {
      studentId: student.id, teacherId, title: 'Reposição', course: 'Piano',
      duration: 60, startsAt: new Date(Date.now() + 8 * 86400000).toISOString(), replacementForId: lesson.id
    });
    assert.equal(replacementResponse.status, 201);
    const replacement = await replacementResponse.json();
    const fromWaitlistResponse = await post('/api/lessons', {
      studentId: student.id, teacherId, title: 'Da espera', course: 'Piano',
      duration: 60, startsAt: new Date(Date.now() + 10 * 86400000).toISOString(), waitlistId: waiting.id
    });
    assert.equal(fromWaitlistResponse.status, 201);
    const fromWaitlist = await fromWaitlistResponse.json();
    const report = { outcome: 'held', attendance: 'present', content: 'Escalas', progress: 'Bom progresso', difficulties: '', recommendations: '', goals: '', materials: '' };
    assert.equal((await post(`/api/lessons/${lesson.id}/report`, report)).status, 400);
    const edit = createPostgresStorage(url);
    try {
      await edit.update(data => { data.lessons.find(item => item.id === lesson.id).startsAt = new Date(Date.now() - 86400000).toISOString(); });
    } finally { await edit.close(); }
    assert.equal((await post(`/api/lessons/${lesson.id}/report`, report)).status, 200);
    const pastParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' })
      .formatToParts(new Date(Date.now() - 86400000)).filter(part => ['year', 'month'].includes(part.type)).map(part => [part.type, part.value]));
    const month = `${pastParts.year}-${pastParts.month}`;
    const tuitionResponse = await post('/api/financial/tuition/create', {
      password: 'senha-financeira', month, studentId: student.id, dueDate: `${month}-20`, amountCents: 54321
    });
    assert.equal(tuitionResponse.status, 200);
    const finance = await tuitionResponse.json();
    assert.equal(finance.earnings.find(item => item.lessonId === lesson.id).amountCents, 12345);
    const tuition = finance.charges[0];
    const abort = new AbortController();
    const events = await fetch(`${base}/mba/api/rooms/${lesson.id}/events?client=first`, {
      headers: { Cookie: cookie }, signal: abort.signal
    });
    assert.equal(events.status, 200);
    assert.match(new TextDecoder().decode((await events.body.getReader().read()).value), /event: peers/);
    abort.abort();
    assert.equal((await post('/api/modalities', { name: 'Clarinete' })).status, 201);
    assert.equal((await post('/api/modalities/rename', { oldName: 'Violão', name: 'Violão acústico' })).status, 200);
    const recovery = await post(`/api/users/${teacherId}/recovery`, {});
    assert.equal(recovery.status, 201);
    const recoveryToken = (await recovery.json()).token;
    const reset = await fetch(`${base}/mba/api/recover`, {
      method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: recoveryToken, password: 'nova-senha-professor' })
    });
    assert.equal(reset.status, 200);
    assert.ok((await (await fetch(`${base}/mba/api/audit`, { headers: { Cookie: cookie } })).json()).events.some(event => event.action === 'account.password_recovered'));
    await db.exec('ALTER TABLE music_beat_academy.app_data RENAME TO app_data_test_unavailable');
    try {
      const unavailable = await fetch(`${base}/mba/health`);
      assert.equal(unavailable.status, 503);
      assert.deepEqual(await unavailable.json(), { status: 'unavailable' });
    } finally {
      await db.exec('ALTER TABLE music_beat_academy.app_data_test_unavailable RENAME TO app_data');
    }
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await server.closeStorage();
    server = null;

    delete require.cache[require.resolve('../server')];
    server = require('../server');
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const restartedBase = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${restartedBase}/mba/api/session`, { headers: { Cookie: cookie } })).status, 200);
    const logins = await Promise.all([0, 1].map(() => fetch(`${restartedBase}/mba/api/login`, {
      method: 'POST', headers: { Origin: restartedBase, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'senha-segura-para-teste' })
    })));
    assert.ok(logins.every(response => response.status === 200));
    const sessions = await Promise.all(logins.map(async response => ({
      cookie: response.headers.get('set-cookie').split(';')[0], csrf: (await response.json()).csrf
    })));
    const checks = await Promise.all(sessions.map(session => fetch(`${restartedBase}/mba/api/session`, { headers: { Cookie: session.cookie } })));
    assert.deepEqual(checks.map(response => response.status).sort(), [200, 401]);
    assert.equal((await fetch(`${restartedBase}/mba/api/session`, { headers: { Cookie: cookie } })).status, 401);
    const active = sessions[checks.findIndex(response => response.status === 200)];
    const storedSessions = (await db.query('SELECT data FROM music_beat_academy.app_data WHERE id = 1')).rows[0].data.sessions;
    assert.equal(storedSessions.length, 1);
    assert.ok(!JSON.stringify(storedSessions).includes(active.cookie.split('=')[1]));
    assert.equal((await fetch(`${restartedBase}/mba/api/logout`, {
      method: 'POST', headers: { Origin: restartedBase, Cookie: active.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': active.csrf },
      body: '{}'
    })).status, 200);
    assert.equal((await fetch(`${restartedBase}/mba/api/session`, { headers: { Cookie: active.cookie } })).status, 401);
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
      assert.equal(saved.evaluations.find(item => item.id === evaluation.id).summary, 'Evolução fictícia');
      assert.equal(saved.spaces.find(item => item.id === space.id).name, 'Estúdio');
      assert.equal(saved.bookings.find(item => item.id === booking.id).bandId, band.id);
      assert.ok(saved.lessons.some(item => item.mode === 'in_person' && item.spaceId === space.id));
      assert.equal(saved.lessons.find(item => item.id === replacement.id).replacementForId, lesson.id);
      assert.equal(saved.waitlist.find(item => item.id === waiting.id).lessonId, fromWaitlist.id);
      assert.equal(saved.waitlist.find(item => item.id === waiting.id).status, 'scheduled');
      assert.equal(saved.notices.find(item => item.id === notice.id).message, 'Aviso fictício');
      assert.equal(saved.privacyRequests.find(item => item.id === privacy.id).responses[0].message, 'Resposta fictícia');
      assert.equal(saved.teacherEarnings.find(item => item.lessonId === lesson.id).amountCents, 12345);
      assert.equal(saved.tuitionCharges.find(item => item.id === tuition.id).amountCents, 54321);
      assert.ok(!JSON.stringify(saved).includes(recoveryToken));
      assert.ok(saved.auditLog.some(event => event.action === 'account.password_recovered' && event.targetId === teacherId));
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
