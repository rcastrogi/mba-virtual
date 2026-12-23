const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('avisos internos respeitam destinatários, leitura por conta e cancelamento', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'music-beat-notices-'));
  process.env.DATA_FILE = path.join(directory, 'data.json');
  const server = require('../server');
  let base;
  async function postPublic(url, data) {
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
    const legacy = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
    delete legacy.notices;
    await fs.writeFile(process.env.DATA_FILE, JSON.stringify(legacy));
    assert.deepEqual((await request(admin, '/api/data')).data.notices, []);
    async function account(email, role, studentIds) {
      const invite = await request(admin, '/api/invitations', { name: email, email, role, studentIds });
      assert.equal(invite.status, 201);
      assert.equal((await postPublic('/api/activate', { token: invite.data.token, password: 'senha-teste' })).status, 200);
      return login(email);
    }
    const student = await account('student@example.com', 'student', ['student-1']);
    const guardian = await account('guardian@example.com', 'guardian', ['student-1', 'student-3']);
    const unrelated = await account('other@example.com', 'student', ['student-2']);
    const teacher = await account('teacher@example.com', 'teacher', []);
    assert.deepEqual((await request(admin, '/api/data')).data.notices, []);
    const input = { audience: 'student', studentId: 'student-1', title: 'Aviso individual', message: 'Mensagem fictícia' };
    assert.equal((await request(teacher, '/api/notices', input)).status, 403);
    assert.equal((await request(student, '/api/notices', input)).status, 403);
    assert.equal((await request(admin, '/api/notices', { ...input, studentId: 'inexistente' })).status, 400);
    assert.equal((await request(admin, '/api/notices', { ...input, message: ' ' })).status, 400);
    const created = await request(admin, '/api/notices', input);
    assert.equal(created.status, 201);
    assert.equal(created.data.readBy, undefined);
    const id = created.data.id;
    assert.equal((await request(student, '/api/data')).data.notices[0].read, false);
    assert.equal((await request(guardian, '/api/data')).data.notices[0].read, false);
    assert.deepEqual((await request(unrelated, '/api/data')).data.notices, []);
    assert.deepEqual((await request(teacher, '/api/data')).data.notices, []);
    assert.equal((await request(unrelated, `/api/notices/${id}/read`, {})).status, 404);
    assert.equal((await request(student, `/api/notices/${id}/revoke`, {})).status, 403);
    assert.equal((await request(student, `/api/notices/${id}/read`, {})).status, 200);
    assert.equal((await request(student, `/api/notices/${id}/read`, {})).status, 200);
    assert.equal((await request(student, '/api/data')).data.notices[0].read, true);
    assert.equal((await request(guardian, '/api/data')).data.notices[0].read, false);
    const saved = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
    assert.equal(saved.notices[0].readBy.length, 1);
    assert.equal((await request(admin, '/api/data')).data.notices[0].readBy, undefined);
    assert.equal((await request(admin, `/api/notices/${id}/revoke`, {})).status, 200);
    assert.deepEqual((await request(student, '/api/data')).data.notices, []);
    assert.equal((await request(guardian, `/api/notices/${id}/read`, {})).status, 404);
    assert.equal((await request(admin, '/api/data')).data.notices[0].status, 'revoked');
    const broadcast = await request(admin, '/api/notices', { audience: 'all', title: 'Aviso geral', message: 'Mensagem geral' });
    assert.equal(broadcast.status, 201);
    const studentNotice = (await request(student, '/api/data')).data.notices[0];
    assert.deepEqual(studentNotice.studentIds, ['student-1']);
    assert.equal(studentNotice.readBy, undefined);
    assert.ok((await request(unrelated, '/api/data')).data.notices.some(item => item.id === broadcast.data.id));
    const added = await request(admin, '/api/students', { name: 'Aluno novo', email: 'novo@example.com', instruments: ['Piano'] });
    const newcomer = await account('new-account@example.com', 'student', [added.data.id]);
    assert.deepEqual((await request(newcomer, '/api/data')).data.notices, []);
    const audit = (await request(admin, '/api/audit')).data.events;
    assert.ok(audit.some(entry => entry.action === 'notice.published' && entry.targetId === id));
    assert.ok(audit.some(entry => entry.action === 'notice.revoked' && entry.targetId === id));
    assert.ok(!JSON.stringify(audit).includes(input.message));
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await fs.rm(path.join(directory, 'data.json'), { force: true });
    await fs.rmdir(directory);
  }
});
