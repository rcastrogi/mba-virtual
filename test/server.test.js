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
let teacherSession;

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
  teacherSession = await login('professor@example.com', 'teste123');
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
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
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

test('lista de espera é administrativa e o atendimento manual é atômico', async () => {
  const student = await request('/api/students', { name: 'Aluno espera', email: 'espera@example.com', instruments: ['Piano', 'Canto'] });
  assert.equal(student.status, 201);
  const branchId = (await request('/api/data')).data.branches[0].id;
  const preference = { studentId: student.data.id, course: 'Piano', branchId, teacherId, notes: 'À tarde' };
  assert.equal((await requestAs(teacherSession, '/api/waitlist', preference)).status, 403);
  assert.equal((await requestAs(teacherSession, '/api/data')).data.waitlist, undefined);
  assert.equal((await request('/api/waitlist', { ...preference, course: 'Bateria' })).status, 400);
  assert.equal((await request('/api/waitlist', { ...preference, teacherId: 'inexistente' })).status, 400);
  assert.equal((await request('/api/waitlist', { ...preference, branchId: 'inexistente' })).status, 400);
  const entry = await request('/api/waitlist', preference);
  assert.equal(entry.status, 201);
  const startsAt = new Date(Date.now() + 800 * 86400000).toISOString();
  const lesson = { studentId: student.data.id, teacherId, title: 'Piano', course: 'Piano', branchId, startsAt, duration: 60 };
  assert.equal((await request('/api/lessons', lesson)).status, 201);
  assert.equal((await request('/api/lessons', { ...lesson, waitlistId: entry.data.id })).status, 400);
  assert.equal((await request('/api/data')).data.waitlist.find(item => item.id === entry.data.id).status, 'waiting');
  const later = new Date(Date.parse(startsAt) + 2 * 3600000).toISOString();
  const input = { ...lesson, startsAt: later, waitlistId: entry.data.id };
  assert.equal((await request('/api/lessons', { ...input, course: 'Canto' })).status, 400);
  assert.equal((await request('/api/lessons', { ...input, branchId: '' })).status, 400);
  assert.equal((await request('/api/lessons', { ...input, occurrences: [later, new Date(Date.parse(later) + 7 * 86400000).toISOString()] })).status, 400);
  assert.equal((await requestAs(teacherSession, '/api/lessons', input)).status, 403);
  const results = await Promise.all([
    request('/api/lessons', input),
    request('/api/lessons', { ...input, startsAt: new Date(Date.parse(later) + 2 * 3600000).toISOString() })
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 400].sort());
  const scheduled = results.find(result => result.status === 201).data;
  const stored = (await request('/api/data')).data;
  assert.equal(stored.waitlist.find(item => item.id === entry.data.id).lessonId, scheduled.id);
  assert.equal(stored.lessons.filter(item => results.some(result => result.status === 201 && result.data.id === item.id)).length, 1);
  assert.equal((await request(`/api/waitlist/${entry.data.id}/cancel`, {})).status, 400);
  const pending = await request('/api/waitlist', { ...preference, branchId: '', teacherId: '', notes: '' });
  assert.equal(pending.status, 201);
  assert.equal((await requestAs(teacherSession, `/api/waitlist/${pending.data.id}/cancel`, {})).status, 403);
  assert.equal((await request(`/api/waitlist/${pending.data.id}/cancel`, {})).data.status, 'cancelled');
  assert.equal((await request('/api/lessons', { ...input, waitlistId: pending.data.id })).status, 400);
});

test('lista de espera preserva dados legados e acompanha renomeação de modalidade', async () => {
  const stored = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  delete stored.waitlist;
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(stored));
  assert.deepEqual((await request('/api/data')).data.waitlist, []);
  assert.equal((await request('/api/modalities', { name: 'Oboé agenda' })).status, 201);
  const student = await request('/api/students', { name: 'Aluno oboé', email: 'oboe@example.com', instruments: ['Oboé agenda'] });
  const entry = await request('/api/waitlist', { studentId: student.data.id, course: 'Oboé agenda', notes: '' });
  assert.equal(entry.status, 201);
  assert.equal((await request('/api/modalities/rename', { oldName: 'Oboé agenda', name: 'Oboé novo' })).status, 200);
  assert.equal((await request('/api/data')).data.waitlist.find(item => item.id === entry.data.id).course, 'Oboé novo');
});

test('reposição mantém a aula original e exige aluno e modalidade correspondentes', async () => {
  const student = await request('/api/students', { name: 'Aluno reposição', email: 'reposicao@example.com', instruments: ['Piano', 'Canto'] });
  const startsAt = new Date(Date.now() + 900 * 86400000).toISOString();
  const lesson = { studentId: student.data.id, teacherId, title: 'Original', course: 'Piano', startsAt, duration: 60 };
  const original = await request('/api/lessons', lesson);
  assert.equal(original.status, 201);
  const replacement = { ...lesson, title: 'Reposição', startsAt: new Date(Date.parse(startsAt) + 2 * 3600000).toISOString(), replacementForId: original.data.id };
  assert.equal((await requestAs(teacherSession, '/api/lessons', replacement)).status, 403);
  assert.equal((await request('/api/lessons', { ...replacement, studentId: 'student-1' })).status, 400);
  assert.equal((await request('/api/lessons', { ...replacement, course: 'Canto' })).status, 400);
  assert.equal((await request('/api/lessons', { ...replacement, occurrences: [replacement.startsAt, new Date(Date.parse(replacement.startsAt) + 7 * 86400000).toISOString()] })).status, 400);
  const active = await request('/api/lessons', replacement);
  assert.equal(active.status, 201);
  assert.equal(active.data.replacementForId, original.data.id);
  const { conflictWarnings, ...originalLesson } = original.data;
  assert.deepEqual((await request('/api/data')).data.lessons.find(item => item.id === original.data.id), originalLesson);
  assert.equal((await request(`/api/lessons/${original.data.id}/cancel`, {})).status, 200);
  const cancelledOriginal = (await request('/api/data')).data.lessons.find(item => item.id === original.data.id);
  const cancelled = await request('/api/lessons', { ...replacement, startsAt: new Date(Date.parse(startsAt) + 4 * 3600000).toISOString() });
  assert.equal(cancelled.status, 201);
  assert.equal(cancelled.data.replacementForId, original.data.id);
  assert.deepEqual((await request('/api/data')).data.lessons.find(item => item.id === original.data.id), cancelledOriginal);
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
  const conflict = await request('/api/lessons', { ...lesson, startsAt: next.toISOString(), occurrences: [next.toISOString(), third.toISOString()] });
  assert.equal(conflict.status, 400);
  assert.match(conflict.data.error, /Nenhuma aula foi agendada.*conflitos/i);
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
  const bandInput = { title: 'Banda', studentIds: ['student-1'], repertoire: 'Canção' };
  assert.equal((await requestAs(teacherSession, '/api/bands', bandInput)).status, 403);
  assert.equal((await request('/api/bands', { ...bandInput, studentIds: ['student-1', 'student-1'] })).status, 400);
  assert.equal((await request('/api/bands', { ...bandInput, studentIds: ['inexistente'] })).status, 400);
  assert.equal((await request('/api/bands', { ...bandInput, members: 'Externo' })).status, 400);
  const band = await request('/api/bands', bandInput);
  assert.equal(band.status, 201);
  const fixture = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  fixture.bands.find(item => item.id === band.data.id).members = 'Texto legado';
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(fixture));
  assert.equal((await requestAs(teacherSession, `/api/bands/${band.data.id}`, bandInput)).status, 403);
  const edited = await request(`/api/bands/${band.data.id}`, { ...bandInput, studentIds: ['student-2'] });
  assert.equal(edited.status, 200);
  assert.deepEqual(edited.data.studentIds, ['student-2']);
  assert.equal(edited.data.members, 'Texto legado');
  assert.equal((await requestAs(teacherSession, '/api/data')).data.bands.find(item => item.id === band.data.id).studentIds, undefined);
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

test('salas e estúdios compartilham agenda de aulas e ensaios', async () => {
  const space = { name: 'Estúdio teste', type: 'studio', equipment: 'Bateria', active: true, modalities: ['Bateria'] };
  assert.equal((await requestAs(teacherSession, '/api/spaces', space)).status, 403);
  const studio = await request('/api/spaces', space);
  assert.equal(studio.status, 201);
  assert.equal((await request('/api/spaces', { ...space, name: 'ESTUDIO TESTE' })).status, 400);
  const room = await request('/api/spaces', { ...space, name: 'Sala teste', type: 'room' });
  assert.equal(room.status, 201);
  const band = await request('/api/bands', { title: 'Banda de ensaio', studentIds: ['student-1'], repertoire: 'Canção' });
  assert.equal(band.status, 201);
  const student = await request('/api/students', { name: 'Aluno de estúdio', email: 'estudio@example.com', instruments: ['Bateria'] });
  assert.equal(student.status, 201);
  const start = Date.now() + 600 * 86400000;
  const iso = minutes => new Date(start + minutes * 60000).toISOString();
  const booking = { bandId: band.data.id, spaceId: studio.data.id, startsAt: iso(0), duration: 60 };
  assert.equal((await request('/api/bookings', { ...booking, teacherId: 'inexistente' })).status, 400);
  assert.equal((await request('/api/bookings', { ...booking, spaceId: room.data.id })).status, 400);
  const booked = await requestAs(teacherSession, '/api/bookings', { ...booking, teacherId });
  assert.equal(booked.status, 201);
  assert.equal(booked.data.teacherId, teacherId);
  assert.equal((await request(`/api/bookings/${booked.data.id}/teacher`, { teacherId: 'inexistente' })).status, 400);
  assert.equal((await request(`/api/bookings/${booked.data.id}/teacher`, { teacherId: '' })).data.teacherId, undefined);
  assert.equal((await request(`/api/bookings/${booked.data.id}/teacher`, { teacherId })).data.teacherId, teacherId);
  assert.equal((await request('/api/bookings', { ...booking, spaceId: studio.data.id, startsAt: iso(30) })).status, 400);
  const lesson = { studentId: student.data.id, teacherId, title: 'Bateria presencial', course: 'Bateria', mode: 'in_person', spaceId: studio.data.id, startsAt: iso(30), duration: 60 };
  assert.equal((await request('/api/lessons', lesson)).status, 400);
  assert.equal((await request('/api/lessons', { ...lesson, course: 'Canto', startsAt: iso(60) })).status, 400);
  const physical = await request('/api/lessons', { ...lesson, startsAt: iso(60) });
  assert.equal(physical.status, 201);
  assert.equal((await request(`/api/rooms/${physical.data.id}/events?client=test`)).status, 404);
  assert.equal((await request(`/api/lessons/${physical.data.id}/reschedule`, { startsAt: iso(30) })).status, 400);
  assert.equal((await requestAs(teacherSession, `/api/bookings/${booked.data.id}/reschedule`, { startsAt: iso(60) })).status, 400);
  assert.equal((await request(`/api/spaces/${studio.data.id}`, { ...space, active: false })).status, 400);
  assert.equal((await request(`/api/spaces/${studio.data.id}`, { ...space, type: 'room' })).status, 400);
  assert.equal((await request(`/api/spaces/${studio.data.id}`, { ...space, modalities: ['Piano'] })).status, 400);
  const before = (await request('/api/data')).data.lessons.length;
  assert.equal((await request('/api/lessons', { ...lesson, startsAt: iso(-10080), occurrences: [iso(-10080), iso(0)] })).status, 400);
  assert.equal((await request('/api/data')).data.lessons.length, before);
  const teacherData = (await requestAs(teacherSession, '/api/data')).data;
  assert.deepEqual(teacherData.bands.find(item => item.id === band.data.id), { id: band.data.id, title: band.data.title });
  assert.ok(teacherData.bookings.some(item => item.id === booked.data.id));
  assert.ok(teacherData.spaceSchedule.every(item => Object.keys(item).sort().join(',') === 'branchId,duration,spaceId,startsAt'));
  assert.equal((await requestAs(teacherSession, `/api/bookings/${booked.data.id}/cancel`, {})).status, 200);
  assert.equal((await request(`/api/lessons/${physical.data.id}/reschedule`, { startsAt: iso(0) })).status, 200);
  const concurrent = await Promise.all([
    request('/api/bookings', { ...booking, startsAt: iso(180) }),
    requestAs(teacherSession, '/api/bookings', { ...booking, startsAt: iso(180) })
  ]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [201, 400]);
  const renamed = await request('/api/modalities/rename', { oldName: 'Bateria', name: 'Bateria acústica' });
  assert.equal(renamed.status, 200);
  const data = (await request('/api/data')).data;
  assert.deepEqual(data.spaces.find(item => item.id === studio.data.id).modalities, ['Bateria acústica']);
  assert.equal(data.lessons.find(item => item.id === physical.data.id).course, 'Bateria acústica');
});

test('filiais, dados pessoais e valores financeiros respeitam permissões', async () => {
  const personal = {
    phone: '', birthDate: '', cpf: '', address: {
      postalCode: '', street: 'Rua fictícia', number: '1', complement: '', district: '', city: '', region: '', country: 'Brasil'
    }
  };
  const initial = (await request('/api/data')).data;
  assert.equal(initial.students.find(item => item.id === 'student-1').branchId, 'branch-matriz');
  assert.equal(initial.lessons.find(item => item.id === 'aula-exemplo').branchId, 'branch-matriz');
  assert.equal((await requestAs(teacherSession, '/api/branches', { name: 'Outra' })).status, 403);
  const branch = await request('/api/branches', { name: 'Filial teste' });
  assert.equal(branch.status, 201);
  assert.equal((await request('/api/branches', { name: 'filial teste' })).status, 400);
  const profile = { name: 'Ana Martins', email: 'ana@example.com', instruments: ['Violão'], branchId: branch.data.id, personal };
  assert.equal((await request('/api/students/student-1/profile', { ...profile, personal: { ...personal, cpf: 'ABC12345678' } })).status, 400);
  assert.equal((await request('/api/students/student-1/profile', profile)).status, 200);
  const teacherProfile = { name: 'Professor teste', email: 'professor@example.com', modalities: ['Violão'], branchId: branch.data.id, personal };
  assert.equal((await request(`/api/teachers/${teacherId}/profile`, teacherProfile)).status, 200);
  assert.equal((await requestAs(teacherSession, '/api/teachers')).status, 403);
  const teacherView = (await requestAs(teacherSession, '/api/data')).data;
  assert.equal(teacherView.students.find(item => item.id === 'student-1').personal, undefined);
  assert.equal((await request('/api/teachers')).data.find(item => item.id === teacherId).personal.address.street, 'Rua fictícia');
  const room = await request('/api/spaces', { name: 'Sala de teste filial', type: 'room', equipment: '', active: true, modalities: ['Violão'], branchId: branch.data.id });
  assert.equal(room.status, 201);
  const studio = await request('/api/spaces', { name: 'Estúdio filial', type: 'studio', equipment: '', active: true, modalities: ['Violão'], branchId: branch.data.id });
  const bandId = (await request('/api/data')).data.bands[0].id;
  const booking = { bandId, spaceId: studio.data.id, startsAt: new Date(Date.now() + 1202 * 86400000).toISOString(), duration: 60 };
  assert.equal((await request('/api/bookings', { ...booking, branchId: 'branch-matriz' })).status, 400);
  assert.equal((await request('/api/bookings', { ...booking, branchId: branch.data.id })).data.branchId, branch.data.id);
  const lesson = { studentId: 'student-1', teacherId, title: 'Filial', course: 'Violão', mode: 'in_person', spaceId: room.data.id, startsAt: new Date(Date.now() + 1200 * 86400000).toISOString(), duration: 60 };
  assert.equal((await request('/api/lessons', { ...lesson, branchId: 'branch-matriz' })).status, 400);
  assert.equal((await request('/api/lessons', { ...lesson, branchId: branch.data.id })).status, 201);
  const virtual = await request('/api/lessons', { ...lesson, mode: 'virtual', spaceId: '', branchId: '', startsAt: new Date(Date.now() + 1201 * 86400000).toISOString() });
  assert.equal(virtual.data.branchId, null);
  assert.equal((await request('/api/data')).data.lessons.find(item => item.id === virtual.data.id).branchId, null);
  assert.equal((await requestAs(teacherSession, '/api/financial/status')).status, 403);
  assert.equal((await request('/api/financial/fees', { password: 'senha financeira' })).status, 400);
  assert.equal((await request('/api/financial/password', { newPassword: 'senha financeira' })).status, 200);
  assert.equal((await request('/api/financial/fees', { password: 'senha errada' })).status, 403);
  assert.equal((await request('/api/financial/fees/save', { password: 'senha financeira', teacherId, course: 'Violão', amountCents: 12345 })).status, 200);
  assert.equal((await request('/api/financial/fees', { password: 'senha financeira' })).data.fees[0].amountCents, 12345);
  assert.equal((await requestAs(teacherSession, '/api/financial/fees', { password: 'senha financeira' })).status, 403);
  const common = JSON.stringify([(await request('/api/data')).data, (await request('/api/users')).data, (await request('/api/teachers')).data]);
  assert.ok(!common.includes('12345'));
  assert.equal((await request('/api/financial/password', { password: 'senha financeira', newPassword: 'nova senha financeira' })).status, 200);
  assert.equal((await request('/api/financial/fees', { password: 'senha financeira' })).status, 403);
  assert.equal((await request('/api/financial/fees', { password: 'nova senha financeira' })).status, 200);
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
  const teacher = teacherSession;
  const student = await invitedAccount('Aluno teste', 'aluno-conta@example.com', 'student', ['student-1']);
  const guardian = await invitedAccount('Responsável teste', 'responsavel@example.com', 'guardian', ['student-2']);
  assert.equal((await requestAs(teacher, '/api/modalities', { name: 'Outro instrumento' })).status, 403);
  assert.equal((await requestAs(student, '/api/modalities/rename', { oldName: 'Piano', name: 'Piano novo' })).status, 403);

  const studentData = (await requestAs(student, '/api/data')).data;
  assert.deepEqual(studentData.students.map(item => item.id), ['student-1']);
  assert.equal(studentData.students[0].personal, undefined);
  assert.ok(studentData.lessons.every(item => item.studentId === 'student-1'));
  assert.equal(studentData.users, undefined);
  assert.equal(studentData.invitations, undefined);
  assert.equal(studentData.waitlist, undefined);
  assert.equal((await requestAs(student, '/api/waitlist', { studentId: 'student-1', course: 'Violão', notes: '' })).status, 403);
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
  const spaceData = (await request('/api/data')).data;
  const studio = spaceData.spaces.find(item => item.name === 'Estúdio teste');
  const band = spaceData.bands.find(item => item.title === 'Banda de ensaio');
  const privateBooking = await request('/api/bookings', { bandId: band.id, spaceId: studio.id, startsAt: new Date(Date.now() + 900 * 86400000).toISOString(), duration: 60 });
  assert.equal(privateBooking.status, 201);
  assert.equal((await requestAs(teacher, `/api/bookings/${privateBooking.data.id}/cancel`, {})).status, 403);
  assert.equal((await requestAs(student, '/api/bookings', { bandId: band.id, spaceId: studio.id, startsAt: new Date(Date.now() + 901 * 86400000).toISOString(), duration: 60 })).status, 403);
  assert.ok(!(await requestAs(teacher, '/api/data')).data.bookings.some(item => item.id === privateBooking.data.id));
  assert.deepEqual((await requestAs(student, '/api/data')).data.spaceSchedule, []);
  const studentSpace = await request('/api/spaces', { name: 'Sala de violão', type: 'room', equipment: '', active: true, modalities: ['Violão'] });
  const studentLesson = await request('/api/lessons', { studentId: 'student-1', teacherId, title: 'Aula presencial do aluno', course: 'Violão',
    mode: 'in_person', spaceId: studentSpace.data.id, startsAt: new Date(Date.now() + 902 * 86400000).toISOString(), duration: 60 });
  assert.equal(studentLesson.status, 201);
  const visiblePhysical = (await requestAs(student, '/api/data')).data.lessons.find(item => item.id === studentLesson.data.id);
  assert.equal(visiblePhysical.spaceName, 'Sala de violão');
  assert.equal(visiblePhysical.report, undefined);
  assert.equal((await requestAs(student, `/api/rooms/${studentLesson.data.id}/events?client=test`)).status, 404);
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
  for (const account of [student, guardian]) {
    const visible = (await requestAs(account, '/api/data')).data.lessons.find(item => item.id === scheduled.data.id);
    assert.equal(visible.report, undefined);
    assert.deepEqual(visible.attendanceSummary, { outcome: 'held', attendance: 'present' });
    assert.ok(!JSON.stringify(visible).includes('Evoluiu'));
  }
  assert.ok(!(await requestAs(otherTeacher, '/api/data')).data.lessons.some(item => item.id === scheduled.data.id));
  assert.equal((await requestAs(teacher, url, { ...report, attendance: 'absent', outcome: 'not_held' })).status, 200);
  assert.deepEqual((await requestAs(student, '/api/data')).data.lessons.find(item => item.id === scheduled.data.id).attendanceSummary,
    { outcome: 'not_held', attendance: 'absent' });
  const stored = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  assert.equal(stored.lessons.find(item => item.id === scheduled.data.id).report.attendance, 'absent');
  for (const action of ['cancel', 'reschedule', 'teacher']) assert.equal((await request(`/api/lessons/${scheduled.data.id}/${action}`, {})).status, 400);
  assert.equal((await requestAs(otherTeacher, `${url}/remove`, {})).status, 403);
  assert.equal((await requestAs(student, `${url}/remove`, {})).status, 403);
  assert.equal((await requestAs(teacher, `${url}/remove`, {})).status, 200);
  assert.equal((await requestAs(student, '/api/data')).data.lessons.find(item => item.id === scheduled.data.id).attendanceSummary, undefined);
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
