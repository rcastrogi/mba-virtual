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
let teacherSession;

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'music-beat-test-'));
  process.env.DATA_FILE = path.join(tempDir, 'data.json');
  server = require('../server');
  await server.createInitialAdmin('Admin teste', 'admin@example.com', 'admin123');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await login('admin@example.com', 'admin123');
  const invite = await request('/api/invitations', { name: 'Professor teste', email: 'professor@example.com', role: 'teacher', studentIds: [] });
  assert.equal(invite.status, 201);
  assert.equal((await publicPost('/api/activate', { token: invite.data.token, password: 'teste123' })).status, 200);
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
test('ensaios preservam integrantes, alertam conflitos e restringem registros', async () => {
  const bandInput = { title: 'Banda histórico', studentIds: ['student-1', 'student-2'], repertoire: 'Música' };
  const band = await request('/api/bands', bandInput);
  const studio = await request('/api/spaces', { name: 'Estúdio histórico', type: 'studio', equipment: '', active: true, modalities: ['Piano'] });
  const startsAt = new Date(Date.now() + 2000 * 86400000).toISOString();
  const lesson = await request('/api/lessons', { studentId: 'student-1', teacherId, title: 'Conflito', course: 'Violão', startsAt, duration: 60 });
  assert.equal(lesson.status, 201);
  const booking = await request('/api/bookings', { bandId: band.data.id, spaceId: studio.data.id, teacherId, startsAt, duration: 60 });
  assert.equal(booking.status, 201);
  assert.deepEqual(booking.data.conflictWarnings, { studentConflict: true, teacherConflict: true, unknownParticipants: false });
  assert.equal((await request(`/api/bands/${band.data.id}`, { ...bandInput, studentIds: ['student-2'] })).status, 200);
  assert.deepEqual((await request('/api/data')).data.bookings.find(item => item.id === booking.data.id).studentIds, ['student-1', 'student-2']);

  async function account(email, role, studentIds = []) {
    const invite = await request('/api/invitations', { name: email, email, role, studentIds });
    assert.equal(invite.status, 201);
    assert.equal((await publicPost('/api/activate', { token: invite.data.token, password: 'senha-teste' })).status, 200);
    return login(email, 'senha-teste');
  }
  const student = await account('ensaio-aluno@example.com', 'student', ['student-1']);
  const guardian = await account('ensaio-responsavel@example.com', 'guardian', ['student-2']);
  const otherTeacher = await account('ensaio-outro-professor@example.com', 'teacher');
  const reportUrl = `/api/bookings/${booking.data.id}/report`;
  const report = { repertoire: 'Repertório fictício', attendance: [{ studentId: 'student-1', status: 'present' }, { studentId: 'student-2', status: 'absent' }] };
  assert.equal((await requestAs(teacherSession, reportUrl, report)).status, 400);
  assert.equal((await requestAs(otherTeacher, reportUrl, report)).status, 403);
  assert.equal((await requestAs(student, reportUrl, report)).status, 403);
  const fixture = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  fixture.bookings.find(item => item.id === booking.data.id).startsAt = new Date(Date.now() - 86400000).toISOString();
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(fixture));
  assert.equal((await requestAs(teacherSession, reportUrl, { ...report, attendance: [report.attendance[0]] })).status, 400);
  assert.equal((await requestAs(teacherSession, reportUrl, report)).status, 200);
  for (const account of [student, guardian, teacherSession, admin]) {
    const visible = (await requestAs(account, '/api/data')).data.bookings.find(item => item.id === booking.data.id);
    assert.equal(visible.rehearsalReport.repertoire, report.repertoire);
    assert.deepEqual(visible.studentIds, ['student-1', 'student-2']);
  }
  assert.ok(!(await requestAs(otherTeacher, '/api/data')).data.bookings.some(item => item.id === booking.data.id));
  assert.equal((await request(`/api/bookings/${booking.data.id}/cancel`, {})).status, 400);
  assert.equal((await requestAs(otherTeacher, `${reportUrl}/remove`, {})).status, 403);
  assert.equal((await requestAs(teacherSession, `${reportUrl}/remove`, {})).status, 200);
  assert.equal((await request(`/api/bookings/${booking.data.id}/cancel`, {})).status, 200);

  const later = new Date(Date.now() + 2001 * 86400000).toISOString();
  const second = await request('/api/bookings', { bandId: band.data.id, spaceId: studio.data.id, startsAt: later, duration: 60 });
  const firstInSeries = new Date(Date.parse(later) - 7 * 86400000).toISOString();
  const countBefore = (await request('/api/data')).data.lessons.length;
  const series = await request('/api/lessons', { studentId: 'student-2', teacherId, title: 'Série com ensaio', startsAt: firstInSeries,
    occurrences: [firstInSeries, later], duration: 60 });
  assert.equal(series.status, 400);
  assert.match(series.data.error, /ensaio/);
  assert.equal((await request('/api/data')).data.lessons.length, countBefore);
  const otherLesson = await request('/api/lessons', { studentId: 'student-2', teacherId, title: 'Conflito inverso', startsAt: later, duration: 60 });
  assert.equal(second.status, 201);
  assert.equal(otherLesson.status, 201);
  assert.equal(otherLesson.data.conflictWarnings.studentConflict, true);

  const legacyAt = new Date(Date.now() + 2002 * 86400000).toISOString();
  const old = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  old.bookings.push({ id: 'legacy-booking-test', bandId: band.data.id, spaceId: studio.data.id, branchId: studio.data.branchId,
    startsAt: legacyAt, duration: 60, createdBy: 'legacy' });
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(old));
  const legacyConflict = await request('/api/lessons', { studentId: 'student-1', teacherId, title: 'Ensaio antigo', startsAt: legacyAt, duration: 60 });
  assert.equal(legacyConflict.data.conflictWarnings.unknownParticipants, true);
  assert.equal((await requestAs(teacherSession, '/api/bookings/legacy-booking-test/participants', { studentIds: ['student-2'] })).status, 403);
  assert.equal((await request('/api/bookings/legacy-booking-test/participants', { studentIds: ['student-1'] })).status, 400);
  assert.equal((await request('/api/bookings/legacy-booking-test/participants', { studentIds: ['student-2'] })).status, 200);
  assert.equal((await request('/api/bookings/legacy-booking-test/participants', { studentIds: ['student-2'] })).status, 400);
});

