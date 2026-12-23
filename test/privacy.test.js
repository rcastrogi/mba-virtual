const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

test('solicitações de privacidade são restritas e tratadas manualmente', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'music-beat-privacy-'));
  process.env.DATA_FILE = path.join(directory, 'data.json');
  const server = require('../server');
  let base;
  async function publicPost(url, data) {
    const response = await fetch(base + url, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    return { status: response.status, data: await response.json() };
  }
  async function login(email) {
    const response = await fetch(`${base}/api/login`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'senha-teste' }) });
    assert.equal(response.status, 200);
    return { cookie: response.headers.get('set-cookie').split(';')[0], csrf: (await response.json()).csrf };
  }
  async function request(account, url, data) {
    const response = await fetch(base + url, {
      ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
      headers: { Cookie: account.cookie, ...(data ? { Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': account.csrf } : {}) }
    });
    return { status: response.status, data: await response.json() };
  }
  try {
    await server.createInitialAdmin('Admin', 'admin@example.com', 'senha-teste');
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    const admin = await login('admin@example.com');
    async function account(email, role, studentIds = []) {
      const invite = await request(admin, '/api/invitations', { name: email, email, role, studentIds });
      assert.equal(invite.status, 201);
      assert.equal((await publicPost('/api/activate', { token: invite.data.token, password: 'senha-teste' })).status, 200);
      return login(email);
    }
    const student = await account('student@example.com', 'student', ['student-1']);
    const guardian = await account('guardian@example.com', 'guardian', ['student-1']);
    const sameStudentGuardian = await account('guardian2@example.com', 'guardian', ['student-1']);
    const other = await account('other@example.com', 'guardian', ['student-2']);
    const teacher = await account('teacher@example.com', 'teacher');
    assert.equal((await fetch(`${base}/api/privacy-requests`)).status, 401);
    const input = { studentId: 'student-1', type: 'deletion', details: 'Detalhe fictício privado' };
    assert.equal((await request(guardian, '/api/privacy-requests', { ...input, studentId: 'student-2' })).status, 400);
    assert.equal((await request(teacher, '/api/privacy-requests', input)).status, 400);
    assert.equal((await request(student, '/api/privacy-requests', { ...input, type: 'invalido' })).status, 400);
    assert.equal((await request(student, '/api/privacy-requests', { ...input, details: 'x'.repeat(501) })).status, 400);
    const created = await request(guardian, '/api/privacy-requests', input);
    assert.equal(created.status, 201);
    assert.equal((await request(teacher, '/api/privacy-requests', { studentId: '', type: 'access', details: '' })).status, 201);
    const own = (await request(guardian, '/api/privacy-requests')).data;
    assert.equal(own.length, 1);
    assert.equal(own[0].subjectName, 'Ana Martins');
    assert.equal(own[0].status, 'pending');
    assert.equal(own[0].requesterEmail, undefined);
    assert.deepEqual((await request(student, '/api/privacy-requests')).data, []);
    assert.deepEqual((await request(other, '/api/privacy-requests')).data, []);
    assert.equal((await request(admin, '/api/privacy-requests')).data.length, 2);
    const responseUrl = `/api/privacy-requests/${created.data.id}/responses`;
    assert.deepEqual(own[0].responses, []);
    assert.equal((await request(guardian, responseUrl, { message: 'Resposta indevida' })).status, 403);
    assert.equal((await request(sameStudentGuardian, responseUrl, { message: 'Resposta indevida' })).status, 403);
    for (const message of ['', '   ', null, 'x'.repeat(1001)]) {
      assert.equal((await request(admin, responseUrl, { message })).status, 400);
    }
    assert.equal((await request(admin, '/api/privacy-requests/inexistente/responses', { message: 'Resposta' })).status, 404);
    const message = 'Resposta fictícia privada <script>alert(1)</script>';
    assert.equal((await request(admin, responseUrl, { message: ` ${message} ` })).status, 201);
    assert.equal((await request(admin, responseUrl, { message: 'x'.repeat(1000) })).status, 201);
    const responses = (await request(guardian, '/api/privacy-requests')).data[0].responses;
    assert.deepEqual(responses.map(item => item.message), [message, 'x'.repeat(1000)]);
    assert.ok(responses.every(item => Object.keys(item).sort().join(',') === 'createdAt,message' && !Number.isNaN(Date.parse(item.createdAt))));
    assert.deepEqual((await request(admin, '/api/privacy-requests')).data.find(item => item.id === created.data.id).responses, responses);
    assert.deepEqual((await request(sameStudentGuardian, '/api/privacy-requests')).data, []);
    assert.deepEqual((await request(student, '/api/privacy-requests')).data, []);
    assert.deepEqual((await request(other, '/api/privacy-requests')).data, []);
    assert.deepEqual((await request(teacher, '/api/privacy-requests')).data[0].responses, []);
    assert.equal((await request(guardian, `/api/privacy-requests/${created.data.id}/status`, { status: 'completed' })).status, 403);
    assert.equal((await request(admin, `/api/privacy-requests/${created.data.id}/status`, { status: 'invalid' })).status, 400);
    assert.equal((await request(admin, `/api/privacy-requests/${created.data.id}/status`, { status: 'completed' })).status, 200);
    assert.equal((await request(guardian, '/api/privacy-requests')).data[0].status, 'completed');
    assert.equal((await request(admin, `/api/privacy-requests/${created.data.id}/status`, { status: 'pending' })).status, 200);
    assert.equal((await request(guardian, '/api/privacy-requests')).data[0].status, 'pending');
    assert.ok(!JSON.stringify((await request(admin, '/api/data')).data).includes(input.details));
    const events = (await request(admin, '/api/audit')).data.events;
    assert.ok(events.some(event => event.action === 'privacy.created'));
    assert.ok(events.some(event => event.action === 'privacy.status_updated'));
    assert.equal(events.filter(event => event.action === 'privacy.response_sent').length, 2);
    assert.ok(!JSON.stringify(events).includes(input.details));
    assert.ok(!JSON.stringify(events).includes(message));
    const stored = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8')).privacyRequests;
    assert.equal(stored.length, 2);
    assert.deepEqual(stored.find(item => item.id === created.data.id).responses.map(item => item.message), [message, 'x'.repeat(1000)]);

    let observed;
    const observe = req => { if (req.url === responseUrl) observed = req; };
    server.on('request', observe);
    const pending = http.request(`${base}${responseUrl}`, {
      method: 'POST',
      headers: { Origin: base, Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf }
    });
    const pendingResult = new Promise((resolve, reject) => {
      pending.on('response', res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      pending.on('error', reject);
    });
    try {
      pending.write('{"message":');
      for (let attempt = 0; attempt < 200 && !observed?.listenerCount('readable'); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.ok(observed?.listenerCount('readable'));
      const replacement = await login('admin@example.com');
      pending.end('"Sessão revogada"}');
      assert.equal(await pendingResult, 403);
      assert.deepEqual((await request(replacement, '/api/privacy-requests')).data.find(item => item.id === created.data.id).responses, responses);
    } finally {
      server.off('request', observe);
      pending.destroy();
    }
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await fs.rm(path.join(directory, 'data.json'), { force: true });
    await fs.rmdir(directory);
  }
});
