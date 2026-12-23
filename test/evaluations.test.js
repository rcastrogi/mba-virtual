const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('avaliações descritivas ficam restritas ao professor responsável e à administração', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'music-beat-evaluation-'));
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
    const teacher = await account('teacher@example.com', 'teacher');
    const otherTeacher = await account('other@example.com', 'teacher');
    const student = await account('student@example.com', 'student', ['student-1']);
    const guardian = await account('guardian@example.com', 'guardian', ['student-1']);
    const teacherId = (await request(admin, '/api/users')).data.find(item => item.email === 'teacher@example.com').id;
    const lesson = await request(admin, '/api/lessons', { studentId: 'student-1', teacherId, title: 'Aula avaliação', course: 'Violão',
      startsAt: new Date(Date.now() + 1500 * 86400000).toISOString(), duration: 60 });
    assert.equal(lesson.status, 201);
    const input = { studentId: 'student-1', teacherId, course: 'Violão', date: '2020-01-01', summary: 'Evolução fictícia',
      strengths: 'Ritmo', difficulties: '', recommendations: '', goals: 'Praticar' };
    assert.equal((await request(student, '/api/evaluations', input)).status, 403);
    assert.equal((await request(guardian, '/api/evaluations', input)).status, 403);
    assert.equal((await request(otherTeacher, '/api/evaluations', input)).status, 403);
    assert.equal((await request(teacher, '/api/evaluations', { ...input, date: '9999-12-31' })).status, 400);
    const created = await request(teacher, '/api/evaluations', input);
    assert.equal(created.status, 201);
    assert.equal((await request(otherTeacher, `/api/evaluations/${created.data.id}`, input)).status, 403);
    assert.equal((await request(admin, `/api/evaluations/${created.data.id}`, { ...input, summary: 'Avaliação corrigida' })).status, 200);
    assert.equal((await request(teacher, '/api/data')).data.evaluations.find(item => item.id === created.data.id).summary, 'Avaliação corrigida');
    for (const account of [otherTeacher, student, guardian]) {
      assert.ok(!(await request(account, '/api/data')).data.evaluations.some(item => item.id === created.data.id));
    }
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await fs.rm(path.join(directory, 'data.json'), { force: true });
    await fs.rmdir(directory);
  }
});
