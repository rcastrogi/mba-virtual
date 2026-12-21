const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

let server;
let base;
let tempDir;
let admin;
let teacherId;
let teacherInvite;

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'music-beat-test-'));
  process.env.DATA_FILE = path.join(tempDir, 'data.json');
  server = require('../server');
  await assert.rejects(server.createInitialAdmin('Admin teste', 'admin@example.com', '1234567'), /pelo menos 8 caracteres/);
  await server.createInitialAdmin('Admin teste', 'admin@example.com', 'admin123');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await login('admin@example.com', 'admin123');
  const invite = await request('/api/invitations', { name: 'Professor teste', email: 'professor@example.com', role: 'teacher', studentIds: [] });
  assert.equal(invite.status, 201);
  assert.equal((await publicPost('/api/activate', { token: invite.data.token, password: '1234567' })).status, 400);
  assert.equal((await publicPost('/api/activate', { token: invite.data.token, password: 'teste123' })).status, 200);
  teacherInvite = invite.data.token;
  teacherId = (await request('/api/users')).data.find(user => user.role === 'teacher').id;
});
after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await fs.rm(path.join(tempDir, 'data.json'), { force: true });
  await fs.rmdir(tempDir);
});
async function request(url, data) {
  return requestAs(admin, url, data);
}
async function requestAs(account, url, data) {
  const headers = { Cookie: account.cookie };
  if (data) Object.assign(headers, { Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': account.csrf });
  const response = await fetch(base + url, { ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}), headers });
  return { status: response.status, data: await response.json() };
}
async function publicPost(url, data) {
  const response = await fetch(base + url, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return { status: response.status, data: await response.json() };
}
async function login(email, password) {
  const response = await fetch(`${base}/api/login`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  assert.equal(response.status, 200);
  return { cookie: response.headers.get('set-cookie').split(';')[0], csrf: (await response.json()).csrf };
}
test('logo é disponibilizado para a página de entrada', async () => {
  const page = await (await fetch(`${base}/`)).text();
  assert.match(page, /<link rel="icon" type="image\/png" href="\.\/logo-music-beat\.png">/);
  assert.equal((page.match(/class="brand-logo" src="\.\/logo-music-beat\.png"/g) || []).length, 2);
  const response = await fetch(`${base}/logo-music-beat.png`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), await fs.readFile(path.join(__dirname, '..', 'public', 'logo-music-beat.png')));
});
test('cadastro e agendamento persistem e conflitos são rejeitados', async () => {
  const initial = await request('/api/data');
  assert.equal(initial.data.students.length, 3);
  assert.equal(initial.data.lessons.length, 1);
  assert.equal((await request('/api/students', { name: 'Aluno', instrument: 'Canto', email: 'inválido' })).status, 400);
  const student = await request('/api/students', { name: 'Aluno de teste', instrument: 'Canto', email: 'aluno@example.com' });
  assert.equal(student.status, 201);
  const startsAt = new Date(Date.now() + 4 * 86400000).toISOString();
  const lesson = { studentId: student.data.id, teacherId, title: 'Canto', startsAt, duration: 60 };
  const created = await request('/api/lessons', lesson);
  assert.equal(created.status, 201);
  assert.equal((await request('/api/lessons', lesson)).status, 400);
  assert.equal((await request('/api/lessons', { ...lesson, studentId: 'inexistente' })).status, 400);
  assert.equal((await request('/api/lessons', { ...lesson, startsAt: '2020-01-01T10:00:00Z' })).status, 400);
  const stored = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  assert.ok(stored.students.some(item => item.id === student.data.id));
  assert.ok(stored.lessons.some(item => item.id === created.data.id));
});

test('salas trocam sinalização e notificam entrada e saída', async () => {
  const room = 'aula-exemplo';
  const firstAbort = new AbortController();
  const secondAbort = new AbortController();
  const first = await fetch(`${base}/api/rooms/${room}/events?client=first`, { signal: firstAbort.signal, headers: { Cookie: admin.cookie } });
  const reader = first.body.getReader();
  const firstMessage = await reader.read();
  assert.match(new TextDecoder().decode(firstMessage.value), /event: peers/);
  const second = await fetch(`${base}/api/rooms/${room}/events?client=second`, { signal: secondAbort.signal, headers: { Cookie: admin.cookie } });
  const secondReader = second.body.getReader();
  const peerList = await secondReader.read();
  assert.match(new TextDecoder().decode(peerList.value), /Admin teste/);
  const joined = await reader.read();
  assert.match(new TextDecoder().decode(joined.value), /event: joined/);
  assert.equal((await request(`/api/rooms/${room}/signal`, { from: 'second', to: 'first', type: 'offer', data: { sdp: 'teste' } })).status, 200);
  const signal = await reader.read();
  assert.match(new TextDecoder().decode(signal.value), /event: signal/);
  assert.equal((await request(`/api/rooms/${room}/signal`, { from: 'second', to: 'first', type: 'screen', data: { active: true } })).status, 200);
  const screen = await reader.read();
  assert.match(new TextDecoder().decode(screen.value), /"type":"screen","data":{"active":true}/);
  assert.equal((await request(`/api/rooms/${room}/signal`, { from: 'second', to: 'first', type: 'screen', data: { active: 'sim' } })).status, 400);
  assert.equal((await request(`/api/rooms/${room}/signal`, { from: 'intruso', to: 'first', type: 'offer', data: {} })).status, 400);
  secondAbort.abort();
  const left = await reader.read();
  assert.match(new TextDecoder().decode(left.value), /event: left/);
  firstAbort.abort();
});

test('recorrência é atômica e aulas podem ser remarcadas ou canceladas', async () => {
  const first = new Date(Date.now() + 40 * 86400000);
  const next = new Date(first.getTime() + 7 * 86400000);
  const third = new Date(first.getTime() + 14 * 86400000);
  const lesson = { studentId: 'student-1', teacherId, title: 'Teste Recorrência', startsAt: first.toISOString(), duration: 60 };
  assert.equal((await request('/api/lessons', { ...lesson, occurrences: [lesson.startsAt, next.toISOString()] })).status, 201);
  const before = (await request('/api/data')).data.lessons.length;
  assert.equal((await request('/api/lessons', { ...lesson, startsAt: next.toISOString(), occurrences: [next.toISOString(), third.toISOString()] })).status, 400);
  assert.equal((await request('/api/data')).data.lessons.length, before);
  const entry = (await request('/api/data')).data.lessons.find(item => item.title === lesson.title);
  assert.equal((await request(`/api/lessons/${entry.id}/reschedule`, { startsAt: next.toISOString() })).status, 400);
  assert.equal((await request(`/api/lessons/${entry.id}/reschedule`, { startsAt: third.toISOString() })).status, 200);
  const abort = new AbortController();
  const room = await fetch(`${base}/api/rooms/${entry.id}/events?client=test-cancel`, { signal: abort.signal, headers: { Cookie: admin.cookie } });
  const reader = room.body.getReader();
  await reader.read();
  assert.equal((await request(`/api/lessons/${entry.id}/cancel`, {})).data.status, 'cancelled');
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: cancelled/);
  assert.equal((await request(`/api/rooms/${entry.id}/events?client=other&name=Outro`)).status, 404);
  abort.abort();
  assert.equal((await request(`/api/lessons/${entry.id}/reschedule`, { startsAt: first.toISOString() })).status, 400);
  assert.equal((await request('/api/lessons', { ...lesson, startsAt: third.toISOString() })).status, 201);
});

test('materiais, progresso e bandas persistem e rejeitam dados inválidos', async () => {
  assert.equal((await request('/api/materials', { studentId: 'student-1', title: 'Partitura', url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await request('/api/materials', { studentId: 'inexistente', title: 'Partitura', url: 'https://example.com' })).status, 400);
  assert.equal((await request('/api/materials', { studentId: 'student-2', lessonId: 'aula-exemplo', title: 'Partitura', url: 'https://example.com/partitura' })).status, 400);
  assert.equal((await request('/api/materials', { studentId: 'student-1', lessonId: 'aula-exemplo', title: 'Partitura', url: 'https://example.com/partitura' })).status, 201);
  const study = await request('/api/studies', { studentId: 'student-1', title: 'Exercício', details: 'Praticar diariamente' });
  assert.equal(study.status, 201);
  assert.equal((await request(`/api/studies/${study.data.id}/completion`, { completed: true })).data.completed, true);
  assert.equal((await request(`/api/studies/${study.data.id}/completion`, { completed: 'sim' })).status, 400);
  assert.equal((await request('/api/bands', { title: 'Banda', members: 'Aluno', repertoire: 'Canção' })).status, 201);
  const data = (await request('/api/data')).data;
  assert.equal(data.materials.length, 1);
  assert.equal(data.studies[0].completed, true);
  assert.equal(data.bands.length, 1);
  assert.deepEqual((await request('/api/config')).data.iceServers, []);
});

test('aluno pode cursar várias modalidades e a aula deve usar modalidade cadastrada', async () => {
  const legacy = (await request('/api/data')).data.students.find(student => student.id === 'student-1');
  assert.deepEqual(legacy.instruments, ['Violão']);
  const created = await request('/api/students', { name: 'Multi', instruments: ['Violão', 'Piano'], email: 'multi@example.com' });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.instruments, ['Violão', 'Piano']);
  assert.equal((await request(`/api/students/${created.data.id}/instruments`, { instruments: ['Canto', 'canto'] })).status, 400);
  assert.deepEqual((await request(`/api/students/${created.data.id}/instruments`, { instruments: ['Piano', 'Canto', 'Bateria'] })).data.instruments, ['Piano', 'Canto', 'Bateria']);
  const lesson = { studentId: created.data.id, teacherId, title: 'Aula', startsAt: new Date(Date.now() + 70 * 86400000).toISOString(), duration: 60 };
  assert.equal((await request('/api/lessons', { ...lesson, course: 'Violão' })).status, 400);
  assert.equal((await request('/api/lessons', { ...lesson, course: 'Canto' })).data.course, 'Canto');
  assert.equal((await request('/api/lessons', { ...lesson, course: 'Piano' })).status, 400);
  assert.deepEqual((await request('/api/data')).data.students.find(student => student.id === created.data.id).instruments, ['Piano', 'Canto', 'Bateria']);
});

test('catálogo de modalidades valida seleção e atualiza vínculos ao renomear', async () => {
  const initial = (await request('/api/data')).data;
  assert.ok(initial.modalities.includes('Violino'));
  assert.ok(initial.modalities.includes('Violão'));
  assert.equal((await request('/api/students', { name: 'Aluno', email: 'outro@example.com', instruments: ['Violin'] })).status, 400);
  assert.equal((await request('/api/modalities', { name: 'violao' })).status, 400);
  assert.equal((await request('/api/modalities', { name: 'Flauta doce' })).status, 201);
  assert.equal((await request('/api/modalities', { name: 'FLAUTA DOCE' })).status, 400);
  const student = await request('/api/students', { name: 'Aluno flauta', email: 'flauta@example.com', instruments: ['Flauta doce', 'Piano'] });
  assert.equal(student.status, 201);
  assert.equal((await request(`/api/students/${student.data.id}/instruments`, { instruments: ['Violin'] })).status, 400);
  const lesson = await request('/api/lessons', {
    studentId: student.data.id, teacherId, title: 'Flauta', course: 'Flauta doce',
    startsAt: new Date(Date.now() + 120 * 86400000).toISOString(), duration: 60
  });
  assert.equal(lesson.status, 201);
  const study = await request('/api/studies', { studentId: student.data.id, title: 'Prática', details: 'Exercício', course: 'Flauta doce' });
  assert.equal(study.status, 201);
  assert.ok(study.data.createdBy);
  assert.equal((await request('/api/studies', { studentId: student.data.id, title: 'Prática', details: 'Exercício', course: 'Violino' })).status, 400);
  assert.equal((await request('/api/modalities/rename', { oldName: 'Flauta doce', name: 'Piano' })).status, 400);
  assert.equal((await request('/api/modalities/rename', { oldName: 'Flauta doce', name: 'Flauta' })).status, 200);
  const data = (await request('/api/data')).data;
  assert.ok(data.modalities.includes('Flauta'));
  assert.ok(!data.modalities.includes('Flauta doce'));
  assert.deepEqual(data.students.find(item => item.id === student.data.id).instruments, ['Flauta', 'Piano']);
  assert.equal(data.lessons.find(item => item.id === lesson.data.id).course, 'Flauta');
  assert.equal(data.studies.find(item => item.id === study.data.id).course, 'Flauta');
  const stored = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  assert.ok(stored.modalities.includes('Flauta'));
});

test('contas, sessões e permissões isolam alunos, professores e responsáveis', async () => {
  const anonymous = await fetch(`${base}/api/data`);
  assert.equal(anonymous.status, 401);
  const noOrigin = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noOrigin.status, 403);
  const noCsrf = await fetch(`${base}/api/students`, { method: 'POST', headers: { Origin: base, Cookie: admin.cookie, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noCsrf.status, 403);
  const tooLarge = await fetch(`${base}/api/students`, { method: 'POST', headers: { Origin: base, Cookie: admin.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ data: 'x'.repeat(70000) }) });
  assert.equal(tooLarge.status, 413);
  assert.equal((await publicPost('/api/activate', { token: teacherInvite, password: 'teste123' })).status, 400);
  assert.equal((await publicPost('/api/login', { email: 'admin@example.com', password: 'senha-incorreta' })).status, 401);

  async function invitedAccount(name, email, role, studentIds) {
    const invite = await request('/api/invitations', { name, email, role, studentIds });
    assert.equal(invite.status, 201);
    assert.equal((await publicPost('/api/activate', { token: invite.data.token, password: 'senha-segura-para-teste' })).status, 200);
    return login(email, 'senha-segura-para-teste');
  }
  const teacher = await login('professor@example.com', 'teste123');
  const student = await invitedAccount('Aluno teste', 'aluno-conta@example.com', 'student', ['student-1']);
  const guardian = await invitedAccount('Responsável teste', 'responsavel@example.com', 'guardian', ['student-2']);
  assert.equal((await requestAs(teacher, '/api/modalities', { name: 'Outro instrumento' })).status, 403);
  assert.equal((await requestAs(student, '/api/modalities/rename', { oldName: 'Piano', name: 'Piano novo' })).status, 403);

  const studentData = (await requestAs(student, '/api/data')).data;
  assert.deepEqual(studentData.students.map(item => item.id), ['student-1']);
  assert.ok(studentData.lessons.every(item => item.studentId === 'student-1'));
  assert.equal(studentData.users, undefined);
  assert.equal(studentData.invitations, undefined);
  assert.equal((await requestAs(student, '/api/users')).status, 403);
  assert.equal((await requestAs(student, '/api/students', { name: 'Outro', email: 'outro@example.com', instruments: ['Piano'] })).status, 403);
  assert.equal((await requestAs(guardian, '/api/data')).data.students[0].id, 'student-2');
  assert.equal((await requestAs(guardian, '/api/rooms/aula-exemplo/events?client=x')).status, 404);
  const teacherData = (await requestAs(teacher, '/api/data')).data;
  assert.ok(teacherData.lessons.every(item => item.teacherId === teacherId));
  assert.ok(teacherData.students.some(item => item.id === 'student-1'));
  assert.ok(!teacherData.students.some(item => item.id === 'student-2'));
  assert.ok(!teacherData.materials.some(item => item.lessonId === 'aula-exemplo'));
  assert.equal((await requestAs(teacher, '/api/materials', { studentId: 'student-1', lessonId: 'aula-exemplo', title: 'Teste', url: 'https://example.com' })).status, 400);
  assert.equal((await requestAs(teacher, '/api/lessons', { studentId: 'student-2', teacherId, title: 'Teste', duration: 60, startsAt: new Date(Date.now() + 100 * 86400000).toISOString() })).status, 403);
  assert.equal((await requestAs(guardian, `/api/studies/${studentData.studies[0].id}/completion`, { completed: false })).status, 403);

  const otherTeacher = await invitedAccount('Outro professor', 'outro-professor@example.com', 'teacher', []);
  const scheduled = await request('/api/lessons', {
    studentId: 'student-1', teacherId, title: 'Relatório de teste', course: 'Violão',
    startsAt: new Date(Date.now() + 400 * 86400000).toISOString(), duration: 60
  });
  assert.equal(scheduled.status, 201);
  const url = `/api/lessons/${scheduled.data.id}/report`;
  const report = { outcome: 'held', attendance: 'present', content: 'Acordes', progress: 'Evoluiu', difficulties: '', recommendations: 'Praticar', goals: '', materials: '' };
  assert.equal((await requestAs(teacher, url, report)).status, 400);
  assert.equal((await requestAs(otherTeacher, url, report)).status, 403);
  assert.equal((await requestAs(student, url, report)).status, 403);
  assert.equal((await requestAs(guardian, url, report)).status, 403);
  const fixture = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  fixture.lessons.find(item => item.id === scheduled.data.id).startsAt = new Date(Date.now() - 86400000).toISOString();
  fixture.users.find(item => item.email === 'responsavel@example.com').studentIds.push('student-1');
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(fixture));
  assert.equal((await requestAs(teacher, url, { ...report, attendance: '' })).status, 400);
  assert.equal((await requestAs(teacher, url, { ...report, content: 'x'.repeat(1001) })).status, 400);
  const saved = await requestAs(teacher, url, report);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.createdBy, teacherId);
  assert.equal((await requestAs(teacher, '/api/data')).data.lessons.find(item => item.id === scheduled.data.id).report.progress, 'Evoluiu');
  assert.equal((await request('/api/data')).data.lessons.find(item => item.id === scheduled.data.id).report.attendance, 'present');
  assert.equal((await requestAs(student, '/api/data')).data.lessons.find(item => item.id === scheduled.data.id).report, undefined);
  assert.equal((await requestAs(guardian, '/api/data')).data.lessons.find(item => item.id === scheduled.data.id).report, undefined);
  assert.ok(!(await requestAs(otherTeacher, '/api/data')).data.lessons.some(item => item.id === scheduled.data.id));
  assert.equal((await requestAs(teacher, url, { ...report, attendance: 'absent', outcome: 'not_held' })).status, 200);
  const stored = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  assert.equal(stored.lessons.find(item => item.id === scheduled.data.id).report.attendance, 'absent');
  for (const action of ['cancel', 'reschedule', 'teacher']) assert.equal((await request(`/api/lessons/${scheduled.data.id}/${action}`, {})).status, 400);
  assert.equal((await requestAs(otherTeacher, `${url}/remove`, {})).status, 403);
  assert.equal((await requestAs(student, `${url}/remove`, {})).status, 403);
  assert.equal((await requestAs(teacher, `${url}/remove`, {})).status, 200);
  assert.equal((await requestAs(teacher, `${url}/remove`, {})).status, 400);
  assert.equal((await requestAs(teacher, url, report)).status, 200);
  const cancelled = await request('/api/lessons', { studentId: 'student-2', teacherId, title: 'Cancelada', startsAt: new Date(Date.now() + 401 * 86400000).toISOString(), duration: 60 });
  assert.equal(cancelled.status, 201);
  assert.equal((await request(`/api/lessons/${cancelled.data.id}/cancel`, {})).status, 200);
  assert.equal((await request(`/api/lessons/${cancelled.data.id}/report`, report)).status, 400);

  const roomId = teacherData.lessons.find(item => item.studentId === 'student-1' && item.status !== 'cancelled').id;
  const oneAbort = new AbortController();
  const twoAbort = new AbortController();
  const first = await fetch(`${base}/api/rooms/${roomId}/events?client=teacher-client`, { headers: { Cookie: teacher.cookie }, signal: oneAbort.signal });
  const firstReader = first.body.getReader();
  await firstReader.read();
  const second = await fetch(`${base}/api/rooms/${roomId}/events?client=student-client`, { headers: { Cookie: student.cookie }, signal: twoAbort.signal });
  const secondReader = second.body.getReader();
  await secondReader.read();
  await firstReader.read();
  assert.equal((await requestAs(admin, `/api/rooms/${roomId}/signal`, { from: 'student-client', to: 'teacher-client', type: 'screen', data: { active: true } })).status, 400);
  assert.equal((await requestAs(student, `/api/rooms/${roomId}/signal`, { from: 'student-client', to: 'teacher-client', type: 'screen', data: { active: true } })).status, 200);
  assert.match(new TextDecoder().decode((await firstReader.read()).value), /event: signal/);
  assert.equal((await requestAs(teacher, '/api/logout', {})).status, 200);
  assert.match(new TextDecoder().decode((await firstReader.read()).value), /event: session-ended/);
  assert.equal((await requestAs(teacher, '/api/data')).status, 401);
  await secondReader.read();
  const studentUser = (await request('/api/users')).data.find(item => item.email === 'aluno-conta@example.com');
  assert.equal((await request(`/api/users/${studentUser.id}/status`, { active: false })).status, 200);
  assert.match(new TextDecoder().decode((await secondReader.read()).value), /event: session-ended/);
  assert.equal((await requestAs(student, '/api/data')).status, 401);
  oneAbort.abort();
  twoAbort.abort();
});

test('nomes legados de modalidades são preservados e podem ser renomeados', async () => {
  const legacy = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  delete legacy.modalities;
  legacy.students[0].instrument = 'Instrumento antigo';
  delete legacy.students[0].instruments;
  legacy.lessons[0].course = 'Instrumento antigo';
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(legacy));
  const before = (await request('/api/data')).data;
  assert.ok(before.modalities.includes('Instrumento antigo'));
  assert.deepEqual(before.students[0].instruments, ['Instrumento antigo']);
  assert.equal((await request('/api/modalities/rename', { oldName: 'Instrumento antigo', name: 'Instrumento atualizado' })).status, 200);
  const after = (await request('/api/data')).data;
  assert.deepEqual(after.students[0].instruments, ['Instrumento atualizado']);
  assert.equal(after.lessons[0].course, 'Instrumento atualizado');
  assert.ok(!after.modalities.includes('Instrumento antigo'));
});
