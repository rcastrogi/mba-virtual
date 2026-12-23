const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('mensalidades manuais e valores docentes fixados respeitam as regras financeiras', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'music-beat-finance-'));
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
    const secondAdmin = await account('admin2@example.com', 'admin');
    const thirdAdmin = await account('admin3@example.com', 'admin');
    const teacher = await account('teacher@example.com', 'teacher');
    const student = await account('student@example.com', 'student', ['student-1']);
    const teacherId = (await request(admin, '/api/users')).data.find(item => item.role === 'teacher').id;
    assert.equal((await request(admin, `/api/teachers/${teacherId}/profile`, {
      name: 'Professor teste', email: 'teacher@example.com', modalities: ['Violão', 'Piano'], branchId: 'branch-matriz'
    })).status, 200);
    const piano = await request(admin, '/api/students', { name: 'Aluno piano', email: 'piano@example.com', instruments: ['Piano'] });
    assert.equal(piano.status, 201);
    const future = Date.now() + 30 * 86400000;
    const lessons = [];
    for (let index = 0; index < 5; index++) {
      const course = index === 3 ? 'Piano' : 'Violão';
      const created = await request(admin, '/api/lessons', { studentId: index === 3 ? piano.data.id : 'student-1',
        teacherId, title: `Aula ${index}`, course, startsAt: new Date(future + index * 7200000).toISOString(), duration: 60 });
      assert.equal(created.status, 201);
      lessons.push(created.data);
    }
    const past = new Date(Date.now() - 3 * 86400000).toISOString();
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' })
      .formatToParts(new Date(past)).filter(part => ['year', 'month'].includes(part.type)).map(part => [part.type, part.value]));
    const month = `${parts.year}-${parts.month}`;
    const fixture = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
    for (const lesson of lessons) fixture.lessons.find(item => item.id === lesson.id).startsAt = past;
    fixture.lessons.find(item => item.id === lessons[4].id).report = { outcome: 'held', attendance: 'present' };
    delete fixture.tuitionCharges;
    delete fixture.teacherEarnings;
    await fs.writeFile(process.env.DATA_FILE, JSON.stringify(fixture));
    const password = 'financeiro-teste';
    const fin = (account, url, data = {}) => request(account, `/api/financial/${url}`, { password, month, ...data });
    assert.equal((await fin(teacher, 'ledger')).status, 403);
    assert.equal((await fin(student, 'ledger')).status, 403);
    assert.equal((await fin(admin, 'ledger')).status, 400);
    assert.equal((await request(admin, '/api/financial/password', { newPassword: password })).status, 200);
    assert.equal((await fin(admin, 'ledger', { password: 'incorreta' })).status, 403);
    assert.equal((await fin(admin, 'fees/save', { teacherId, course: 'Violão', amountCents: 12345 })).status, 200);
    const report = { outcome: 'held', attendance: 'present', content: '', progress: '', difficulties: '', recommendations: '', goals: '', materials: '' };
    assert.equal((await request(teacher, `/api/lessons/${lessons[0].id}/report`, report)).status, 200);
    assert.equal((await request(teacher, `/api/lessons/${lessons[1].id}/report`, { ...report, attendance: 'absent' })).status, 200);
    assert.equal((await request(teacher, `/api/lessons/${lessons[2].id}/report`, { ...report, outcome: 'not_held' })).status, 200);
    assert.equal((await request(teacher, `/api/lessons/${lessons[3].id}/report`, report)).status, 200);
    assert.equal((await fin(admin, 'fees/save', { teacherId, course: 'Violão', amountCents: 22000 })).status, 200);
    assert.equal((await fin(admin, 'fees/save', { teacherId, course: 'Piano', amountCents: 8800 })).status, 200);
    let ledger = (await fin(secondAdmin, 'ledger')).data;
    assert.equal(ledger.earnings.length, 3);
    assert.equal(ledger.earnings.find(item => item.lessonId === lessons[0].id).amountCents, 12345);
    assert.equal(ledger.earnings.find(item => item.lessonId === lessons[3].id).amountCents, null);
    assert.equal(ledger.earnings.find(item => item.lessonId === lessons[4].id).source, 'legacy');
    assert.equal((await fin(secondAdmin, 'earnings/save', { lessonId: lessons[3].id, amountCents: 7000, reason: 'Valor histórico confirmado' })).status, 200);
    const adjusted = await fin(secondAdmin, 'earnings/save', { lessonId: lessons[0].id, amountCents: 12500, reason: 'Correção administrativa' });
    assert.equal(adjusted.data.earnings.find(item => item.lessonId === lessons[0].id).history[0].amountCents, 12345);
    assert.equal((await fin(secondAdmin, 'earnings/save', { lessonId: lessons[4].id, amountCents: 9000, reason: 'Registro anterior' })).status, 200);
    assert.equal((await fin(secondAdmin, 'earnings/save', { lessonId: lessons[1].id, amountCents: 100, reason: 'Ausente' })).status, 400);
    assert.equal((await request(teacher, `/api/lessons/${lessons[0].id}/report`, { ...report, outcome: 'not_held' })).status, 200);
    assert.equal((await request(teacher, `/api/lessons/${lessons[0].id}/report`, report)).status, 200);
    ledger = (await fin(secondAdmin, 'ledger')).data;
    assert.equal(ledger.earnings.find(item => item.lessonId === lessons[0].id).amountCents, 12500);
    assert.equal(ledger.earnings.find(item => item.lessonId === lessons[3].id).amountCents, 7000);
    for (const account of [admin, teacher, student]) {
      const visible = (await request(account, '/api/data')).data;
      assert.equal(visible.teacherEarnings, undefined);
      assert.equal(visible.tuitionCharges, undefined);
    }
    const chargeInput = { studentId: 'student-1', dueDate: `${month}-20`, amountCents: 54321 };
    assert.equal((await fin(thirdAdmin, 'tuition/create', { ...chargeInput, dueDate: `${month}-31` })).status,
      new Date(`${month}-31T00:00:00Z`).toISOString().slice(0, 7) === month ? 200 : 400);
    const active = (await fin(thirdAdmin, 'ledger')).data.charges.find(item => item.status === 'pending');
    if (active) assert.equal((await fin(thirdAdmin, 'tuition/cancel', { chargeId: active.id })).status, 200);
    const concurrent = await Promise.all([fin(thirdAdmin, 'tuition/create', chargeInput), fin(thirdAdmin, 'tuition/create', chargeInput)]);
    assert.deepEqual(concurrent.map(item => item.status).sort(), [200, 400]);
    const charge = concurrent.find(item => item.status === 200).data.charges.find(item => item.status === 'pending');
    assert.equal((await fin(thirdAdmin, 'tuition/settle', { chargeId: charge.id, paidOn: '9999-01-01' })).status, 400);
    assert.equal((await fin(thirdAdmin, 'tuition/settle', { chargeId: charge.id, paidOn: '2020-01-02' })).status, 200);
    assert.equal((await fin(thirdAdmin, 'tuition/settle', { chargeId: charge.id, paidOn: '2020-01-02' })).status, 400);
    assert.equal((await fin(thirdAdmin, 'tuition/cancel', { chargeId: charge.id })).status, 400);
    const undone = await fin(thirdAdmin, 'tuition/undo', { chargeId: charge.id });
    assert.equal(undone.status, 200);
    assert.equal(undone.data.charges.find(item => item.id === charge.id).paymentHistory[0].paidOn, '2020-01-02');
    assert.ok(undone.data.charges.find(item => item.id === charge.id).paymentHistory[0].undoneAt);
    assert.equal((await fin(thirdAdmin, 'tuition/cancel', { chargeId: charge.id })).status, 200);
    assert.equal((await fin(thirdAdmin, 'tuition/create', chargeInput)).status, 200);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await fs.rm(path.join(directory, 'data.json'), { force: true });
    await fs.rmdir(directory);
  }
});
