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
  data.bands ??= [];
  data.users ??= [];
  data.invitations ??= [];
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
function visibleData(user, data) {
  const ids = studentIdsFor(user, data);
  return {
    modalities: data.modalities,
    students: data.students.filter(student => ids.has(student.id)),
    lessons: data.lessons.filter(lesson => canSeeLesson(user, lesson)).map(lesson => {
      if (['admin', 'teacher'].includes(user.role)) return lesson;
      const { report, ...visibleLesson } = lesson;
      return visibleLesson;
    }),
    materials: data.materials.filter(item => ids.has(item.studentId) &&
      (!item.lessonId || data.lessons.some(lesson => lesson.id === item.lessonId && canSeeLesson(user, lesson)))),
    studies: data.studies.filter(item => ids.has(item.studentId)),
    bands: user.role === 'admin' ? data.bands : [],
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
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
  const url = new URL(req.url, 'http://localhost');
  if (basePath && url.pathname === basePath && req.method === 'GET') {
    res.writeHead(308, { Location: `${basePath}/${url.search}` });
    return res.end();
  }
  if (basePath && !url.pathname.startsWith(`${basePath}/`)) return json(res, 404, { error: 'Recurso não encontrado.' });
  const pathname = basePath ? url.pathname.slice(basePath.length) : url.pathname;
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
    const old = auth.revokeSession(req);
    if (old) closeSessionRooms(old);
    const { session, cookie } = auth.createSession(user, secureCookies, `${basePath}/`);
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
        data.users.push({ id: randomUUID(), name: invite.name, email: invite.email, role: invite.role, studentIds: invite.studentIds, credential, active: true });
        invite.used = true;
      });
      return json(res, 200, { ok: true });
    } catch (error) {
      if (error.message === 'Convite inválido ou expirado.') return json(res, 400, { error: error.message });
      throw error;
    }
  }
  let user;
  let session;
  if (pathname.startsWith('/api/')) {
    session = auth.sessionFromRequest(req);
    const data = session ? await readData() : null;
    user = data?.users.find(item => item.id === session.userId && item.active !== false);
    if (!user) return json(res, 401, { error: 'Entre na sua conta para continuar.' });
    if (req.method === 'POST' && req.headers['x-csrf-token'] !== session.csrf) return json(res, 403, { error: 'Sessão inválida. Atualize a página e tente novamente.' });
  }
  if (req.method === 'GET' && pathname === '/api/session') return json(res, 200, { user: auth.publicUser(user), csrf: session.csrf, expiresAt: session.expiresAt });
  if (req.method === 'POST' && pathname === '/api/logout') {
    const ended = auth.revokeSession(req);
    if (ended) closeSessionRooms(ended);
    res.setHeader('Set-Cookie', auth.clearCookie(secureCookies, `${basePath}/`));
    return json(res, 200, { ok: true });
  }
  if (req.method === 'GET' && pathname === '/api/users') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const data = await readData();
    return json(res, 200, data.users.map(item => ({ ...auth.publicUser(item), active: item.active !== false })));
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
        data.invitations.push({ id: randomUUID(), tokenHash: auth.digest(token), name: input.name.trim(), email, role: input.role, studentIds: ids, expiresAt, used: false });
      });
      return json(res, 201, { token, expiresAt });
    } catch (error) {
      if (['Já existe uma conta com este e-mail.', 'Aluno não encontrado.'].includes(error.message)) return json(res, 400, { error: error.message });
      throw error;
    }
  }
  const userStatus = pathname.match(/^\/api\/users\/([a-zA-Z0-9-]+)\/status$/);
  if (req.method === 'POST' && userStatus) {
    if (user.role !== 'admin') return json(res, 403, { error: 'Acesso não permitido.' });
    const input = await body(req);
    if (typeof input.active !== 'boolean') return json(res, 400, { error: 'Estado inválido.' });
    if (userStatus[1] === user.id && !input.active) return json(res, 400, { error: 'Você não pode desativar sua própria conta.' });
    const updated = await updateData(data => {
      const item = data.users.find(entry => entry.id === userStatus[1]);
      if (item) item.active = input.active;
      return item;
    });
    if (!updated) return json(res, 404, { error: 'Conta não encontrada.' });
    if (!input.active) for (const ended of auth.revokeUser(updated.id)) closeSessionRooms(ended);
    return json(res, 200, { ...auth.publicUser(updated), active: updated.active });
  }
  if (req.method === 'GET' && pathname === '/api/config') {
    return json(res, 200, { iceServers });
  }
  if (req.method === 'GET' && pathname === '/api/data') {
    const data = await readData();
    return json(res, 200, visibleData(user, data));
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
        }
      });
      return json(res, pathname.endsWith('/rename') ? 200 : 201, { name });
    } catch (error) {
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
        const entry = { id: randomUUID(), name: input.name.trim(), instruments: selectedInstruments(instruments, data), email: input.email.trim() };
        data.students.push(entry);
        return entry;
      });
      return json(res, 201, student);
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
        if (item) item.instruments = selectedInstruments(input.instruments, data);
        return item;
      });
      if (!student) return json(res, 404, { error: 'Aluno não encontrado.' });
      return json(res, 200, student);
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
    if (!validText(input.studentId) || !validText(input.teacherId) || !validText(input.title) ||
        typeof input.startsAt !== 'string' || Number.isNaN(date.getTime()) || date.getTime() <= Date.now() ||
        !Number.isInteger(input.duration) || input.duration < 15 || input.duration > 180 ||
        !Array.isArray(dates) || dates.length < 1 || dates.length > 12 || dates[0] !== input.startsAt ||
        dates.some(value => typeof value !== 'string' || Number.isNaN(Date.parse(value)) || Date.parse(value) <= Date.now())) {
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
        const scheduled = [];
        for (const value of dates) {
          const item = { id: randomUUID(), studentId: student.id, teacherId: teacher.id, teacher: teacher.name, title: input.title.trim(), startsAt: new Date(value).toISOString(), duration: input.duration, ...(input.course ? { course: input.course } : {}) };
          if (lessonConflicts([...data.lessons, ...scheduled], item, Date.parse(value))) throw new Error('O aluno ou professor já possui uma aula nesse horário.');
          scheduled.push(item);
        }
        data.lessons.push(...scheduled);
        return scheduled[0];
      });
    } catch (error) {
      if (error instanceof AccessDenied) return json(res, 403, { error: error.message });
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
          item.startsAt = new Date(start).toISOString();
        }
        return item;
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
  if (req.method === 'POST' && ['/api/materials', '/api/studies', '/api/bands'].includes(pathname)) {
    const input = await body(req);
    const type = pathname.slice(5);
    if ((type === 'bands' && user.role !== 'admin') || (type !== 'bands' && !['admin', 'teacher'].includes(user.role))) return json(res, 403, { error: 'Acesso não permitido.' });
    if (!validText(input.title) || (type !== 'bands' && !validText(input.studentId))) {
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
    if (type === 'bands' && (!validText(input.members, 500) || !validText(input.repertoire, 500))) return json(res, 400, { error: 'Informe integrantes e repertório.' });
    if (type === 'bands' && input.rehearsalAt && (typeof input.rehearsalAt !== 'string' || !Number.isFinite(Date.parse(input.rehearsalAt)) || Date.parse(input.rehearsalAt) <= Date.now())) return json(res, 400, { error: 'Informe uma data futura para o ensaio.' });
    try {
      const item = await updateData(data => {
        if (type !== 'bands' && !data.students.some(student => student.id === input.studentId)) throw new Error('Aluno não encontrado.');
        if (type !== 'bands' && !canTeachStudent(user, input.studentId, data)) throw new AccessDenied();
        if (type === 'studies' && input.course && !data.students.find(student => student.id === input.studentId).instruments.includes(input.course)) throw new Error('Selecione uma modalidade cadastrada para o aluno.');
        if (type === 'materials' && input.lessonId && !data.lessons.some(lesson => lesson.id === input.lessonId && lesson.studentId === input.studentId && canSeeLesson(user, lesson))) throw new Error('A aula deve pertencer ao aluno selecionado e estar acessível.');
        const entry = { id: randomUUID(), title: input.title.trim(), createdAt: new Date().toISOString() };
        if (type === 'materials') Object.assign(entry, { studentId: input.studentId, url: input.url.trim(), ...(input.lessonId ? { lessonId: input.lessonId } : {}) });
        if (type === 'studies') Object.assign(entry, { studentId: input.studentId, details: input.details.trim(), kind: input.kind || 'atividade', completed: false, createdBy: user.id, ...(input.course ? { course: input.course } : {}) });
        if (type === 'bands') Object.assign(entry, { members: input.members.trim(), repertoire: input.repertoire.trim(), ...(input.rehearsalAt ? { rehearsalAt: new Date(input.rehearsalAt).toISOString() } : {}) });
        data[type].push(entry);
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
    const lesson = data.lessons.find(item => item.id === roomId && item.status !== 'cancelled');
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
