const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

let server;
let base;
let directory;
let admin;
let teacher;
let teacherId;

async function postPublic(url, data) {
  const response = await fetch(`${base}${url}`, {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  return { status: response.status, data: await response.json() };
}
async function login(email, password) {
  const response = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password })
  });
  const result = await response.json();
  return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0], csrf: result.csrf };
}
async function request(account, url, data) {
  const response = await fetch(`${base}${url}`, {
    ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
    headers: { Cookie: account.cookie, ...(data ? { Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': account.csrf } : {}) }
  });
  return { status: response.status, data: await response.json() };
}
async function issue(userId = teacherId) {
  return request(admin, `/api/users/${userId}/recovery`, {});
}

before(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'music-beat-security-'));
  process.env.DATA_FILE = path.join(directory, 'data.json');
  server = require('../server');
  await server.createInitialAdmin('Admin teste', 'admin@example.com', 'senha-admin');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await login('admin@example.com', 'senha-admin');
  const invite = await request(admin, '/api/invitations', { name: 'Professor teste', email: 'professor@example.com', role: 'teacher', studentIds: [] });
  assert.equal((await postPublic('/api/activate', { token: invite.data.token, password: 'senha-antiga' })).status, 200);
  teacher = await login('professor@example.com', 'senha-antiga');
  teacherId = (await request(admin, '/api/users')).data.find(item => item.role === 'teacher').id;
});

after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await fs.rm(path.join(directory, 'data.json'), { force: true });
  await fs.rmdir(directory);
});

test('aviso de menores é restrito à administração e considera responsável ativo', async () => {
  const today = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).filter(part => ['year', 'month', 'day'].includes(part.type)).map(part => [part.type, part.value]));
  const birth = years => `${Number(today.year) - years}-${today.month}-${today.day}`;
  const personal = birthDate => ({ phone: '', birthDate, cpf: '', address: {
    postalCode: '', street: '', number: '', complement: '', district: '', city: '', region: '', country: ''
  } });
  const create = (name, birthDate) => request(admin, '/api/students', { name, email: `${name}@example.com`, instruments: ['Piano'], personal: personal(birthDate) });
  const minor = await create('menor', birth(17));
  const adult = await create('adulto', birth(18));
  const unknown = await create('sem-data', '');
  const initial = (await request(admin, '/api/data')).data.minorsWithoutGuardians;
  assert.ok(initial.includes(minor.data.id));
  assert.ok(!initial.includes(adult.data.id));
  assert.ok(!initial.includes(unknown.data.id));
  assert.equal((await request(teacher, '/api/data')).data.minorsWithoutGuardians, undefined);
  const invite = await request(admin, '/api/invitations', { name: 'Responsável teste', email: 'responsavel@example.com', role: 'guardian', studentIds: [minor.data.id] });
  assert.ok((await request(admin, '/api/data')).data.minorsWithoutGuardians.includes(minor.data.id));
  assert.equal((await postPublic('/api/activate', { token: invite.data.token, password: 'senha-teste' })).status, 200);
  assert.ok(!(await request(admin, '/api/data')).data.minorsWithoutGuardians.includes(minor.data.id));
  const guardianId = (await request(admin, '/api/users')).data.find(item => item.role === 'guardian').id;
  assert.equal((await request(admin, `/api/users/${guardianId}/status`, { active: false })).status, 200);
  assert.ok((await request(admin, '/api/data')).data.minorsWithoutGuardians.includes(minor.data.id));
});

test('recuperação é restrita, expira, invalida links anteriores e revoga sessões', async () => {
  assert.equal((await request(teacher, `/api/users/${teacherId}/recovery`, {})).status, 403);
  const old = await issue();
  const expired = await issue();
  assert.equal(old.status, 201);
  assert.equal((await postPublic('/api/recover', { token: old.data.token, password: 'senha-nova' })).status, 400);
  const fixture = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  fixture.passwordRecoveries[0].expiresAt = Date.now() - 1;
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(fixture));
  assert.equal((await postPublic('/api/recover', { token: expired.data.token, password: 'senha-nova' })).status, 400);
  const current = await issue();
  const persisted = await fs.readFile(process.env.DATA_FILE, 'utf8');
  assert.ok(!persisted.includes(current.data.token));
  assert.ok(!JSON.stringify((await request(admin, '/api/data')).data).includes(current.data.token));
  assert.ok(!JSON.stringify((await request(admin, '/api/users')).data).includes(current.data.token));
  const attempts = await Promise.all([
    postPublic('/api/recover', { token: current.data.token, password: 'senha-nova' }),
    postPublic('/api/recover', { token: current.data.token, password: 'senha-nova' })
  ]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 400]);
  assert.equal((await request(teacher, '/api/data')).status, 401);
  assert.equal((await login('professor@example.com', 'senha-antiga')).status, 401);
  assert.equal((await login('professor@example.com', 'senha-nova')).status, 200);
  const issued = await issue();
  assert.equal((await request(admin, `/api/users/${teacherId}/status`, { active: false })).status, 200);
  assert.equal((await issue()).status, 400);
  assert.equal((await request(admin, `/api/users/${teacherId}/status`, { active: true })).status, 200);
  assert.equal((await postPublic('/api/recover', { token: issued.data.token, password: 'outra-senha' })).status, 400);
});

test('auditoria limita acesso, omite conteúdo e elimina eventos vencidos', async () => {
  const account = await login('professor@example.com', 'senha-nova');
  assert.equal((await request(account, '/api/audit')).status, 403);
  const events = (await request(admin, '/api/audit')).data.events;
  assert.ok(events.some(entry => entry.action === 'account.recovery_issued'));
  assert.ok(events.some(entry => entry.action === 'account.password_recovered'));
  assert.ok(events.every(entry => Object.keys(entry).sort().join(',') === 'action,actorId,actorName,at,id,targetId'));
  assert.ok(!JSON.stringify(events).includes('senha-nova'));
  const fixture = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  fixture.auditLog.push({ id: 'expired', at: new Date(Date.now() - 366 * 86400000).toISOString(), actorId: null, action: 'teste', targetId: null });
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(fixture));
  assert.ok(!(await request(admin, '/api/audit')).data.events.some(entry => entry.id === 'expired'));
  assert.equal((await request(admin, '/api/branches', { name: 'Filial para teste' })).status, 201);
  assert.ok(!JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8')).auditLog.some(entry => entry.id === 'expired'));
});

test('limpeza na inicialização remove eventos e links vencidos sem novo evento', async () => {
  const fixture = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
  fixture.auditLog.push({ id: 'expired-on-start', at: new Date(Date.now() - 366 * 86400000).toISOString(), actorId: null, action: 'teste', targetId: null });
  fixture.passwordRecoveries.push({ userId: teacherId, tokenHash: '0'.repeat(64), expiresAt: Date.now() - 1000 });
  await fs.writeFile(process.env.DATA_FILE, JSON.stringify(fixture));
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  let saved;
  for (let attempt = 0; attempt < 100; attempt++) {
    saved = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8'));
    if (!saved.auditLog.some(entry => entry.id === 'expired-on-start') && !saved.passwordRecoveries.some(entry => entry.tokenHash === '0'.repeat(64))) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(!saved.auditLog.some(entry => entry.id === 'expired-on-start'));
  assert.ok(!saved.passwordRecoveries.some(entry => entry.tokenHash === '0'.repeat(64)));
});

test('novo acesso encerra a sessão e a sala anteriores', async () => {
  const events = await fetch(`${base}/api/rooms/aula-exemplo/events?client=previous`, { headers: { Cookie: admin.cookie } });
  assert.equal(events.status, 200);
  const reader = events.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: peers/);
  const replacement = await login('admin@example.com', 'senha-admin');
  assert.equal(replacement.status, 200);
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: session-ended/);
  assert.equal((await request(admin, '/api/data')).status, 401);
  assert.equal((await request(replacement, '/api/data')).status, 200);
  admin = replacement;
});

test('revogação de sessão durante pedido impede emissão de recuperação', async () => {
  const url = `/api/users/${teacherId}/recovery`;
  const before = JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8')).passwordRecoveries;
  let observed;
  const observe = req => { if (req.url === url) observed = req; };
  server.on('request', observe);
  const pending = http.request(`${base}${url}`, {
    method: 'POST',
    headers: { Origin: base, Cookie: admin.cookie, 'Content-Type': 'application/json', 'Content-Length': '2', 'X-CSRF-Token': admin.csrf }
  });
  const response = new Promise((resolve, reject) => {
    pending.on('response', res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    pending.on('error', reject);
  });
  try {
    pending.write('{');
    for (let attempt = 0; attempt < 200 && !observed?.listenerCount('readable'); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(observed?.listenerCount('readable'), 'A solicitação deve aguardar o restante do corpo após a autenticação.');
    const replacement = await login('admin@example.com', 'senha-admin');
    assert.equal(replacement.status, 200);
    pending.end('}');
    assert.equal(await response, 403);
    assert.deepEqual(JSON.parse(await fs.readFile(process.env.DATA_FILE, 'utf8')).passwordRecoveries, before);
    admin = replacement;
    assert.equal((await issue()).status, 201);
  } finally {
    server.off('request', observe);
    pending.destroy();
  }
});
