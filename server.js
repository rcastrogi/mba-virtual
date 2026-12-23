const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const auth = require('./auth');

const root = path.join(__dirname, 'public');
const dataFile = process.env.DATA_FILE || path.join(__dirname, 'data', 'demo.json');
const postgres = process.env.DATABASE_URL ? require('./postgres-storage').createPostgresStorage(process.env.DATABASE_URL) : null;
if (!postgres && (process.env.RENDER === 'true' || process.env.NODE_ENV === 'production')) {
  throw new Error('DATABASE_URL é obrigatório no Render e em produção; os dados locais não são persistentes.');
}
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const appOrigin = process.env.APP_ORIGIN || '';
const basePath = process.env.BASE_PATH || '';
if (basePath && !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(basePath)) {
  throw new Error('BASE_PATH deve ser um caminho absoluto sem barra final, por exemplo /mba.');
}
if (appOrigin) {
  const parsed = new URL(appOrigin);
  if (parsed.origin !== appOrigin || !['https:', 'http:'].includes(parsed.protocol)) throw new Error('APP_ORIGIN deve ser uma origem HTTP(S), sem caminho ou barra final.');
  if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) throw new Error('APP_ORIGIN precisa usar HTTPS fora do localhost.');
}
if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !appOrigin.startsWith('https://')) {
  throw new Error('Para escutar fora do localhost, configure APP_ORIGIN com HTTPS e proteja o servidor atrás de um proxy seguro.');
}
const secureCookies = appOrigin.startsWith('https://');
const rooms = new Map();
const maxParticipants = 6;
const defaultModalities = ['Violão', 'Piano', 'Guitarra', 'Canto', 'Bateria', 'Violino', 'Teclado', 'Baixo', 'Ukulele', 'Saxofone'];
const mainBranchId = 'branch-matriz';
const auditRetentionMs = 365 * 24 * 60 * 60 * 1000;
const iceServers = process.env.ICE_SERVERS ? JSON.parse(process.env.ICE_SERVERS) : [];
if (!Array.isArray(iceServers) || iceServers.some(server => !server || !server.urls ||
    !(typeof server.urls === 'string' || (Array.isArray(server.urls) && server.urls.every(url => typeof url === 'string'))))) {
  throw new Error('ICE_SERVERS deve conter uma lista JSON de servidores ICE com urls válidas.');
}

const initialData = () => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(18, 0, 0, 0);
  return {
    students: [
    { id: 'student-1', name: 'Ana Martins', instrument: 'Violão', email: 'ana@example.com' },
    { id: 'student-2', name: 'Pedro Costa', instrument: 'Bateria', email: 'pedro@example.com' },
    { id: 'student-3', name: 'Julia Almeida', instrument: 'Canto', email: 'julia@example.com' }
    ],
    lessons: [{ id: 'aula-exemplo', studentId: 'student-1', teacher: 'Professor exemplo', title: 'Aula de violão', startsAt: tomorrow.toISOString(), duration: 60 }]
  };
};

let writeQueue = Promise.resolve();
let initialization;
async function initializeData() {
  try {
    await fs.access(dataFile);
  } catch (error) {
    if (error.code === 'ENOENT') {
      await fs.mkdir(path.dirname(dataFile), { recursive: true });
      try {
        await fs.writeFile(dataFile, JSON.stringify(initialData(), null, 2), { flag: 'wx' });
      } catch (createError) {
        if (createError.code !== 'EEXIST') throw createError;
      }
      return;
    }
    throw error;
  }
}

async function loadData() {
  initialization ||= initializeData();
  await initialization;
  return normalizeData(JSON.parse(await fs.readFile(dataFile, 'utf8')));
}
function normalizeData(data) {
  data.modalities ??= [...defaultModalities];
  data.branches ??= [{ id: mainBranchId, name: 'Matriz' }];
  const names = new Map(data.modalities.map(name => [modalityKey(name), name]));
  function existingName(name) {
    const key = modalityKey(name);
    if (!names.has(key)) {
      names.set(key, name.trim());
      data.modalities.push(name.trim());
    }
    return names.get(key);
  }
  for (const student of data.students) {
    student.instruments ??= student.instrument ? [student.instrument] : [];
    student.instruments = [...new Set(student.instruments.map(existingName))];
    if (student.instrument) student.instrument = existingName(student.instrument);
  }
  for (const lesson of data.lessons) if (lesson.course) lesson.course = existingName(lesson.course);
  data.materials ??= [];
  data.studies ??= [];
  data.evaluations ??= [];
  data.bands ??= [];
  data.spaces ??= [];
  data.bookings ??= [];
  data.users ??= [];
  data.invitations ??= [];
  data.teacherFees ??= [];
  data.tuitionCharges ??= [];
  data.teacherEarnings ??= [];
  data.auditLog ??= [];
  data.passwordRecoveries ??= [];
  data.sessions ??= [];
  data.waitlist ??= [];
  data.notices ??= [];
  data.privacyRequests ??= [];
  for (const student of data.students) student.branchId ??= mainBranchId;
  for (const user of data.users) if (user.role === 'teacher') {
    user.branchId ??= mainBranchId;
    user.modalities ??= [];
  }
  for (const invite of data.invitations) if (invite.role === 'teacher') invite.branchId ??= mainBranchId;
  for (const space of data.spaces) space.branchId ??= mainBranchId;
  for (const booking of data.bookings) booking.branchId ??= data.spaces.find(space => space.id === booking.spaceId)?.branchId || mainBranchId;
  for (const lesson of data.lessons) {
    if (!Object.hasOwn(lesson, 'branchId')) lesson.branchId = data.spaces.find(space => space.id === lesson.spaceId)?.branchId || mainBranchId;
  }
  return data;
}

async function readData() {
  if (postgres) return normalizeData(await postgres.read());
  await writeQueue;
  return loadData();
}

function updateData(update) {
  if (postgres) return postgres.update(data => update(normalizeData(data)));
  const result = writeQueue.then(async () => {
    const data = await loadData();
    const value = update(data);
    await fs.mkdir(path.dirname(dataFile), { recursive: true });
    const temporary = `${dataFile}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' });
      await fs.rename(temporary, dataFile);
    } catch (error) {
      await fs.rm(temporary, { force: true });
      throw error;
    }
    return value;
  });
  writeQueue = result.catch(() => {});
  return result;
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

class BodyTooLarge extends Error {}
async function body(req) {
  let text = '';
  let bytes = 0;
  req.setEncoding('utf8');
  for await (const chunk of req) {
    bytes += Buffer.byteLength(chunk, 'utf8');
    if (bytes > 65536) throw new BodyTooLarge('Conteúdo muito grande.');
    text += chunk;
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new SyntaxError('JSON inválido.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new SyntaxError('JSON inválido.');
  return parsed;
}

function validText(value, max = 100) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
}
function validEmail(value) {
  return validText(value, 254) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}
function modalityKey(value) {
  return value.trim().normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR');
}
function studentIdsFor(user, data) {
  if (user.role === 'admin') return new Set(data.students.map(student => student.id));
  if (user.role === 'teacher') return new Set(data.lessons.filter(lesson => lesson.teacherId === user.id).map(lesson => lesson.studentId));
  return new Set(['student', 'guardian'].includes(user.role) ? (user.studentIds || []) : []);
}
function canSeeLesson(user, lesson) {
  return user.role === 'admin' || (user.role === 'teacher' && lesson.teacherId === user.id) ||
    (['student', 'guardian'].includes(user.role) && (user.studentIds || []).includes(lesson.studentId));
}
function canTeachStudent(user, studentId, data) {
  return user.role === 'admin' || (user.role === 'teacher' && studentIdsFor(user, data).has(studentId));
}
function canManageLesson(user, lesson) {
  return user.role === 'admin' || (user.role === 'teacher' && lesson.teacherId === user.id);
}
function financeDate(value) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(value)).filter(part => ['year', 'month', 'day'].includes(part.type)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function validFinanceMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && !value.startsWith('0000-');
}
function validFinanceDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function eligibleEarning(lesson) {
  return lesson.status !== 'cancelled' && lesson.report?.outcome === 'held' && lesson.report.attendance === 'present';
}
function earlierEarning(item) {
  const { history, ...previous } = item;
  return { ...previous, supersededAt: new Date().toISOString() };
}
function captureEarning(data, lesson) {
  if (!eligibleEarning(lesson)) return;
  const existing = data.teacherEarnings.find(item => item.lessonId === lesson.id);
  if (existing && existing.teacherId === (lesson.teacherId || null) && existing.course === (lesson.course || null)) return;
  const fee = data.teacherFees.find(item => item.teacherId === lesson.teacherId && item.course === lesson.course);
  const snapshot = { lessonId: lesson.id, teacherId: lesson.teacherId || null, course: lesson.course || null,
    amountCents: fee ? fee.amountCents : null, fixedAt: new Date().toISOString(), source: fee ? 'fee' : 'missing' };
  if (existing) {
    snapshot.history = [...(existing.history || []), earlierEarning(existing)];
    data.teacherEarnings.splice(data.teacherEarnings.indexOf(existing), 1, snapshot);
  }
  else data.teacherEarnings.push(snapshot);
}
function financialPeriod(data, month) {
  const charges = data.tuitionCharges.filter(item => item.month === month);
  const earnings = data.lessons.filter(lesson => eligibleEarning(lesson) && Number.isFinite(Date.parse(lesson.startsAt)) &&
    financeDate(lesson.startsAt).slice(0, 7) === month).map(lesson => {
    const snapshot = data.teacherEarnings.find(item => item.lessonId === lesson.id &&
      item.teacherId === (lesson.teacherId || null) && item.course === (lesson.course || null));
    return { lessonId: lesson.id, studentId: lesson.studentId, teacherId: lesson.teacherId || null, teacher: lesson.teacher,
      course: lesson.course || null, title: lesson.title, startsAt: lesson.startsAt,
      amountCents: snapshot?.amountCents ?? null, source: snapshot?.source || 'legacy', fixedAt: snapshot?.fixedAt || null,
      reason: snapshot?.reason || null, history: snapshot?.history || [] };
  });
  return { month, charges, earnings };
}
class AccessDenied extends Error {
  constructor() { super('Acesso não permitido.'); }
}
function allowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (appOrigin) return origin === appOrigin;
  const port = req.socket.localPort;
  return origin === `http://localhost:${port}` || origin === `http://127.0.0.1:${port}` || origin === `http://[::1]:${port}`;
}
function closeSessionRooms(session) {
  for (const room of rooms.values()) for (const participant of room.values()) {
    if (participant.sessionId === session.id) {
      sendEvent(participant.res, 'session-ended', {});
      participant.res.end();
    }
  }
}
function pruneAudit(data, now = Date.now()) {
  data.auditLog = data.auditLog.filter(entry => Date.parse(entry.at) > now - auditRetentionMs);
}
function audit(data, actorId, action, targetId) {
  const now = Date.now();
  pruneAudit(data, now);
  data.auditLog.push({ id: randomUUID(), at: new Date(now).toISOString(), actorId, action, targetId });
}
function minorsWithoutGuardians(data) {
  const today = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date()).filter(part => ['year', 'month', 'day'].includes(part.type)).map(part => [part.type, Number(part.value)]));
  return data.students.filter(student => {
    const birth = student.personal?.birthDate;
    if (typeof birth !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birth)) return false;
    const date = new Date(`${birth}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== birth) return false;
    let age = today.year - date.getUTCFullYear();
    if (today.month < date.getUTCMonth() + 1 || (today.month === date.getUTCMonth() + 1 && today.day < date.getUTCDate())) age--;
    return age >= 0 && age < 18 && !data.users.some(user =>
      user.role === 'guardian' && user.active !== false && (user.studentIds || []).includes(student.id));
  }).map(student => student.id);
}
function visibleData(user, data) {
  const ids = studentIdsFor(user, data);
  const staff = ['admin', 'teacher'].includes(user.role);
  return {
    modalities: data.modalities,
    branches: data.branches,
    ...(user.role === 'admin' ? { minorsWithoutGuardians: minorsWithoutGuardians(data) } : {}),
    ...(user.role === 'admin' ? { waitlist: data.waitlist } : {}),
    notices: user.role === 'admin' ? data.notices.map(({ readBy, ...notice }) => notice) :
      ['student', 'guardian'].includes(user.role) ? data.notices.filter(notice =>
        notice.status === 'published' && notice.studentIds.some(id => ids.has(id))).map(({ readBy, studentIds, ...notice }) => ({
          ...notice, studentIds: studentIds.filter(id => ids.has(id)), read: readBy.includes(user.id)
        })) : [],
    students: data.students.filter(student => ids.has(student.id)).map(student => {
      if (user.role === 'admin') return student;
      const { personal, ...visibleStudent } = student;
      return visibleStudent;
    }),
    lessons: data.lessons.filter(lesson => canSeeLesson(user, lesson)).map(lesson => {
      const { report, ...visibleLesson } = lesson;
      return {
        ...visibleLesson,
        ...(staff && report ? { report } : {}),
        ...(!staff && report ? { attendanceSummary: { outcome: report.outcome, attendance: report.attendance } } : {}),
        ...(lesson.spaceId ? { spaceName: data.spaces.find(space => space.id === lesson.spaceId)?.name || 'Espaço não encontrado' } : {})
      };
    }),
    materials: data.materials.filter(item => ids.has(item.studentId) &&
      (!item.lessonId || data.lessons.some(lesson => lesson.id === item.lessonId && canSeeLesson(user, lesson)))),
    studies: data.studies.filter(item => ids.has(item.studentId)),
    evaluations: user.role === 'admin' ? data.evaluations : user.role === 'teacher' ?
      data.evaluations.filter(item => item.teacherId === user.id) : [],
    bands: user.role === 'admin' ? data.bands : user.role === 'teacher' ? data.bands.map(({ id, title }) => ({ id, title })) : [],
    spaces: staff ? data.spaces : [],
    bookings: data.bookings.filter(item => user.role === 'admin' ||
      (user.role === 'teacher' && (item.createdBy === user.id || item.teacherId === user.id)) ||
      (['student', 'guardian'].includes(user.role) && item.studentIds?.some(id => ids.has(id)))).map(item => {
      const canViewReport = user.role === 'admin' || (user.role === 'teacher' && item.teacherId === user.id) ||
        (['student', 'guardian'].includes(user.role) && item.studentIds?.some(id => ids.has(id)));
      const { rehearsalReport, studentIds, ...booking } = item;
      return { ...booking, hasRehearsalReport: Boolean(rehearsalReport), ...(canViewReport && studentIds ? { studentIds,
        participantNames: Object.fromEntries(studentIds.map(id => [id, data.students.find(student => student.id === id)?.name || 'Aluno não encontrado'])) } : {}),
        ...(canViewReport && rehearsalReport ? { rehearsalReport } : {}),
        bandTitle: data.bands.find(band => band.id === item.bandId)?.title || 'Banda não encontrada',
        spaceName: data.spaces.find(space => space.id === item.spaceId)?.name || 'Espaço não encontrado' };
    }),
    spaceSchedule: staff ? [
      ...data.lessons.filter(item => item.spaceId && item.status !== 'cancelled'),
      ...data.bookings.filter(item => item.status !== 'cancelled')
    ].map(({ spaceId, startsAt, duration, branchId }) => ({ spaceId, startsAt, duration, branchId })) : [],
    teachers: user.role === 'admin' ? data.users.filter(item => item.role === 'teacher' && item.active !== false).map(auth.publicUser) :
      user.role === 'teacher' ? [auth.publicUser(user)] : []
  };
}

function validInstruments(instruments) {
  return Array.isArray(instruments) && instruments.length >= 1 && instruments.length <= 20 &&
    instruments.every(value => validText(value, 60)) &&
    new Set(instruments.map(value => value.trim().toLocaleLowerCase('pt-BR'))).size === instruments.length;
}
class InvalidInput extends Error {}
function branchIdFor(value, data, optional = false) {
  const id = value === undefined ? mainBranchId : value;
  if (optional && (id === '' || id === null)) return null;
  if (!validText(id, 80) || !data.branches.some(branch => branch.id === id)) throw new InvalidInput('Selecione uma filial válida.');
  return id;
}

function validCpf(value) {
  if (!/^\d{11}$/.test(value) || /^(\d)\1{10}$/.test(value)) return false;
  for (let length = 9; length <= 10; length++) {
    let sum = 0;
    for (let index = 0; index < length; index++) sum += Number(value[index]) * (length + 1 - index);
    if ((sum * 10 % 11) % 10 !== Number(value[length])) return false;
  }
  return true;
}

function personalData(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InvalidInput('Dados pessoais inválidos.');
  const address = value.address;
  if (!address || typeof address !== 'object' || Array.isArray(address)) throw new InvalidInput('Endereço inválido.');
  const fields = { phone: 30, birthDate: 10, cpf: 18 };
  const addressFields = { postalCode: 9, street: 120, number: 30, complement: 100, district: 100, city: 100, region: 2, country: 80 };
  const collect = (source, limits) => Object.fromEntries(Object.entries(limits).map(([field, max]) => {
    const text = source[field];
    if (typeof text !== 'string' || text.trim().length > max) throw new InvalidInput('Confira os campos dos dados pessoais e endereço.');
    return [field, text.trim()];
  }));
  const person = collect(value, fields);
  person.address = collect(address, addressFields);
  const cpf = person.cpf.replace(/[.\-\s]/g, '');
  if (cpf && !validCpf(cpf)) throw new InvalidInput('Informe um CPF válido.');
  person.cpf = cpf;
  const cep = person.address.postalCode.replace(/[-\s]/g, '');
  if (cep && !/^\d{8}$/.test(cep)) throw new InvalidInput('Informe um CEP válido com 8 dígitos.');
  person.address.postalCode = cep;
  if (person.birthDate) {
    const date = new Date(`${person.birthDate}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(person.birthDate) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== person.birthDate || date.getTime() > Date.now()) {
      throw new InvalidInput('Informe uma data de nascimento válida.');
    }
  }
  if (person.phone && (!/^[+\d() .-]+$/.test(person.phone) || person.phone.replace(/\D/g, '').length < 8)) {
    throw new InvalidInput('Informe um telefone válido.');
  }
  if (person.address.region && !/^[a-zA-Z]{2}$/.test(person.address.region)) throw new InvalidInput('Informe a UF com duas letras.');
  person.address.region = person.address.region.toUpperCase();
  return person;
}

function selectedInstruments(instruments, data) {
  const selected = instruments.map(value => value.trim());
  if (selected.some(value => !data.modalities.includes(value))) throw new InvalidInput('Selecione somente modalidades cadastradas.');
  return selected;
}

function lessonConflicts(lessons, input, start, excludedId) {
  const end = start + input.duration * 60000;
  return lessons.some(item => {
    if (item.id === excludedId || item.status === 'cancelled') return false;
    const existing = new Date(item.startsAt).getTime();
    const sameTeacher = item.teacherId && input.teacherId ? item.teacherId === input.teacherId :
      item.teacher.toLocaleLowerCase('pt-BR') === input.teacher.toLocaleLowerCase('pt-BR');
    return (item.studentId === input.studentId || sameTeacher) &&
      start < existing + item.duration * 60000 && end > existing;
  });
}

function overlaps(item, start, duration) {
  const existing = Date.parse(item.startsAt);
  return start < existing + item.duration * 60000 && start + duration * 60000 > existing;
}
function rehearsalConflictWarnings(data, input, excludedBookingId, includeLessons = true) {
  const start = Date.parse(input.startsAt);
  const ids = input.studentIds || [];
  let studentConflict = false;
  let teacherConflict = false;
  let unknownParticipants = !Array.isArray(input.studentIds);
  if (includeLessons) for (const lesson of data.lessons) {
    if (lesson.status === 'cancelled' || !overlaps(lesson, start, input.duration)) continue;
    if (ids.includes(lesson.studentId)) studentConflict = true;
    if (input.teacherId && lesson.teacherId === input.teacherId) teacherConflict = true;
  }
  for (const booking of data.bookings) {
    if (booking.id === excludedBookingId || booking.status === 'cancelled' || !overlaps(booking, start, input.duration)) continue;
    if (!Array.isArray(booking.studentIds)) unknownParticipants = true;
    else if (booking.studentIds.some(id => ids.includes(id))) studentConflict = true;
    if (input.teacherId && booking.teacherId === input.teacherId) teacherConflict = true;
  }
  return { studentConflict, teacherConflict, unknownParticipants };
}

function spaceConflict(data, spaceId, start, duration, excludedLessonId, excludedBookingId, scheduled = []) {
  return [...data.lessons, ...scheduled].some(item => item.id !== excludedLessonId && item.status !== 'cancelled' &&
    item.spaceId === spaceId && overlaps(item, start, duration)) ||
    data.bookings.some(item => item.id !== excludedBookingId && item.status !== 'cancelled' &&
      item.spaceId === spaceId && overlaps(item, start, duration));
}

function sendEvent(res, type, data) {
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcast(room, type, data, except) {
  for (const [id, participant] of room) {
    if (id !== except) sendEvent(participant.res, type, data);
  }
}

async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://viacep.com.br; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
  const url = new URL(req.url, 'http://localhost');
  if (basePath && url.pathname === basePath && req.method === 'GET') {
    res.writeHead(308, { Location: `${basePath}/${url.search}` });
    return res.end();
  }
  if (basePath && !url.pathname.startsWith(`${basePath}/`)) return json(res, 404, { error: 'Recurso não encontrado.' });
  const pathname = basePath ? url.pathname.slice(basePath.length) : url.pathname;
  if (req.method === 'GET' && pathname === '/health') {
    try {
      if (postgres) await postgres.checkReadiness();
      else await readData();
      return json(res, 200, { status: 'ok' });
    } catch (error) {
      console.error('Falha na verificação de disponibilidade do armazenamento:', error.code || 'sem código');
      return json(res, 503, { status: 'unavailable' });
    }
  }
  if (pathname.startsWith('/api/') && req.method === 'POST' &&
      (!allowedOrigin(req) || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))) {
    return json(res, 403, { error: 'Origem ou conteúdo da solicitação não permitido.' });
  }
  if (req.method === 'POST' && pathname === '/api/login') {
    if (!auth.allowAttempt(req.socket.remoteAddress)) return json(res, 429, { error: 'Muitas tentativas. Aguarde alguns minutos.' });
    const input = await body(req);
    const data = await readData();
    const email = typeof input.email === 'string' ? input.email.trim().toLocaleLowerCase('pt-BR') : '';
    const user = data.users.find(item => item.email.toLocaleLowerCase('pt-BR') === email);
    const placeholder = { algorithm: 'scrypt', salt: '0'.repeat(32), hash: '0'.repeat(128) };
    const matched = await auth.checkPassword(input.password, user?.credential || placeholder);
    if (!user || user.active === false || !matched) return json(res, 401, { error: 'E-mail ou senha inválidos.' });
    const { session, cookie } = auth.createSession(user, secureCookies, `${basePath}/`);
    const revoked = await updateData(current => {
      const account = current.users.find(item => item.id === user.id && item.active !== false && item.credential?.hash === user.credential.hash);
      if (!account) return null;
      const old = auth.revokeSession(req, current);
      const replaced = auth.revokeUser(user.id, current);
      current.sessions = current.sessions.filter(entry => entry.expiresAt > Date.now());
      current.sessions.push(session);
      return [...(old ? [old] : []), ...replaced];
    });
    if (!revoked) return json(res, 401, { error: 'E-mail ou senha inválidos.' });
    for (const ended of revoked) closeSessionRooms(ended);
    res.setHeader('Set-Cookie', cookie);
    return json(res, 200, { user: auth.publicUser(user), csrf: session.csrf, expiresAt: session.expiresAt });
  }
  if (req.method === 'POST' && pathname === '/api/activate') {
    if (!auth.allowAttempt(req.socket.remoteAddress)) return json(res, 429, { error: 'Muitas tentativas. Aguarde alguns minutos.' });
    const input = await body(req);
    if (typeof input.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.token) || !auth.validPassword(input.password)) {
      return json(res, 400, { error: 'Convite inválido ou senha fora dos limites permitidos (mínimo de 8 caracteres e máximo de 1024 bytes).' });
    }
    const credential = await auth.hashPassword(input.password);
    try {
      await updateData(data => {
        const invite = data.invitations.find(item => item.tokenHash === auth.digest(input.token));
        if (!invite || invite.used || invite.revoked || invite.expiresAt <= Date.now() ||
            data.users.some(item => item.email.toLocaleLowerCase('pt-BR') === invite.email.toLocaleLowerCase('pt-BR'))) throw new Error('Convite inválido ou expirado.');
        if (invite.studentIds.some(id => !data.students.some(student => student.id === id))) throw new Error('Convite inválido ou expirado.');
        const account = { id: randomUUID(), name: invite.name, email: invite.email, role: invite.role, studentIds: invite.studentIds, credential, active: true,
          ...(invite.role === 'teacher' ? { branchId: invite.branchId, modalities: [] } : {}) };
        data.users.push(account);
        invite.used = true;
        audit(data, account.id, 'account.activated', account.id);
      });
      return json(res, 200, { ok: true });
    } catch (error) {
      if (error.message === 'Convite inválido ou expirado.') return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'POST' && pathname === '/api/recover') {
    if (!auth.allowRecoveryAttempt(req.socket.remoteAddress)) return json(res, 429, { error: 'Muitas tentativas. Aguarde alguns minutos.' });
    const input = await body(req);
    if (typeof input.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.token) || !auth.validPassword(input.password)) {
      return json(res, 400, { error: 'Link inválido, expirado ou senha fora dos limites permitidos.' });
    }
    const tokenHash = auth.digest(input.token);
    const credential = await auth.hashPassword(input.password);
    try {
      const revoked = await updateData(data => {
        const recovery = data.passwordRecoveries.find(entry => entry.tokenHash === tokenHash);
        const account = recovery && data.users.find(entry => entry.id === recovery.userId && entry.active !== false);
        if (!account || recovery.expiresAt <= Date.now()) throw new InvalidInput('Link inválido ou expirado.');
        account.credential = credential;
        data.passwordRecoveries = data.passwordRecoveries.filter(entry => entry.userId !== account.id);
        audit(data, account.id, 'account.password_recovered', account.id);
        return auth.revokeUser(account.id, data);
      });
      for (const ended of revoked) closeSessionRooms(ended);
      return json(res, 200, { ok: true });
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  let user;
  let session;
  if (pathname.startsWith('/api/')) {
    const data = auth.sessionTokenHash(req) ? await readData() : null;
    session = data ? auth.sessionFromRequest(req, data) : null;
    user = session && data.users.find(item => item.id === session.userId && item.active !== false && item.credential?.hash === session.credentialHash);
    if (!user) {
      const ended = session ? await updateData(current => auth.revokeSession(req, current)) : null;
      if (ended) closeSessionRooms(ended);
      return json(res, 401, { error: 'Entre na sua conta para continuar.' });
    }
    if (req.method === 'POST' && req.headers['x-csrf-token'] !== session.csrf) return json(res, 403, { error: 'Sessão inválida. Atualize a página e tente novamente.' });
  }
  if (req.method === 'GET' && pathname === '/api/session') return json(res, 200, { user: auth.publicUser(user), csrf: session.csrf, expiresAt: session.expiresAt });
  if (req.method === 'POST' && pathname === '/api/logout') {
    const ended = await updateData(data => auth.revokeSession(req, data));
    if (ended) closeSessionRooms(ended);
    res.setHeader('Set-Cookie', auth.clearCookie(secureCookies, `${basePath}/`));
    return json(res, 200, { ok: true });
  }
  if (req.method === 'GET' && pathname === '/api/users') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const data = await readData();
    return json(res, 200, data.users.map(item => ({ ...auth.publicUser(item), active: item.active !== false })));
  }
  const recoveryRequest = pathname.match(/^\/api\/users\/([a-zA-Z0-9-]+)\/recovery$/);
  if (req.method === 'POST' && recoveryRequest) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    await body(req);
    const token = auth.randomToken();
    const expiresAt = Date.now() + 30 * 60 * 1000;
    try {
      await updateData(data => {
        const administrator = data.users.find(item => item.id === user.id && item.role === 'admin' &&
          item.active !== false && item.credential?.hash === session.credentialHash);
        if (!administrator || auth.sessionFromRequest(req, data)?.id !== session.id) throw new AccessDenied();
        const account = data.users.find(item => item.id === recoveryRequest[1] && item.active !== false);
        if (!account) throw new InvalidInput('Conta ativa não encontrada.');
        data.passwordRecoveries = data.passwordRecoveries.filter(entry => entry.userId !== account.id && entry.expiresAt > Date.now());
        data.passwordRecoveries.push({ userId: account.id, tokenHash: auth.digest(token), expiresAt });
        audit(data, user.id, 'account.recovery_issued', account.id);
      });
      return json(res, 201, { token, expiresAt });
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'GET' && pathname === '/api/audit') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const data = await readData();
    pruneAudit(data);
    return json(res, 200, { events: data.auditLog.slice(-100).reverse().map(entry => ({
      ...entry, actorName: data.users.find(account => account.id === entry.actorId)?.name || 'Conta não encontrada'
    })) });
  }
  if (req.method === 'POST' && pathname === '/api/invitations') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    const ids = input.studentIds;
    if (!validText(input.name, 100) || !validEmail(input.email) || !['admin', 'teacher', 'student', 'guardian'].includes(input.role) ||
        !Array.isArray(ids) || ids.length > 20 || ids.some(id => !validText(id, 80)) || new Set(ids).size !== ids.length ||
        (input.role === 'student' && ids.length !== 1) || (input.role === 'guardian' && ids.length < 1) ||
        (['admin', 'teacher'].includes(input.role) && ids.length !== 0)) {
      return json(res, 400, { error: 'Informe nome, e-mail, perfil e vínculos válidos.' });
    }
    const token = auth.randomToken();
    const expiresAt = Date.now() + 48 * 60 * 60 * 1000;
    try {
      await updateData(data => {
        const email = input.email.trim().toLocaleLowerCase('pt-BR');
        if (data.users.some(item => item.email.toLocaleLowerCase('pt-BR') === email)) throw new Error('Já existe uma conta com este e-mail.');
        if (ids.some(id => !data.students.some(student => student.id === id))) throw new Error('Aluno não encontrado.');
        for (const invite of data.invitations) if (invite.email.toLocaleLowerCase('pt-BR') === email && !invite.used) invite.revoked = true;
        const branchId = input.role === 'teacher' ? branchIdFor(input.branchId, data) : undefined;
        data.invitations.push({ id: randomUUID(), tokenHash: auth.digest(token), name: input.name.trim(), email, role: input.role, studentIds: ids, expiresAt, used: false,
          ...(branchId ? { branchId } : {}) });
        audit(data, user.id, 'account.invitation_created', null);
      });
      return json(res, 201, { token, expiresAt });
    } catch (error) {
      if (error instanceof InvalidInput || ['Já existe uma conta com este e-mail.', 'Aluno não encontrado.'].includes(error.message)) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const userStatus = pathname.match(/^\/api\/users\/([a-zA-Z0-9-]+)\/status$/);
  if (req.method === 'POST' && userStatus) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (typeof input.active !== 'boolean') return json(res, 400, { error: 'Estado inválido.' });
    if (userStatus[1] === user.id && !input.active) return json(res, 400, { error: 'Você não pode desativar sua própria conta.' });
    const result = await updateData(data => {
      const item = data.users.find(entry => entry.id === userStatus[1]);
      if (item && item.active !== input.active) {
        item.active = input.active;
        if (!input.active) data.passwordRecoveries = data.passwordRecoveries.filter(entry => entry.userId !== item.id);
        audit(data, user.id, input.active ? 'account.enabled' : 'account.disabled', item.id);
      }
      return { item, revoked: item && !input.active ? auth.revokeUser(item.id, data) : [] };
    });
    const { item: updated, revoked } = result;
    if (!updated) return json(res, 404, { error: 'Conta não encontrada.' });
    for (const ended of revoked) closeSessionRooms(ended);
    return json(res, 200, { ...auth.publicUser(updated), active: updated.active });
  }
  if (req.method === 'GET' && pathname === '/api/config') {
    return json(res, 200, { iceServers });
  }
  if (req.method === 'GET' && pathname === '/api/data') {
    const data = await readData();
    return json(res, 200, visibleData(user, data));
  }
  if (req.method === 'GET' && pathname === '/api/privacy-requests') {
    const data = await readData();
    const entries = data.privacyRequests.filter(item => user.role === 'admin' || item.requesterId === user.id);
    return json(res, 200, entries.map(({ responses, ...item }) => ({
      ...item,
      responses: (responses || []).map(({ message, createdAt }) => ({ message, createdAt })),
      subjectName: item.studentId ? data.students.find(student => student.id === item.studentId)?.name || 'Aluno não encontrado' :
        user.role === 'admin' && item.requesterId !== user.id ? 'Conta do solicitante' : 'Minha conta',
      ...(user.role === 'admin' ? {
        requesterName: data.users.find(account => account.id === item.requesterId)?.name || 'Conta não encontrada',
        requesterEmail: data.users.find(account => account.id === item.requesterId)?.email || ''
      } : {})
    })));
  }
  if (req.method === 'POST' && pathname === '/api/privacy-requests') {
    const input = await body(req);
    if (!['access', 'correction', 'deletion', 'other'].includes(input.type) ||
        typeof input.details !== 'string' || input.details.length > 500 ||
        !(input.studentId === '' || validText(input.studentId, 80))) {
      return json(res, 400, { error: 'Informe um tipo de solicitação e dados válidos.' });
    }
    try {
      const entry = await updateData(data => {
        const account = data.users.find(item => item.id === user.id && item.active !== false);
        if (!account || auth.sessionFromRequest(req, data)?.id !== session.id) throw new AccessDenied();
        if (input.studentId && (!['student', 'guardian'].includes(account.role) ||
            !(account.studentIds || []).includes(input.studentId) ||
            !data.students.some(student => student.id === input.studentId))) {
          throw new InvalidInput('Selecione somente seus dados ou um aluno vinculado à sua conta.');
        }
        const now = new Date().toISOString();
        const request = { id: randomUUID(), requesterId: account.id, type: input.type, details: input.details.trim(),
          ...(input.studentId ? { studentId: input.studentId } : {}), status: 'pending', createdAt: now, updatedAt: now };
        data.privacyRequests.push(request);
        audit(data, account.id, 'privacy.created', request.id);
        return { id: request.id };
      });
      return json(res, 201, entry);
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const privacyResponse = pathname.match(/^\/api\/privacy-requests\/([a-zA-Z0-9-]+)\/responses$/);
  if (req.method === 'POST' && privacyResponse) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.message, 1000)) return json(res, 400, { error: 'Informe uma resposta de até 1000 caracteres.' });
    try {
      await updateData(data => {
        const account = data.users.find(item => item.id === user.id && item.role === 'admin' && item.active !== false);
        if (!account || auth.sessionFromRequest(req, data)?.id !== session.id) throw new AccessDenied();
        const entry = data.privacyRequests.find(item => item.id === privacyResponse[1]);
        if (!entry) throw new InvalidInput('Solicitação não encontrada.');
        entry.responses ??= [];
        entry.responses.push({ message: input.message.trim(), createdAt: new Date().toISOString(), createdBy: account.id });
        audit(data, account.id, 'privacy.response_sent', entry.id);
      });
      return json(res, 201, { ok: true });
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 404, { error: error.message });
      throw error;
    }
  }
  const privacyStatus = pathname.match(/^\/api\/privacy-requests\/([a-zA-Z0-9-]+)\/status$/);
  if (req.method === 'POST' && privacyStatus) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!['pending', 'completed'].includes(input.status)) return json(res, 400, { error: 'Situação inválida.' });
    try {
      await updateData(data => {
        const account = data.users.find(item => item.id === user.id && item.role === 'admin' && item.active !== false);
        if (!account || auth.sessionFromRequest(req, data)?.id !== session.id) throw new AccessDenied();
        const entry = data.privacyRequests.find(item => item.id === privacyStatus[1]);
        if (!entry) throw new InvalidInput('Solicitação não encontrada.');
        if (entry.status !== input.status) {
          entry.status = input.status;
          entry.updatedAt = new Date().toISOString();
          audit(data, account.id, 'privacy.status_updated', entry.id);
        }
      });
      return json(res, 200, { ok: true });
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 404, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'POST' && pathname === '/api/notices') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.title, 100) || !validText(input.message, 2000) || !['student', 'all'].includes(input.audience)) {
      return json(res, 400, { error: 'Informe título, mensagem e destinatários válidos.' });
    }
    try {
      const notice = await updateData(data => {
        const studentIds = input.audience === 'all' ? data.students.map(student => student.id) :
          data.students.filter(student => student.id === input.studentId).map(student => student.id);
        if (!studentIds.length) throw new InvalidInput('Selecione pelo menos um aluno cadastrado.');
        const entry = { id: randomUUID(), title: input.title.trim(), message: input.message.trim(), audience: input.audience,
          studentIds, createdAt: new Date().toISOString(), createdBy: user.id, status: 'published', readBy: [] };
        data.notices.push(entry);
        audit(data, user.id, 'notice.published', entry.id);
        const { readBy, ...visible } = entry;
        return visible;
      });
      return json(res, 201, notice);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const noticeAction = pathname.match(/^\/api\/notices\/([a-zA-Z0-9-]+)\/(read|revoke)$/);
  if (req.method === 'POST' && noticeAction) {
    const action = noticeAction[2];
    if ((action === 'revoke' && user.role !== 'admin') || (action === 'read' && !['student', 'guardian'].includes(user.role))) {
      return json(res, 403, { error: 'Acesso não permitido.' });
    }
    await body(req);
    try {
      await updateData(data => {
        const notice = data.notices.find(item => item.id === noticeAction[1] && item.status === 'published');
        if (!notice || (action === 'read' && !notice.studentIds.some(id => (user.studentIds || []).includes(id)))) {
          throw new InvalidInput('Aviso não encontrado.');
        }
        if (action === 'revoke') {
          notice.status = 'revoked';
          audit(data, user.id, 'notice.revoked', notice.id);
        } else if (!notice.readBy.includes(user.id)) notice.readBy.push(user.id);
      });
      return json(res, 200, { ok: true });
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 404, { error: error.message });
      throw error;
    }
  }
  const branchUpdate = pathname.match(/^\/api\/branches\/([a-zA-Z0-9-]+)$/);
  if (req.method === 'POST' && (pathname === '/api/branches' || branchUpdate)) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.name, 100)) return json(res, 400, { error: 'Informe o nome da filial.' });
    try {
      const branch = await updateData(data => {
        const item = branchUpdate ? data.branches.find(entry => entry.id === branchUpdate[1]) : null;
        if (branchUpdate && !item) throw new InvalidInput('Filial não encontrada.');
        if (data.branches.some(entry => entry.id !== item?.id && modalityKey(entry.name) === modalityKey(input.name))) {
          throw new InvalidInput('Já existe uma filial com esse nome.');
        }
        if (item) { item.name = input.name.trim(); audit(data, user.id, 'branch.updated', item.id); return item; }
        const entry = { id: randomUUID(), name: input.name.trim() };
        data.branches.push(entry);
        audit(data, user.id, 'branch.created', entry.id);
        return entry;
      });
      return json(res, branchUpdate ? 200 : 201, branch);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'GET' && pathname === '/api/teachers') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const data = await readData();
    return json(res, 200, data.users.filter(item => item.role === 'teacher').map(item => ({
      ...auth.publicUser(item), active: item.active !== false, modalities: item.modalities, ...(item.personal ? { personal: item.personal } : {})
    })));
  }
  if (req.method === 'GET' && pathname === '/api/financial/status') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const data = await readData();
    return json(res, 200, { configured: Boolean(data.financialCredential) });
  }
  const financialOperations = ['/api/financial/ledger', '/api/financial/tuition/create', '/api/financial/tuition/settle',
    '/api/financial/tuition/undo', '/api/financial/tuition/cancel', '/api/financial/earnings/save'];
  if (req.method === 'POST' && ['/api/financial/password', '/api/financial/fees', '/api/financial/fees/save', ...financialOperations].includes(pathname)) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    if (!auth.allowFinancialAttempt(user.id)) return json(res, 429, { error: 'Muitas tentativas. Aguarde alguns minutos.' });
    const input = await body(req);
    const data = await readData();
    const credential = data.financialCredential;
    if (pathname === '/api/financial/password' && !auth.validPassword(input.newPassword)) {
      return json(res, 400, { error: 'A nova senha deve ter pelo menos 8 caracteres e no máximo 1024 bytes.' });
    }
    if (!credential && pathname !== '/api/financial/password') return json(res, 400, { error: 'Configure primeiro a senha financeira.' });
    if (credential && !await auth.checkPassword(input.password, credential)) return json(res, 403, { error: 'Senha financeira incorreta.' });
    if (financialOperations.includes(pathname)) {
      if (!validFinanceMonth(input.month)) return json(res, 400, { error: 'Informe uma competência válida.' });
      if (pathname === '/api/financial/tuition/create' &&
          (!validText(input.studentId, 80) || !validFinanceDate(input.dueDate) ||
           !Number.isSafeInteger(input.amountCents) || input.amountCents < 1 || input.amountCents > 100000000)) {
        return json(res, 400, { error: 'Informe aluno, vencimento e valor positivo válidos.' });
      }
      if (['/api/financial/tuition/settle', '/api/financial/tuition/undo', '/api/financial/tuition/cancel'].includes(pathname) &&
          (!validText(input.chargeId, 80) || (pathname.endsWith('/settle') &&
            (!validFinanceDate(input.paidOn) || input.paidOn > financeDate(Date.now()))))) {
        return json(res, 400, { error: 'Informe a mensalidade e uma data de pagamento válida.' });
      }
      if (pathname === '/api/financial/earnings/save' &&
          (!validText(input.lessonId, 80) || !Number.isSafeInteger(input.amountCents) || input.amountCents < 0 ||
           input.amountCents > 100000000 || !validText(input.reason, 200))) {
        return json(res, 400, { error: 'Informe aula, valor e motivo válidos.' });
      }
      try {
        const period = await updateData(current => {
          if (current.financialCredential?.hash !== credential.hash) throw new InvalidInput('A senha financeira foi alterada. Tente novamente.');
          if (pathname === '/api/financial/tuition/create') {
            if (!current.students.some(item => item.id === input.studentId)) throw new InvalidInput('Aluno não encontrado.');
            if (current.tuitionCharges.some(item => item.studentId === input.studentId && item.month === input.month && item.status !== 'cancelled')) {
              throw new InvalidInput('Já existe uma mensalidade ativa para este aluno e competência.');
            }
            const charge = { id: randomUUID(), studentId: input.studentId, month: input.month, dueDate: input.dueDate,
              amountCents: input.amountCents, status: 'pending', paymentHistory: [], createdAt: new Date().toISOString(), createdBy: user.id };
            current.tuitionCharges.push(charge);
            audit(current, user.id, 'financial.tuition_created', charge.id);
          } else if (pathname.startsWith('/api/financial/tuition/')) {
            const charge = current.tuitionCharges.find(item => item.id === input.chargeId && item.month === input.month);
            if (!charge) throw new InvalidInput('Mensalidade não encontrada nesta competência.');
            if (pathname.endsWith('/settle')) {
              if (charge.status !== 'pending') throw new InvalidInput('Somente mensalidades pendentes podem receber baixa.');
              charge.status = 'paid';
              charge.paidOn = input.paidOn;
              charge.paymentHistory.push({ paidOn: input.paidOn, recordedAt: new Date().toISOString(), recordedBy: user.id });
              audit(current, user.id, 'financial.tuition_settled', charge.id);
            } else if (pathname.endsWith('/undo')) {
              if (charge.status !== 'paid') throw new InvalidInput('Somente uma baixa registrada pode ser desfeita.');
              const payment = charge.paymentHistory?.at(-1);
              if (!payment || payment.undoneAt) throw new InvalidInput('Histórico de baixa inconsistente; revise o lançamento.');
              payment.undoneAt = new Date().toISOString();
              payment.undoneBy = user.id;
              charge.status = 'pending';
              delete charge.paidOn;
              audit(current, user.id, 'financial.tuition_undone', charge.id);
            } else {
              if (charge.status !== 'pending') throw new InvalidInput('Somente mensalidades pendentes podem ser canceladas.');
              charge.status = 'cancelled';
              audit(current, user.id, 'financial.tuition_cancelled', charge.id);
            }
          } else if (pathname === '/api/financial/earnings/save') {
            const lesson = current.lessons.find(item => item.id === input.lessonId);
            if (!lesson || !eligibleEarning(lesson) || !Number.isFinite(Date.parse(lesson.startsAt)) ||
                financeDate(lesson.startsAt).slice(0, 7) !== input.month || !lesson.teacherId || !lesson.course) {
              throw new InvalidInput('A aula deve estar elegível e ter professor e modalidade identificados.');
            }
            const index = current.teacherEarnings.findIndex(item => item.lessonId === lesson.id);
            const snapshot = { lessonId: lesson.id, teacherId: lesson.teacherId, course: lesson.course, amountCents: input.amountCents,
              fixedAt: new Date().toISOString(), source: 'manual', reason: input.reason.trim(), updatedBy: user.id };
            if (index < 0) current.teacherEarnings.push(snapshot);
            else {
              const existing = current.teacherEarnings[index];
              snapshot.history = [...(existing.history || []), earlierEarning(existing)];
              current.teacherEarnings[index] = snapshot;
            }
            audit(current, user.id, 'financial.earning_adjusted', lesson.id);
          } else audit(current, user.id, 'financial.ledger_viewed', null);
          return financialPeriod(current, input.month);
        });
        return json(res, 200, period);
      } catch (error) {
        if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
        throw error;
      }
    }
    if (pathname === '/api/financial/fees') {
      try {
        const fees = await updateData(current => {
          if (current.financialCredential?.hash !== credential.hash) throw new InvalidInput('A senha financeira foi alterada. Tente novamente.');
          audit(current, user.id, 'financial.viewed', null);
          return current.teacherFees;
        });
        return json(res, 200, { fees });
      } catch (error) {
        if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
        throw error;
      }
    }
    const replacement = pathname === '/api/financial/password' ? await auth.hashPassword(input.newPassword) : null;
    if (pathname === '/api/financial/fees/save' && (!validText(input.teacherId, 80) || !validText(input.course, 60) ||
        !(input.amountCents === null || (Number.isSafeInteger(input.amountCents) && input.amountCents >= 0 && input.amountCents <= 100000000)))) {
      return json(res, 400, { error: 'Informe professor, modalidade e valor válido.' });
    }
    try {
      await updateData(current => {
        if ((current.financialCredential?.hash || null) !== (credential?.hash || null)) throw new InvalidInput('A senha financeira foi alterada. Tente novamente.');
        if (replacement) {
          current.financialCredential = replacement;
          audit(current, user.id, 'financial.password_changed', null);
        }
        else {
          const teacher = current.users.find(item => item.id === input.teacherId && item.role === 'teacher');
          if (!teacher || !teacher.modalities.includes(input.course)) throw new InvalidInput('Selecione uma modalidade cadastrada para o professor.');
          const index = current.teacherFees.findIndex(fee => fee.teacherId === teacher.id && fee.course === input.course);
          if (input.amountCents === null) {
            if (index >= 0) current.teacherFees.splice(index, 1);
          } else if (index >= 0) current.teacherFees[index].amountCents = input.amountCents;
          else current.teacherFees.push({ teacherId: teacher.id, course: input.course, amountCents: input.amountCents });
          audit(current, user.id, input.amountCents === null ? 'financial.fee_removed' : 'financial.fee_saved', teacher.id);
        }
      });
      return json(res, 200, { ok: true });
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const teacherProfile = pathname.match(/^\/api\/teachers\/([a-zA-Z0-9-]+)\/profile$/);
  if (req.method === 'POST' && teacherProfile) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.name) || !validEmail(input.email) || !Array.isArray(input.modalities) ||
        (input.modalities.length && !validInstruments(input.modalities))) {
      return json(res, 400, { error: 'Informe nome, e-mail e modalidades válidas.' });
    }
    try {
      const personal = personalData(input.personal);
      const teacher = await updateData(data => {
        const item = data.users.find(entry => entry.id === teacherProfile[1] && entry.role === 'teacher');
        if (!item) throw new InvalidInput('Professor não encontrado.');
        const email = input.email.trim().toLocaleLowerCase('pt-BR');
        if (data.users.some(entry => entry.id !== item.id && entry.email.toLocaleLowerCase('pt-BR') === email)) throw new InvalidInput('Já existe uma conta com este e-mail.');
        const modalities = input.modalities.length ? selectedInstruments(input.modalities, data) : [];
        if (data.teacherFees.some(fee => fee.teacherId === item.id && !modalities.includes(fee.course))) {
          throw new InvalidInput('Remova primeiro os valores das modalidades que serão retiradas.');
        }
        if (item.email.toLocaleLowerCase('pt-BR') !== email) data.passwordRecoveries = data.passwordRecoveries.filter(entry => entry.userId !== item.id);
        Object.assign(item, { name: input.name.trim(), email, branchId: branchIdFor(input.branchId, data), modalities });
        if (personal !== undefined) item.personal = personal;
        audit(data, user.id, 'teacher.profile_updated', item.id);
        return { ...auth.publicUser(item), active: item.active !== false, modalities: item.modalities, ...(item.personal ? { personal: item.personal } : {}) };
      });
      return json(res, 200, teacher);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'POST' && ['/api/modalities', '/api/modalities/rename'].includes(pathname)) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.name, 60) || (pathname.endsWith('/rename') && !validText(input.oldName, 60))) {
      return json(res, 400, { error: 'Informe um nome de modalidade válido.' });
    }
    try {
      const name = input.name.trim();
      await updateData(data => {
        const index = pathname.endsWith('/rename') ? data.modalities.indexOf(input.oldName) : -1;
        if (pathname.endsWith('/rename') && index === -1) throw new InvalidInput('Modalidade não encontrada.');
        if (data.modalities.some((item, position) => position !== index && modalityKey(item) === modalityKey(name))) {
          throw new InvalidInput('Já existe uma modalidade com esse nome.');
        }
        if (index === -1) data.modalities.push(name);
        else {
          const oldName = data.modalities[index];
          data.modalities[index] = name;
          for (const student of data.students) {
            student.instruments = student.instruments.map(item => item === oldName ? name : item);
            if (student.instrument === oldName) student.instrument = name;
          }
          for (const lesson of data.lessons) if (lesson.course === oldName) lesson.course = name;
          for (const study of data.studies) if (study.course === oldName) study.course = name;
          for (const evaluation of data.evaluations) if (evaluation.course === oldName) evaluation.course = name;
          for (const request of data.waitlist) if (request.course === oldName) request.course = name;
          for (const space of data.spaces) space.modalities = space.modalities.map(item => item === oldName ? name : item);
          for (const teacher of data.users) if (teacher.role === 'teacher') teacher.modalities = teacher.modalities.map(item => item === oldName ? name : item);
          for (const fee of data.teacherFees) if (fee.course === oldName) fee.course = name;
          for (const earning of data.teacherEarnings) if (earning.course === oldName) earning.course = name;
        }
        audit(data, user.id, index === -1 ? 'modality.created' : 'modality.renamed', null);
      });
      return json(res, pathname.endsWith('/rename') ? 200 : 201, { name });
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const spaceUpdate = pathname.match(/^\/api\/spaces\/([a-zA-Z0-9-]+)$/);
  if (req.method === 'POST' && (pathname === '/api/spaces' || spaceUpdate)) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.name, 100) || !['room', 'studio'].includes(input.type) ||
        typeof input.equipment !== 'string' || input.equipment.trim().length > 500 ||
        !validInstruments(input.modalities) || typeof input.active !== 'boolean') {
      return json(res, 400, { error: 'Informe nome, tipo, situação e modalidades válidas para o espaço.' });
    }
    try {
      const space = await updateData(data => {
        const modalities = selectedInstruments(input.modalities, data);
        const item = spaceUpdate ? data.spaces.find(entry => entry.id === spaceUpdate[1]) : null;
        if (spaceUpdate && !item) throw new InvalidInput('Espaço não encontrado.');
        const branchId = branchIdFor(input.branchId === undefined ? item?.branchId : input.branchId, data);
        if (data.spaces.some(entry => entry.id !== item?.id && entry.branchId === branchId && modalityKey(entry.name) === modalityKey(input.name))) {
          throw new InvalidInput('Já existe um espaço com esse nome nesta filial.');
        }
        if (item) {
          const upcoming = entry => entry.status !== 'cancelled' && Date.parse(entry.startsAt) + entry.duration * 60000 > Date.now();
          const lessons = data.lessons.filter(entry => entry.spaceId === item.id && upcoming(entry));
          const bookings = data.bookings.filter(entry => entry.spaceId === item.id && upcoming(entry));
          if ((!input.active && (lessons.length || bookings.length)) ||
              lessons.some(entry => !modalities.includes(entry.course)) ||
              (input.type !== 'studio' && bookings.length) ||
              (branchId !== item.branchId && (lessons.length || bookings.length))) {
            throw new InvalidInput('A alteração entraria em conflito com aulas ou ensaios agendados neste espaço.');
          }
          Object.assign(item, { name: input.name.trim(), type: input.type, equipment: input.equipment.trim(), modalities, active: input.active, branchId });
          audit(data, user.id, 'space.updated', item.id);
          return item;
        }
        const entry = { id: randomUUID(), name: input.name.trim(), type: input.type, equipment: input.equipment.trim(), modalities, active: input.active, branchId };
        data.spaces.push(entry);
        audit(data, user.id, 'space.created', entry.id);
        return entry;
      });
      return json(res, spaceUpdate ? 200 : 201, space);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'POST' && pathname === '/api/bookings') {
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    const start = typeof input.startsAt === 'string' ? Date.parse(input.startsAt) : NaN;
    if (!validText(input.bandId) || !validText(input.spaceId) ||
        !(input.teacherId === undefined || input.teacherId === '' || validText(input.teacherId, 80)) ||
        !Number.isFinite(start) || start <= Date.now() ||
        !Number.isInteger(input.duration) || input.duration < 15 || input.duration > 360) {
      return json(res, 400, { error: 'Selecione banda, estúdio, data futura e duração entre 15 e 360 minutos.' });
    }
    try {
      const booking = await updateData(data => {
        const band = data.bands.find(item => item.id === input.bandId);
        if (!band) throw new InvalidInput('Banda não encontrada.');
        if (!Array.isArray(band.studentIds) || !band.studentIds.length) throw new InvalidInput('Vincule os alunos à banda antes de reservar o ensaio.');
        if (input.teacherId && (!data.users.some(item => item.id === input.teacherId && item.role === 'teacher' && item.active !== false) ||
            (user.role === 'teacher' && input.teacherId !== user.id))) throw new InvalidInput('Selecione um professor responsável disponível.');
        const space = data.spaces.find(space => space.id === input.spaceId && space.type === 'studio' && space.active);
        if (!space || (input.branchId !== undefined && branchIdFor(input.branchId, data) !== space.branchId)) {
          throw new InvalidInput('Selecione um estúdio ativo.');
        }
        if (spaceConflict(data, input.spaceId, start, input.duration)) throw new InvalidInput('O espaço já está ocupado nesse horário.');
        if (data.bookings.some(item => item.bandId === input.bandId && item.status !== 'cancelled' && overlaps(item, start, input.duration))) {
          throw new InvalidInput('A banda já possui um ensaio nesse horário.');
        }
        const entry = { id: randomUUID(), bandId: input.bandId, studentIds: [...band.studentIds], spaceId: input.spaceId, branchId: space.branchId, startsAt: new Date(start).toISOString(), duration: input.duration, createdBy: user.id, ...(input.teacherId ? { teacherId: input.teacherId } : {}) };
        data.bookings.push(entry);
        audit(data, user.id, 'booking.created', entry.id);
        return { ...entry, conflictWarnings: rehearsalConflictWarnings(data, entry, entry.id) };
      });
      return json(res, 201, booking);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const bookingParticipants = pathname.match(/^\/api\/bookings\/([a-zA-Z0-9-]+)\/participants$/);
  if (req.method === 'POST' && bookingParticipants) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!Array.isArray(input.studentIds) || !input.studentIds.length || input.studentIds.length > 50 ||
        input.studentIds.some(id => !validText(id, 80)) || new Set(input.studentIds).size !== input.studentIds.length) {
      return json(res, 400, { error: 'Selecione de 1 a 50 alunos distintos.' });
    }
    try {
      const booking = await updateData(data => {
        const item = data.bookings.find(entry => entry.id === bookingParticipants[1]);
        if (!item) throw new InvalidInput('Ensaio não encontrado.');
        if (item.studentIds || item.rehearsalReport) throw new InvalidInput('A lista deste ensaio já está fixada.');
        const band = data.bands.find(entry => entry.id === item.bandId);
        if (input.studentIds.some(id => !band?.studentIds?.includes(id) || !data.students.some(student => student.id === id))) {
          throw new InvalidInput('Selecione somente alunos vinculados à banda.');
        }
        item.studentIds = [...input.studentIds];
        audit(data, user.id, 'booking.participants_set', item.id);
        return { ...item, conflictWarnings: rehearsalConflictWarnings(data, item, item.id) };
      });
      return json(res, 200, booking);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const removeRehearsalReport = pathname.match(/^\/api\/bookings\/([a-zA-Z0-9-]+)\/report\/remove$/);
  if (req.method === 'POST' && removeRehearsalReport) {
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    try {
      await updateData(data => {
        const item = data.bookings.find(entry => entry.id === removeRehearsalReport[1]);
        if (!item) throw new InvalidInput('Ensaio não encontrado.');
        if (user.role === 'teacher' && item.teacherId !== user.id) throw new AccessDenied();
        if (!item.rehearsalReport) throw new InvalidInput('Registro não encontrado.');
        delete item.rehearsalReport;
        audit(data, user.id, 'booking.report_removed', item.id);
      });
      return json(res, 200, { ok: true });
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const rehearsalReport = pathname.match(/^\/api\/bookings\/([a-zA-Z0-9-]+)\/report$/);
  if (req.method === 'POST' && rehearsalReport) {
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.repertoire, 1000) || !Array.isArray(input.attendance) || input.attendance.length < 1 ||
        input.attendance.length > 50 || input.attendance.some(entry => !entry || !validText(entry.studentId, 80) ||
          !['present', 'absent'].includes(entry.status)) ||
        new Set(input.attendance.map(entry => entry.studentId)).size !== input.attendance.length) {
      return json(res, 400, { error: 'Informe o repertório e a presença de cada integrante.' });
    }
    try {
      const report = await updateData(data => {
        const item = data.bookings.find(entry => entry.id === rehearsalReport[1]);
        if (!item) throw new InvalidInput('Ensaio não encontrado.');
        if (user.role === 'teacher' && item.teacherId !== user.id) throw new AccessDenied();
        if (item.status === 'cancelled' || !Number.isFinite(Date.parse(item.startsAt)) || Date.parse(item.startsAt) > Date.now()) {
          throw new InvalidInput('O registro exige um ensaio não cancelado no horário previsto ou depois.');
        }
        if (!Array.isArray(item.studentIds) || item.studentIds.length !== input.attendance.length ||
            input.attendance.some(entry => !item.studentIds.includes(entry.studentId))) {
          throw new InvalidInput('A presença deve corresponder à lista fixada do ensaio.');
        }
        const now = new Date().toISOString();
        item.rehearsalReport = { repertoire: input.repertoire.trim(), attendance: input.attendance.map(({ studentId, status }) => ({ studentId, status })),
          createdAt: item.rehearsalReport?.createdAt || now, createdBy: item.rehearsalReport?.createdBy || user.id, updatedAt: now, updatedBy: user.id };
        audit(data, user.id, 'booking.report_saved', item.id);
        return item.rehearsalReport;
      });
      return json(res, 200, report);
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const bookingAction = pathname.match(/^\/api\/bookings\/([a-zA-Z0-9-]+)\/(cancel|reschedule|teacher)$/);
  if (req.method === 'POST' && bookingAction) {
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    try {
      const booking = await updateData(data => {
        const item = data.bookings.find(entry => entry.id === bookingAction[1]);
        if (!item) throw new InvalidInput('Reserva não encontrada.');
        if (user.role !== 'admin' && item.createdBy !== user.id) throw new AccessDenied();
        if (item.status === 'cancelled') throw new InvalidInput('Esta reserva já foi cancelada.');
        if (item.rehearsalReport) throw new InvalidInput('Exclua o registro do ensaio antes de alterar a reserva.');
        if (bookingAction[2] === 'cancel') item.status = 'cancelled';
        else if (bookingAction[2] === 'teacher') {
          if (input.teacherId !== '' && (!validText(input.teacherId, 80) ||
              !data.users.some(account => account.id === input.teacherId && account.role === 'teacher' && account.active !== false) ||
              (user.role === 'teacher' && input.teacherId !== user.id))) throw new InvalidInput('Selecione um professor responsável disponível.');
          if (input.teacherId) item.teacherId = input.teacherId;
          else delete item.teacherId;
        } else {
          const start = typeof input.startsAt === 'string' ? Date.parse(input.startsAt) : NaN;
          if (!Number.isFinite(start) || start <= Date.now()) throw new InvalidInput('Informe uma data futura válida.');
          if (!data.spaces.some(space => space.id === item.spaceId && space.type === 'studio' && space.active)) {
            throw new InvalidInput('O estúdio não está disponível.');
          }
          if (spaceConflict(data, item.spaceId, start, item.duration, undefined, item.id)) throw new InvalidInput('O espaço já está ocupado nesse horário.');
          if (data.bookings.some(entry => entry.id !== item.id && entry.bandId === item.bandId && entry.status !== 'cancelled' && overlaps(entry, start, item.duration))) {
            throw new InvalidInput('A banda já possui um ensaio nesse horário.');
          }
          item.startsAt = new Date(start).toISOString();
        }
        audit(data, user.id, { cancel: 'booking.cancelled', reschedule: 'booking.rescheduled', teacher: 'booking.teacher_updated' }[bookingAction[2]], item.id);
        return { ...item, ...(bookingAction[2] !== 'cancel' ? { conflictWarnings: rehearsalConflictWarnings(data, item, item.id) } : {}) };
      });
      return json(res, 200, booking);
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'POST' && pathname === '/api/students') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    const instruments = input.instruments ?? (input.instrument ? [input.instrument] : []);
    if (!validText(input.name) || !validInstruments(instruments) || !validText(input.email, 254) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      return json(res, 400, { error: 'Preencha nome, modalidades distintas e e-mail válido.' });
    }
    try {
      const student = await updateData(data => {
        const personal = personalData(input.personal);
        const entry = { id: randomUUID(), name: input.name.trim(), instruments: selectedInstruments(instruments, data), email: input.email.trim(), branchId: branchIdFor(input.branchId, data), ...(personal ? { personal } : {}) };
        data.students.push(entry);
        audit(data, user.id, 'student.created', entry.id);
        return entry;
      });
      return json(res, 201, student);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const studentProfile = pathname.match(/^\/api\/students\/([a-zA-Z0-9-]+)\/profile$/);
  if (req.method === 'POST' && studentProfile) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.name) || !validEmail(input.email) || !validInstruments(input.instruments)) {
      return json(res, 400, { error: 'Informe nome, e-mail e modalidades válidas.' });
    }
    try {
      const personal = personalData(input.personal);
      const student = await updateData(data => {
        const item = data.students.find(entry => entry.id === studentProfile[1]);
        if (!item) throw new InvalidInput('Aluno não encontrado.');
        Object.assign(item, { name: input.name.trim(), email: input.email.trim(), instruments: selectedInstruments(input.instruments, data), branchId: branchIdFor(input.branchId, data) });
        if (personal !== undefined) item.personal = personal;
        audit(data, user.id, 'student.profile_updated', item.id);
        return item;
      });
      return json(res, 200, student);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const studentUpdate = pathname.match(/^\/api\/students\/([a-zA-Z0-9-]+)\/instruments$/);
  if (req.method === 'POST' && studentUpdate) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validInstruments(input.instruments)) return json(res, 400, { error: 'Informe de 1 a 20 modalidades distintas.' });
    try {
      const student = await updateData(data => {
        const item = data.students.find(entry => entry.id === studentUpdate[1]);
        if (item) {
          item.instruments = selectedInstruments(input.instruments, data);
          audit(data, user.id, 'student.modalities_updated', item.id);
        }
        return item;
      });
      if (!student) return json(res, 404, { error: 'Aluno não encontrado.' });
      return json(res, 200, student);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'POST' && pathname === '/api/waitlist') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.studentId, 80) || !validText(input.course, 60) ||
        typeof input.notes !== 'string' || input.notes.trim().length > 500 ||
        !(input.teacherId === undefined || input.teacherId === '' || validText(input.teacherId, 80))) {
      return json(res, 400, { error: 'Informe aluno, modalidade e preferências válidas.' });
    }
    try {
      const request = await updateData(data => {
        const student = data.students.find(item => item.id === input.studentId);
        if (!student || !student.instruments.includes(input.course)) throw new InvalidInput('Selecione uma modalidade cadastrada para o aluno.');
        const branchId = branchIdFor(input.branchId === undefined ? null : input.branchId, data, true);
        if (input.teacherId && !data.users.some(item => item.id === input.teacherId && item.role === 'teacher' && item.active !== false)) {
          throw new InvalidInput('Selecione um professor ativo.');
        }
        const entry = { id: randomUUID(), studentId: student.id, course: input.course, branchId, teacherId: input.teacherId || null,
          notes: input.notes.trim(), status: 'waiting', createdAt: new Date().toISOString(), createdBy: user.id };
        data.waitlist.push(entry);
        audit(data, user.id, 'waitlist.created', entry.id);
        return entry;
      });
      return json(res, 201, request);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const waitlistCancel = pathname.match(/^\/api\/waitlist\/([a-zA-Z0-9-]+)\/cancel$/);
  if (req.method === 'POST' && waitlistCancel) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    await body(req);
    try {
      const request = await updateData(data => {
        const item = data.waitlist.find(entry => entry.id === waitlistCancel[1]);
        if (!item || item.status !== 'waiting') throw new InvalidInput('Solicitação pendente não encontrada.');
        item.status = 'cancelled';
        audit(data, user.id, 'waitlist.cancelled', item.id);
        return item;
      });
      return json(res, 200, request);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'POST' && pathname === '/api/lessons') {
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    const date = new Date(input.startsAt);
    const dates = input.occurrences === undefined ? [input.startsAt] : input.occurrences;
    const mode = input.mode === undefined ? 'virtual' : input.mode;
    if ((input.replacementForId !== undefined || input.waitlistId !== undefined) && user.role !== 'admin') {
      return json(res, 403, { error: 'Acesso não permitido.' });
    }
    if (!validText(input.studentId) || !validText(input.teacherId) || !validText(input.title) ||
        !['virtual', 'in_person'].includes(mode) ||
        (mode === 'in_person' && (!validText(input.spaceId) || !validText(input.course, 60))) ||
        (mode === 'virtual' && input.spaceId !== undefined && input.spaceId !== '') ||
        typeof input.startsAt !== 'string' || Number.isNaN(date.getTime()) || date.getTime() <= Date.now() ||
        !Number.isInteger(input.duration) || input.duration < 15 || input.duration > 180 ||
        !Array.isArray(dates) || dates.length < 1 || dates.length > 12 || dates[0] !== input.startsAt ||
        dates.some(value => typeof value !== 'string' || Number.isNaN(Date.parse(value)) || Date.parse(value) <= Date.now()) ||
        (input.replacementForId !== undefined && !validText(input.replacementForId, 80)) ||
        (input.waitlistId !== undefined && !validText(input.waitlistId, 80)) ||
        ((input.replacementForId || input.waitlistId) && dates.length !== 1) ||
        (input.replacementForId && input.waitlistId)) {
      return json(res, 400, { error: 'Preencha os dados da aula com uma data futura e duração entre 15 e 180 minutos.' });
    }
    let lesson;
    try {
      lesson = await updateData(data => {
        const student = data.students.find(item => item.id === input.studentId);
        if (!student) throw new Error('Aluno não encontrado.');
        if (!canTeachStudent(user, student.id, data) || (user.role === 'teacher' && input.teacherId !== user.id)) throw new AccessDenied();
        const teacher = data.users.find(item => item.id === input.teacherId && item.role === 'teacher' && item.active !== false);
        if (!teacher) throw new Error('Professor não encontrado ou inativo.');
        if (input.course !== undefined && (!validText(input.course, 60) || !student.instruments.includes(input.course))) throw new Error('Selecione uma modalidade cadastrada para o aluno.');
        const branchId = branchIdFor(input.branchId, data, mode === 'virtual');
        const original = input.replacementForId && data.lessons.find(item => item.id === input.replacementForId);
        if (input.replacementForId && (!original || original.studentId !== student.id || (original.course && original.course !== input.course))) {
          throw new InvalidInput('A reposição deve corresponder ao aluno e à modalidade da aula original.');
        }
        const waiting = input.waitlistId && data.waitlist.find(item => item.id === input.waitlistId);
        if (input.waitlistId && (!waiting || waiting.status !== 'waiting' || waiting.studentId !== student.id ||
            waiting.course !== input.course || (waiting.branchId && waiting.branchId !== branchId))) {
          throw new InvalidInput('A solicitação não está pendente ou não corresponde ao aluno, modalidade e filial da aula.');
        }
        if (mode === 'in_person' && !data.spaces.some(space => space.id === input.spaceId && space.branchId === branchId && space.active && space.modalities.includes(input.course))) {
          throw new InvalidInput('Selecione um espaço ativo que aceite a modalidade da aula.');
        }
        const scheduled = [];
        const conflicts = [];
        for (const value of dates) {
          const item = { id: randomUUID(), studentId: student.id, teacherId: teacher.id, teacher: teacher.name, title: input.title.trim(), startsAt: new Date(value).toISOString(), duration: input.duration, branchId, ...(input.course ? { course: input.course } : {}), ...(mode === 'in_person' ? { mode, spaceId: input.spaceId } : {}), ...(original ? { replacementForId: original.id } : {}) };
          const reasons = [];
          if (lessonConflicts([...data.lessons, ...scheduled], item, Date.parse(value))) reasons.push('aluno ou professor já possui aula');
          if (item.spaceId && spaceConflict(data, item.spaceId, Date.parse(value), item.duration, undefined, undefined, scheduled)) {
            reasons.push('espaço ocupado');
          }
          const rehearsal = rehearsalConflictWarnings(data, { ...item, studentIds: [item.studentId] }, undefined, false);
          if (dates.length > 1 && (rehearsal.studentConflict || rehearsal.teacherConflict)) reasons.push('aluno ou professor possui ensaio');
          if (reasons.length) conflicts.push({ value, reasons });
          scheduled.push(item);
        }
        if (conflicts.length) {
          if (dates.length === 1 && conflicts[0].reasons.includes('aluno ou professor já possui aula')) throw new Error('O aluno ou professor já possui uma aula nesse horário.');
          if (dates.length === 1) throw new InvalidInput('O espaço já está ocupado nesse horário.');
          const details = conflicts.map(({ value, reasons }) =>
            `${new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}: ${reasons.join(', ')}`).join('; ');
          throw new InvalidInput(`Nenhuma aula foi agendada. Conflitos (horário de São Paulo): ${details}.`);
        }
        data.lessons.push(...scheduled);
        if (waiting) {
          waiting.status = 'scheduled';
          waiting.lessonId = scheduled[0].id;
          audit(data, user.id, 'waitlist.scheduled', waiting.id);
        }
        for (const item of scheduled) audit(data, user.id, 'lesson.created', item.id);
        const conflictWarnings = { studentConflict: false, teacherConflict: false, unknownParticipants: false };
        for (const item of scheduled) {
          const warnings = rehearsalConflictWarnings(data, { ...item, studentIds: [item.studentId] }, undefined, false);
          for (const key of Object.keys(conflictWarnings)) conflictWarnings[key] ||= warnings[key];
        }
        return { ...scheduled[0], conflictWarnings };
      });
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      if (['Aluno não encontrado.', 'Professor não encontrado ou inativo.', 'Selecione uma modalidade cadastrada para o aluno.', 'O aluno ou professor já possui uma aula nesse horário.'].includes(error.message)) return json(res, 400, { error: error.message });
      throw error;
    }
    return json(res, 201, lesson);
  }
  const removeLessonReport = pathname.match(/^\/api\/lessons\/([a-zA-Z0-9-]+)\/report\/remove$/);
  if (req.method === 'POST' && removeLessonReport) {
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    try {
      await updateData(data => {
        const lesson = data.lessons.find(item => item.id === removeLessonReport[1]);
        if (!lesson) throw new InvalidInput('Aula não encontrada.');
        if (!canManageLesson(user, lesson)) throw new AccessDenied();
        if (!lesson.report) throw new InvalidInput('Relatório não encontrado.');
        delete lesson.report;
        audit(data, user.id, 'lesson.report_removed', lesson.id);
      });
      return json(res, 200, { ok: true });
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const lessonReport = pathname.match(/^\/api\/lessons\/([a-zA-Z0-9-]+)\/report$/);
  if (req.method === 'POST' && lessonReport) {
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    const fields = ['content', 'progress', 'difficulties', 'recommendations', 'goals', 'materials'];
    if (!['held', 'not_held'].includes(input.outcome) || !['present', 'absent'].includes(input.attendance) ||
        fields.some(field => typeof input[field] !== 'string' || input[field].trim().length > 1000)) {
      return json(res, 400, { error: 'Informe o resultado da aula, a frequência e textos de até 1000 caracteres.' });
    }
    try {
      const report = await updateData(data => {
        const lesson = data.lessons.find(item => item.id === lessonReport[1]);
        if (!lesson) throw new InvalidInput('Aula não encontrada.');
        if (!canManageLesson(user, lesson)) throw new AccessDenied();
        if (lesson.status === 'cancelled') throw new InvalidInput('Uma aula cancelada não pode receber relatório.');
        if (!Number.isFinite(Date.parse(lesson.startsAt)) || Date.parse(lesson.startsAt) > Date.now()) {
          throw new InvalidInput('O relatório pode ser registrado a partir do horário da aula.');
        }
        const now = new Date().toISOString();
        lesson.report = {
          outcome: input.outcome, attendance: input.attendance,
          ...Object.fromEntries(fields.map(field => [field, input[field].trim()])),
          createdAt: lesson.report?.createdAt || now, createdBy: lesson.report?.createdBy || user.id,
          updatedAt: now, updatedBy: user.id
        };
        captureEarning(data, lesson);
        audit(data, user.id, 'lesson.report_saved', lesson.id);
        return lesson.report;
      });
      return json(res, 200, report);
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const lessonUpdate = pathname.match(/^\/api\/lessons\/([a-zA-Z0-9-]+)\/(cancel|reschedule|teacher)$/);
  if (req.method === 'POST' && lessonUpdate) {
    const [, id, action] = lessonUpdate;
    const input = await body(req);
    try {
      const lesson = await updateData(data => {
        const item = data.lessons.find(entry => entry.id === id);
        if (!item) throw new Error('Aula não encontrada.');
        if (!canManageLesson(user, item) || (action === 'teacher' && user.role !== 'admin')) throw new AccessDenied();
        if (item.report) throw new InvalidInput('Uma aula com relatório não pode ser cancelada, remarcada ou atribuída a outro professor.');
        if (action === 'cancel') item.status = 'cancelled';
        else if (action === 'teacher') {
          const teacher = data.users.find(entry => entry.id === input.teacherId && entry.role === 'teacher' && entry.active !== false);
          if (!teacher) throw new Error('Professor não encontrado ou inativo.');
          const updated = { ...item, teacherId: teacher.id, teacher: teacher.name };
          if (item.status !== 'cancelled' && lessonConflicts(data.lessons, updated, Date.parse(item.startsAt), item.id)) throw new Error('O aluno ou professor já possui uma aula nesse horário.');
          item.teacherId = teacher.id;
          item.teacher = teacher.name;
        }
        else {
          if (item.status === 'cancelled') throw new Error('Uma aula cancelada não pode ser remarcada.');
          const start = typeof input.startsAt === 'string' ? Date.parse(input.startsAt) : NaN;
          if (!Number.isFinite(start) || start <= Date.now()) throw new Error('Informe uma data futura válida.');
          if (lessonConflicts(data.lessons, item, start, item.id)) throw new Error('O aluno ou professor já possui uma aula nesse horário.');
          if (item.spaceId && !data.spaces.some(space => space.id === item.spaceId && space.active && space.modalities.includes(item.course))) {
            throw new InvalidInput('O espaço não está disponível para a modalidade da aula.');
          }
          if (item.spaceId && spaceConflict(data, item.spaceId, start, item.duration, item.id)) throw new InvalidInput('O espaço já está ocupado nesse horário.');
          item.startsAt = new Date(start).toISOString();
        }
        audit(data, user.id, `lesson.${action}`, item.id);
        return { ...item, ...(action !== 'cancel' && item.status !== 'cancelled' ? {
          conflictWarnings: rehearsalConflictWarnings(data, { ...item, studentIds: [item.studentId] }, undefined, false)
        } : {}) };
      });
      if (action === 'cancel' || action === 'teacher') {
        const room = rooms.get(id);
        if (room) {
          for (const participant of room.values()) {
            sendEvent(participant.res, action === 'cancel' ? 'cancelled' : 'room-updated', {});
            participant.res.end();
          }
          rooms.delete(id);
        }
      }
      return json(res, 200, lesson);
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      if (['Aula não encontrada.', 'Professor não encontrado ou inativo.', 'Uma aula cancelada não pode ser remarcada.', 'Informe uma data futura válida.', 'O aluno ou professor já possui uma aula nesse horário.'].includes(error.message)) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const evaluationUpdate = pathname.match(/^\/api\/evaluations\/([a-zA-Z0-9-]+)$/);
  if (req.method === 'POST' && (pathname === '/api/evaluations' || evaluationUpdate)) {
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    const fields = ['strengths', 'difficulties', 'recommendations', 'goals'];
    if (!validText(input.studentId, 80) || !validText(input.teacherId, 80) || !validText(input.course, 60) ||
        !validFinanceDate(input.date) || input.date > financeDate(Date.now()) || !validText(input.summary, 1000) ||
        fields.some(field => typeof input[field] !== 'string' || input[field].trim().length > 1000)) {
      return json(res, 400, { error: 'Informe aluno, professor, modalidade, data não futura e avaliação descritiva válidos.' });
    }
    try {
      const evaluation = await updateData(data => {
        const entry = evaluationUpdate ? data.evaluations.find(item => item.id === evaluationUpdate[1]) :
          { id: randomUUID(), studentId: input.studentId, teacherId: input.teacherId, createdAt: new Date().toISOString(), createdBy: user.id };
        if (!entry) throw new InvalidInput('Avaliação não encontrada.');
        if (user.role === 'teacher' && entry.teacherId !== user.id) throw new AccessDenied();
        if (entry.studentId !== input.studentId || entry.teacherId !== input.teacherId) throw new InvalidInput('Aluno e professor não podem ser alterados nesta avaliação.');
        const student = data.students.find(item => item.id === input.studentId);
        if (!student || (!student.instruments.includes(input.course) && !(evaluationUpdate && entry.course === input.course))) throw new InvalidInput('Selecione aluno e modalidade cadastrados.');
        if (!evaluationUpdate && (!data.users.some(item => item.id === input.teacherId && item.role === 'teacher' && item.active !== false) ||
            !data.lessons.some(lesson => lesson.studentId === input.studentId && lesson.teacherId === input.teacherId))) {
          throw new InvalidInput('Selecione um professor ativo que tenha aula vinculada ao aluno.');
        }
        if (user.role === 'teacher' && input.teacherId !== user.id) throw new AccessDenied();
        Object.assign(entry, { course: input.course, date: input.date, summary: input.summary.trim(),
          ...Object.fromEntries(fields.map(field => [field, input[field].trim()])), updatedAt: new Date().toISOString(), updatedBy: user.id });
        if (!evaluationUpdate) data.evaluations.push(entry);
        audit(data, user.id, evaluationUpdate ? 'evaluation.updated' : 'evaluation.created', entry.id);
        return entry;
      });
      return json(res, evaluationUpdate ? 200 : 201, evaluation);
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const bandUpdate = pathname.match(/^\/api\/bands\/([a-zA-Z0-9-]+)$/);
  if (req.method === 'POST' && (pathname === '/api/bands' || bandUpdate)) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (!validText(input.title) || !validText(input.repertoire, 500) || !Array.isArray(input.studentIds) ||
        input.studentIds.length < 1 || input.studentIds.length > 50 ||
        input.studentIds.some(id => !validText(id, 80)) || new Set(input.studentIds).size !== input.studentIds.length ||
        input.rehearsalAt || input.members !== undefined) {
      return json(res, 400, { error: 'Informe nome, repertório e de 1 a 50 alunos distintos cadastrados.' });
    }
    try {
      const band = await updateData(data => {
        if (input.studentIds.some(id => !data.students.some(student => student.id === id))) throw new InvalidInput('Aluno não encontrado.');
        const entry = bandUpdate ? data.bands.find(item => item.id === bandUpdate[1]) : { id: randomUUID(), createdAt: new Date().toISOString() };
        if (!entry) throw new InvalidInput('Banda não encontrada.');
        Object.assign(entry, { title: input.title.trim(), repertoire: input.repertoire.trim(), studentIds: input.studentIds });
        if (!bandUpdate) data.bands.push(entry);
        audit(data, user.id, bandUpdate ? 'bands.updated' : 'bands.created', entry.id);
        return entry;
      });
      return json(res, bandUpdate ? 200 : 201, band);
    } catch (error) {
      if (error instanceof InvalidInput) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  if (req.method === 'POST' && ['/api/materials', '/api/studies'].includes(pathname)) {
    const input = await body(req);
    const type = pathname.slice(5);
    if (!['admin', 'teacher'].includes(user.role)) return json(res, 403, { error: 'Acesso não permitido.' });
    if (!validText(input.title) || !validText(input.studentId)) {
      return json(res, 400, { error: 'Informe o título e selecione o aluno.' });
    }
    if (type === 'materials') {
      try {
        const link = new URL(input.url);
        if (!['http:', 'https:'].includes(link.protocol)) throw new Error('Protocolo inválido');
      } catch { return json(res, 400, { error: 'Informe um endereço HTTP ou HTTPS válido.' }); }
    }
    if (type === 'studies' && !validText(input.details, 1000)) return json(res, 400, { error: 'Descreva a atividade ou o feedback.' });
    if (type === 'studies' && input.kind !== undefined && !['atividade', 'meta', 'feedback', 'desafio', 'pratica'].includes(input.kind)) return json(res, 400, { error: 'Tipo de estudo inválido.' });
    if (type === 'studies' && input.course !== undefined && input.course !== '' && !validText(input.course, 60)) return json(res, 400, { error: 'Informe uma modalidade válida.' });
    try {
      const item = await updateData(data => {
        if (type !== 'bands' && !data.students.some(student => student.id === input.studentId)) throw new Error('Aluno não encontrado.');
        if (type !== 'bands' && !canTeachStudent(user, input.studentId, data)) throw new AccessDenied();
        if (type === 'studies' && input.course && !data.students.find(student => student.id === input.studentId).instruments.includes(input.course)) throw new Error('Selecione uma modalidade cadastrada para o aluno.');
        if (type === 'materials' && input.lessonId && !data.lessons.some(lesson => lesson.id === input.lessonId && lesson.studentId === input.studentId && canSeeLesson(user, lesson))) throw new Error('A aula deve pertencer ao aluno selecionado e estar acessível.');
        const entry = { id: randomUUID(), title: input.title.trim(), createdAt: new Date().toISOString() };
        if (type === 'materials') Object.assign(entry, { studentId: input.studentId, url: input.url.trim(), ...(input.lessonId ? { lessonId: input.lessonId } : {}) });
        if (type === 'studies') Object.assign(entry, { studentId: input.studentId, details: input.details.trim(), kind: input.kind || 'atividade', completed: false, createdBy: user.id, ...(input.course ? { course: input.course } : {}) });
        data[type].push(entry);
        audit(data, user.id, `${type}.created`, entry.id);
        return entry;
      });
      return json(res, 201, item);
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      if (['Aluno não encontrado.', 'Selecione uma modalidade cadastrada para o aluno.', 'A aula deve pertencer ao aluno selecionado e estar acessível.'].includes(error.message)) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const studyUpdate = pathname.match(/^\/api\/studies\/([a-zA-Z0-9-]+)\/completion$/);
  if (req.method === 'POST' && studyUpdate) {
    const input = await body(req);
    if (typeof input.completed !== 'boolean') return json(res, 400, { error: 'Informe o estado da atividade.' });
    let item;
    try {
      item = await updateData(data => {
        const entry = data.studies.find(study => study.id === studyUpdate[1]);
        if (entry) {
          const allowed = canTeachStudent(user, entry.studentId, data) || (user.role === 'student' && (user.studentIds || []).includes(entry.studentId));
          if (!allowed) throw new AccessDenied();
          entry.completed = input.completed;
          audit(data, user.id, 'studies.completion_updated', entry.id);
        }
        return entry;
      });
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
      throw error;
    }
    if (!item) return json(res, 404, { error: 'Atividade não encontrada.' });
    return json(res, 200, item);
  }

  const roomMatch = pathname.match(/^\/api\/rooms\/([a-zA-Z0-9-]+)\/(events|signal)$/);
  if (roomMatch) {
    const [, roomId, action] = roomMatch;
    const data = await readData();
    const lesson = data.lessons.find(item => item.id === roomId && item.status !== 'cancelled' && item.mode !== 'in_person');
    if (!lesson || !canSeeLesson(user, lesson)) return json(res, 404, { error: 'Sala não encontrada ou acesso não permitido.' });
    if (action === 'events' && req.method === 'GET') {
      const id = url.searchParams.get('client');
      if (!validText(id, 80) || !/^[a-zA-Z0-9-]+$/.test(id)) return json(res, 400, { error: 'Participante inválido.' });
      let room = rooms.get(roomId);
      if (!room) { room = new Map(); rooms.set(roomId, room); }
      if (room.has(id)) return json(res, 409, { error: 'Participante já conectado.' });
      if (room.size >= maxParticipants) return json(res, 409, { error: 'A sala está cheia.' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.flushHeaders();
      const peers = [...room].map(([peerId, peer]) => ({ id: peerId, name: peer.name }));
      room.set(id, { res, name: user.name, sessionId: session.id });
      sendEvent(res, 'peers', peers);
      broadcast(room, 'joined', { id, name: user.name }, id);
      const heartbeat = setInterval(() => {
        if (session.expiresAt <= Date.now()) {
          sendEvent(res, 'session-ended', {});
          res.end();
        } else res.write(': heartbeat\n\n');
      }, 15000);
      req.on('close', () => {
        clearInterval(heartbeat);
        room.delete(id);
        broadcast(room, 'left', { id });
        if (!room.size) rooms.delete(roomId);
      });
      return;
    }
    if (action === 'signal' && req.method === 'POST') {
      const input = await body(req);
      const room = rooms.get(roomId);
      if (!room || !room.has(input.from) || room.get(input.from).sessionId !== session.id || !room.has(input.to) ||
          !['offer', 'answer', 'candidate', 'screen'].includes(input.type) || !input.data || typeof input.data !== 'object' ||
          (input.type === 'screen' && typeof input.data.active !== 'boolean')) {
        return json(res, 400, { error: 'Sinalização inválida ou participante desconectado.' });
      }
      sendEvent(room.get(input.to).res, 'signal', { from: input.from, type: input.type, data: input.data });
      return json(res, 200, { ok: true });
    }
  }
  if (req.method !== 'GET') return json(res, 404, { error: 'Recurso não encontrado.' });
  const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/academy.css': ['academy.css', 'text/css'], '/logo-music-beat.png': ['logo-music-beat.png', 'image/png'] };
  const file = files[pathname];
  if (!file) return json(res, 404, { error: 'Recurso não encontrado.' });
  const contents = await fs.readFile(path.join(root, file[0]));
  res.writeHead(200, { 'Content-Type': file[1] === 'image/png' ? file[1] : `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.end(contents);
}

const server = http.createServer((req, res) => {
  handler(req, res).catch(error => {
    if (!(error instanceof SyntaxError) && !(error instanceof BodyTooLarge)) console.error(error);
    if (!res.headersSent) json(res, error instanceof SyntaxError ? 400 : error instanceof BodyTooLarge ? 413 : 500, { error: error instanceof SyntaxError || error instanceof BodyTooLarge ? error.message : 'Não foi possível concluir a operação.' });
    else res.end();
  });
});

let auditCleanupTimer;
async function cleanupExpiredAudits() {
  const data = await readData();
  const now = Date.now();
  if (data.auditLog.some(entry => Date.parse(entry.at) <= now - auditRetentionMs) ||
      data.passwordRecoveries.some(entry => entry.expiresAt <= now) ||
      data.sessions.some(entry => entry.expiresAt <= now)) {
    await updateData(current => {
      pruneAudit(current);
      current.passwordRecoveries = current.passwordRecoveries.filter(entry => entry.expiresAt > Date.now());
      current.sessions = current.sessions.filter(entry => entry.expiresAt > Date.now());
    });
  }
}
server.on('listening', () => {
  const cleanup = () => cleanupExpiredAudits().catch(error => console.error('Falha ao remover registros de auditoria expirados:', error.message));
  cleanup();
  auditCleanupTimer = setInterval(cleanup, 24 * 60 * 60 * 1000);
  auditCleanupTimer.unref();
});
server.on('close', () => clearInterval(auditCleanupTimer));

server.createInitialAdmin = async (name, email, password) => {
  if (!validText(name) || !validEmail(email)) throw new Error('Informe nome e e-mail válidos.');
  const credential = await auth.hashPassword(password);
  return updateData(data => {
    if (data.users.some(user => user.role === 'admin')) throw new Error('Já existe uma conta administradora.');
    const normalizedEmail = email.trim().toLocaleLowerCase('pt-BR');
    if (data.users.some(user => user.email.toLocaleLowerCase('pt-BR') === normalizedEmail)) throw new Error('Já existe uma conta com este e-mail.');
    const user = { id: randomUUID(), name: name.trim(), email: normalizedEmail, role: 'admin', studentIds: [], credential, active: true };
    data.users.push(user);
    return auth.publicUser(user);
  });
};

server.closeStorage = () => postgres ? postgres.close() : Promise.resolve();
if (require.main === module) {
  readData().then(() => server.listen(port, host, () => console.log(`Music Beat disponível na porta ${port}${basePath}/`)))
    .catch(async error => {
      console.error('Não foi possível iniciar o armazenamento:', error.message);
      await server.closeStorage();
      process.exitCode = 1;
    });
}
module.exports = server;
