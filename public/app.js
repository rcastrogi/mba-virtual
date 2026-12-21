const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const basePath = location.pathname.replace(/\/$/, '');
const state = { user: null, csrf: null, inviteToken: null, modalities: [], students: [], teachers: [], lessons: [], materials: [], studies: [], bands: [], iceServers: [], room: null, stream: null, events: null, peers: new Map(), names: new Map(), clientId: null, screenTrack: null, joinAttempt: 0 };
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const dateFormat = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' });
const dateTimeFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeStyle: 'short' });
const timeFormat = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
let motionChoice;
try { motionChoice = localStorage.getItem('music-beat-motion'); }
catch (error) { console.warn('Não foi possível carregar a preferência de animações:', error); }
if (!['on', 'off'].includes(motionChoice)) motionChoice = null;
function applyMotionPreference() {
  const enabled = motionChoice !== 'off';
  document.documentElement.dataset.motion = enabled ? 'on' : 'off';
  $$('.motion-toggle').forEach(button => {
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = `✦ Animações: ${enabled ? 'ativadas' : 'desativadas'}`;
    button.title = enabled ? 'Desativar animações' : 'Ativar animações';
  });
}
$$('.motion-toggle').forEach(button => button.addEventListener('click', () => {
  motionChoice = document.documentElement.dataset.motion === 'on' ? 'off' : 'on';
  try { localStorage.setItem('music-beat-motion', motionChoice); }
  catch (error) { console.warn('Não foi possível salvar a preferência de animações:', error); }
  applyMotionPreference();
}));
window.addEventListener('storage', event => {
  if (event.key === 'music-beat-motion') {
    motionChoice = ['on', 'off'].includes(event.newValue) ? event.newValue : null;
    applyMotionPreference();
  }
});
applyMotionPreference();
let sessionTimer;
const sessionChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('music-beat-session') : null;
if (sessionChannel) sessionChannel.onmessage = event => {
  if (event.data === 'logout' && state.user) { resetSession(); toast('Sua sessão foi encerrada em outra aba.'); }
};

async function api(url, options) {
  const response = await fetch(`${basePath}${url}`, options);
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && state.user && url !== '/api/login') {
      resetSession();
      toast('Sua sessão terminou. Entre novamente.');
    }
    const error = new Error(data.error || 'Não foi possível concluir a operação.');
    error.status = response.status;
    throw error;
  }
  return data;
}
function post(url, data) {
  return api(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(state.csrf ? { 'X-CSRF-Token': state.csrf } : {}) }, body: JSON.stringify(data) });
}
let toastTimer;
function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.add('hidden'), 5000);
}
function showView(view) {
  if (view !== 'room') leaveRoom();
  $$('.view').forEach(element => element.classList.add('hidden'));
  $(`#${view}-view`).classList.remove('hidden');
  $$('.nav-link').forEach(element => element.classList.toggle('active', element.dataset.view === view));
  $('#breadcrumb').textContent = { dashboard: 'VISÃO GERAL', lessons: 'MINHAS AULAS', students: 'ALUNOS', reports: 'ACOMPANHAMENTO', modalities: 'MODALIDADES', learning: 'ESTUDOS E BANDAS', accounts: 'CONTAS E CONVITES', room: 'SALA VIRTUAL' }[view];
  if (view === 'accounts') loadAccounts().catch(error => toast(error.message));
  if (view !== 'room' && location.hash) history.replaceState(null, '', location.pathname);
  window.scrollTo(0, 0);
}
function studentName(id) {
  return state.students.find(student => student.id === id)?.name || 'Aluno não encontrado';
}
function sortedLessons() {
  return [...state.lessons].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
}
function lessonRow(lesson) {
  const date = new Date(lesson.startsAt);
  const parts = dateFormat.formatToParts(date);
  const day = parts.find(part => part.type === 'day').value;
  const month = parts.find(part => part.type === 'month').value.replace('.', '');
  const cancelled = lesson.status === 'cancelled';
  const canManage = state.user.role === 'admin' || (state.user.role === 'teacher' && lesson.teacherId === state.user.id);
  const teacherButton = state.user.role === 'admin' && !lesson.report ? `<button class="button button-outline" data-assign-teacher="${escapeHtml(lesson.id)}">Vincular professor</button>` : '';
  const manageButtons = canManage && !lesson.report ? `<button class="button button-outline" data-reschedule="${escapeHtml(lesson.id)}">Remarcar</button><button class="button button-outline" data-cancel="${escapeHtml(lesson.id)}">Cancelar</button>` : '';
  const futureReport = date.getTime() > Date.now();
  const reportButton = canManage ? `<button class="button button-outline" data-report="${escapeHtml(lesson.id)}"${futureReport ? ' disabled title="Disponível a partir do horário da aula"' : ''}>${lesson.report ? 'Editar relatório' : 'Registrar aula'}</button>` : '';
  return `<div class="lesson-row"><div class="date-box"><strong>${escapeHtml(day)}</strong><small>${escapeHtml(month)}</small></div><div class="row-info"><strong>${escapeHtml(lesson.title)}${cancelled ? ' · Cancelada' : lesson.report ? ' · Registrada' : ''}</strong><small>${escapeHtml(studentName(lesson.studentId))} · ${escapeHtml(lesson.teacher)}${lesson.course ? ` · ${escapeHtml(lesson.course)}` : ''}<br>${escapeHtml(timeFormat.format(date))} · ${lesson.duration} min</small></div>${cancelled ? '' : `<div class="row-actions">${teacherButton}${manageButtons}${reportButton}<button class="button button-outline" data-invite="${escapeHtml(lesson.id)}">Copiar link</button><button class="button button-dark" data-room="${escapeHtml(lesson.id)}">Entrar na sala ↗</button></div>`}</div>`;
}
function render() {
  const lessons = sortedLessons();
  const future = lessons.filter(lesson => lesson.status !== 'cancelled' && new Date(lesson.startsAt).getTime() + lesson.duration * 60000 >= Date.now());
  $('#stat-lessons').textContent = future.length;
  $('#stat-students').textContent = state.students.length;
  const empty = '<div class="empty-state"><strong>Ainda não há aulas por aqui.</strong>Agende uma aula para começar a fazer som.</div>';
  $('#dashboard-lessons').innerHTML = future.length ? future.slice(0, 3).map(lessonRow).join('') : empty;
  $('#lessons-list').innerHTML = lessons.length ? lessons.map(lessonRow).join('') : empty;
  $('#students-list').innerHTML = state.students.length ? state.students.map(student => `<div class="student-row"><div class="student-avatar">${escapeHtml(student.name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase())}</div><div class="row-info"><strong>${escapeHtml(student.name)}</strong><small>${escapeHtml(student.instruments.join(', '))} · ${escapeHtml(student.email)}</small></div>${state.user.role === 'admin' ? `<button class="button button-outline" data-instruments="${escapeHtml(student.id)}">Editar modalidades</button>` : ''}</div>`).join('') : '<div class="empty-state">Nenhum aluno cadastrado.</div>';
  $('#modalities-list').innerHTML = state.modalities.map(name => `<div class="student-row"><div class="row-info"><strong>${escapeHtml(name)}</strong></div><button class="button button-outline" data-edit-modality="${escapeHtml(name)}">Editar</button></div>`).join('');
  const options = '<option value="">Selecione um aluno</option>' + state.students.map(student => `<option value="${escapeHtml(student.id)}">${escapeHtml(student.name)}</option>`).join('');
  for (const select of $$('#lesson-form select[name="studentId"], #material-form select[name="studentId"], #study-form select[name="studentId"]')) select.innerHTML = options;
  updateCourseOptions();
  updateMaterialLessonOptions();
  updateStudyCourseOptions();
  const teacherOptions = '<option value="">Selecione um professor</option>' + state.teachers.map(teacher => `<option value="${escapeHtml(teacher.id)}">${escapeHtml(teacher.name)}</option>`).join('');
  $('#lesson-form select[name="teacherId"]').innerHTML = teacherOptions;
  $('#teacher-form select[name="teacherId"]').innerHTML = teacherOptions;
  if (state.user.role === 'teacher') $('#lesson-form select[name="teacherId"]').value = state.user.id;
  $('#invitation-form select[name="studentIds"]').innerHTML = state.students.map(student => `<option value="${escapeHtml(student.id)}">${escapeHtml(student.name)}</option>`).join('');
  updateReminder();
  $('#materials-list').innerHTML = state.materials.length ? state.materials.map(item => `<div class="learning-item"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(studentName(item.studentId))}</small><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Abrir material ↗</a></div>`).join('') : '<p class="empty-state">Nenhum material adicionado.</p>';
  const kinds = { atividade: 'Atividade', meta: 'Meta', feedback: 'Feedback', desafio: 'Desafio', pratica: 'Registro de prática' };
  $('#studies-list').innerHTML = state.studies.length ? state.studies.map(item => `<div class="learning-item"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(studentName(item.studentId))} · ${escapeHtml(kinds[item.kind] || 'Atividade')} · ${item.completed ? 'Concluída' : 'Em andamento'}</small><p>${escapeHtml(item.details)}</p>${state.user.role !== 'guardian' ? `<button class="text-button" data-study="${escapeHtml(item.id)}" data-completed="${!item.completed}">${item.completed ? 'Reabrir atividade' : 'Marcar como concluída'}</button>` : ''}</div>`).join('') : '<p class="empty-state">Nenhuma atividade adicionada.</p>';
  $('#bands-list').innerHTML = state.bands.length ? state.bands.map(item => `<div class="learning-item"><strong>${escapeHtml(item.title)}</strong><small>Integrantes: ${escapeHtml(item.members)}</small><p>Repertório: ${escapeHtml(item.repertoire)}</p>${item.rehearsalAt ? `<small>Próximo ensaio: ${escapeHtml(dateTimeFormat.format(new Date(item.rehearsalAt)))}</small>` : ''}</div>`).join('') : '<p class="empty-state">Nenhuma banda cadastrada.</p>';
  if (['admin', 'teacher'].includes(state.user.role)) renderTracking();
}
function localDateKey(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function setFilterOptions(select, label, options) {
  const selected = select.value;
  select.innerHTML = `<option value="">${label}</option>` + options.map(([value, name]) =>
    `<option value="${escapeHtml(value)}">${escapeHtml(name)}</option>`).join('');
  select.value = options.some(([value]) => value === selected) ? selected : '';
}
function renderTracking() {
  const form = $('#tracking-filters');
  setFilterOptions(form.elements.studentId, 'Todos os alunos', state.students.map(student => [student.id, student.name]));
  const teachers = new Map(state.lessons.filter(lesson => lesson.teacherId).map(lesson => [lesson.teacherId, lesson.teacher]));
  for (const teacher of state.teachers) teachers.set(teacher.id, teacher.name);
  setFilterOptions(form.elements.teacherId, 'Todos os professores', [...teachers.entries()]);
  setFilterOptions(form.elements.course, 'Todas as modalidades', state.modalities.map(name => [name, name]));
  const { from, to, studentId, teacherId, course } = Object.fromEntries(new FormData(form));
  const invalidRange = from && to && from > to;
  $('#tracking-error').textContent = invalidRange ? 'A data inicial não pode ser posterior à data final.' : '';
  if (invalidRange) {
    $('#tracking-summary').replaceChildren();
    $('#tracking-reports').replaceChildren();
    return;
  }
  const inPeriod = value => {
    const date = localDateKey(value);
    return !(from || to) || (date && (!from || date >= from) && (!to || date <= to));
  };
  const selectedTeacher = state.user.role === 'teacher' ? state.user.id : teacherId;
  const lessons = state.lessons.filter(lesson => inPeriod(lesson.startsAt) &&
    (!studentId || lesson.studentId === studentId) && (!selectedTeacher || lesson.teacherId === selectedTeacher) &&
    (!course || lesson.course === course));
  const studies = state.studies.filter(item => inPeriod(item.createdAt) &&
    (!studentId || item.studentId === studentId) && (!selectedTeacher || item.createdBy === selectedTeacher) &&
    (!course || item.course === course));
  const reports = lessons.filter(lesson => lesson.status !== 'cancelled' && lesson.report);
  const present = reports.filter(lesson => lesson.report.attendance === 'present').length;
  const absent = reports.filter(lesson => lesson.report.attendance === 'absent').length;
  const marked = present + absent;
  const metrics = [
    ['Aulas realizadas', reports.filter(lesson => lesson.report.outcome === 'held').length],
    ['Não realizadas', reports.filter(lesson => lesson.report.outcome === 'not_held').length],
    ['Canceladas', lessons.filter(lesson => lesson.status === 'cancelled').length],
    ['Previstas', lessons.filter(lesson => lesson.status !== 'cancelled' && !lesson.report && Date.parse(lesson.startsAt) > Date.now()).length],
    ['Aguardando registro', lessons.filter(lesson => lesson.status !== 'cancelled' && !lesson.report && Date.parse(lesson.startsAt) <= Date.now()).length],
    ['Frequência', marked ? `${Math.round(present * 100 / marked)}%` : '—'],
    ['Presenças / faltas', `${present} / ${absent}`],
    ['Atividades pendentes', studies.filter(item => !item.completed).length],
    ['Atividades concluídas', studies.filter(item => item.completed).length]
  ];
  $('#tracking-summary').innerHTML = metrics.map(([label, value]) => `<div class="tracking-metric"><span>${label}</span><strong>${value}</strong></div>`).join('');
  const reportFields = [['content', 'Conteúdo'], ['progress', 'Evolução'], ['difficulties', 'Dificuldades'],
    ['recommendations', 'Prática'], ['goals', 'Metas'], ['materials', 'Materiais']];
  $('#tracking-reports').innerHTML = reports.sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt)).map(lesson =>
    `<article class="tracking-report"><strong>${escapeHtml(lesson.title)}</strong><small>${escapeHtml(studentName(lesson.studentId))} · ${escapeHtml(lesson.teacher)} · ${escapeHtml(lesson.course || 'Sem modalidade')} · ${escapeHtml(dateTimeFormat.format(new Date(lesson.startsAt)))}</small><small>${lesson.report.outcome === 'held' ? 'Realizada' : 'Não realizada'} · ${lesson.report.attendance === 'present' ? 'Aluno presente' : 'Aluno ausente'}</small>${reportFields.filter(([key]) => lesson.report[key]).map(([key, label]) => `<p><b>${label}:</b> ${escapeHtml(lesson.report[key])}</p>`).join('')}<button class="text-button" data-report="${escapeHtml(lesson.id)}">Editar relatório</button></article>`
  ).join('') || '<p class="empty-state">Nenhum relatório para os filtros selecionados.</p>';
}
$('#tracking-filters').addEventListener('change', renderTracking);
$('#tracking-filters').addEventListener('reset', () => setTimeout(() => {
  if (state.user && ['admin', 'teacher'].includes(state.user.role)) renderTracking();
}, 0));
function updateReminder() {
  const reminder = sortedLessons().find(lesson => {
    const time = Date.parse(lesson.startsAt) - Date.now();
    return lesson.status !== 'cancelled' && time >= 0 && time <= 24 * 60 * 60000;
  });
  $('#lesson-reminder').classList.toggle('hidden', !reminder);
  if (reminder) $('#lesson-reminder').textContent = `Lembrete: ${reminder.title}, ${dateTimeFormat.format(new Date(reminder.startsAt))}.`;
}
setInterval(updateReminder, 60000);
async function refresh() {
  const data = await api('/api/data');
  if (!Array.isArray(data.modalities)) {
    throw new Error('O servidor está desatualizado. Reinicie-o e atualize a página.');
  }
  state.modalities = data.modalities;
  state.students = data.students;
  state.teachers = data.teachers;
  state.lessons = data.lessons;
  state.materials = data.materials;
  state.studies = data.studies;
  state.bands = data.bands;
  render();
}
function selectedModalities(form) {
  return new FormData(form).getAll('instruments');
}
function renderModalityOptions(form, selected = []) {
  form.querySelector('.modality-options').innerHTML = state.modalities.map(name =>
    `<label><input type="checkbox" name="instruments" value="${escapeHtml(name)}"${selected.includes(name) ? ' checked' : ''}>${escapeHtml(name)}</label>`
  ).join('');
}
function inviteUrl(id) {
  return `${location.origin}${basePath}/#sala/${encodeURIComponent(id)}`;
}
async function copyInvite(id) {
  const url = inviteUrl(id);
  try {
    await navigator.clipboard.writeText(url);
    toast('Convite copiado! Envie o link para participar da aula.');
  } catch {
    window.prompt('Copie o link do convite:', url);
  }
}
function openRoom(id) {
  const lesson = state.lessons.find(item => item.id === id);
  if (!lesson || lesson.status === 'cancelled') { toast('Sala não encontrada ou aula cancelada.'); showView('lessons'); return; }
  leaveRoom();
  state.room = lesson;
  $('#room-title').textContent = lesson.title;
  $('#room-details').textContent = `${studentName(lesson.studentId)} · ${lesson.teacher} · ${dateTimeFormat.format(new Date(lesson.startsAt))}`;
  const materials = state.materials.filter(item => item.lessonId === id);
  $('#room-materials').innerHTML = materials.length ? materials.map(item => `<div class="learning-item"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)} ↗</a></div>`).join('') : '<p class="tip">Nenhum material vinculado.</p>';
  history.replaceState(null, '', `#sala/${encodeURIComponent(id)}`);
  showView('room');
}
function route() {
  const match = location.hash.match(/^#sala\/([a-zA-Z0-9-]+)$/);
  if (match) openRoom(match[1]);
}
document.addEventListener('click', event => {
  const viewButton = event.target.closest('[data-view]');
  const openButton = event.target.closest('[data-open]');
  const roomButton = event.target.closest('[data-room]');
  const inviteButton = event.target.closest('[data-invite]');
  const cancelButton = event.target.closest('[data-cancel]');
  const rescheduleButton = event.target.closest('[data-reschedule]');
  const studyButton = event.target.closest('[data-study]');
  const instrumentsButton = event.target.closest('[data-instruments]');
  const modalityButton = event.target.closest('[data-edit-modality]');
  const assignButton = event.target.closest('[data-assign-teacher]');
  const reportButton = event.target.closest('[data-report]');
  const statusButton = event.target.closest('[data-account-status]');
  if (viewButton) showView(viewButton.dataset.view);
  if (openButton) {
    if (openButton.dataset.open === 'lesson-dialog' && state.user.role === 'teacher') $('#lesson-form select[name="teacherId"]').value = state.user.id;
    if (openButton.dataset.open === 'student-dialog') renderModalityOptions($('#student-form'), selectedModalities($('#student-form')));
    if (openButton.dataset.open === 'modality-dialog') {
      $('#modality-form').reset();
      $('#modality-form .form-error').textContent = '';
      $('#modality-dialog-title').innerHTML = 'Cadastrar modalidade<span>.</span>';
    }
    $(`#${openButton.dataset.open}`).showModal();
  }
  if (roomButton) openRoom(roomButton.dataset.room);
  if (inviteButton) copyInvite(inviteButton.dataset.invite);
  if (cancelButton && window.confirm('Cancelar esta aula?')) {
    post(`/api/lessons/${cancelButton.dataset.cancel}/cancel`, {}).then(refresh).then(() => toast('Aula cancelada.')).catch(error => toast(error.message));
  }
  if (rescheduleButton) {
    const lesson = state.lessons.find(item => item.id === rescheduleButton.dataset.reschedule);
    const form = $('#reschedule-form');
    form.elements.id.value = lesson.id;
    form.elements.startsAt.value = '';
    form.querySelector('.form-error').textContent = '';
    $('#reschedule-dialog').showModal();
  }
  if (studyButton) post(`/api/studies/${studyButton.dataset.study}/completion`, { completed: studyButton.dataset.completed === 'true' }).then(refresh).catch(error => toast(error.message));
  if (instrumentsButton) {
    const student = state.students.find(item => item.id === instrumentsButton.dataset.instruments);
    const form = $('#instruments-form');
    form.elements.id.value = student.id;
    renderModalityOptions(form, student.instruments);
    form.querySelector('.form-error').textContent = '';
    $('#instruments-dialog').showModal();
  }
  if (modalityButton) {
    const form = $('#modality-form');
    form.reset();
    form.elements.oldName.value = modalityButton.dataset.editModality;
    form.elements.name.value = modalityButton.dataset.editModality;
    form.querySelector('.form-error').textContent = '';
    $('#modality-dialog-title').innerHTML = 'Editar modalidade<span>.</span>';
    $('#modality-dialog').showModal();
  }
  if (assignButton) {
    const form = $('#teacher-form');
    form.elements.id.value = assignButton.dataset.assignTeacher;
    form.elements.teacherId.value = state.lessons.find(item => item.id === assignButton.dataset.assignTeacher).teacherId || '';
    form.querySelector('.form-error').textContent = '';
    $('#teacher-dialog').showModal();
  }
  if (reportButton) {
    const lesson = state.lessons.find(item => item.id === reportButton.dataset.report);
    const form = $('#report-form');
    form.reset();
    form.elements.id.value = lesson.id;
    for (const field of ['outcome', 'attendance', 'content', 'progress', 'difficulties', 'recommendations', 'goals', 'materials']) {
      form.elements[field].value = lesson.report?.[field] || '';
    }
    $('#report-lesson-details').textContent = `${studentName(lesson.studentId)} · ${lesson.title} · ${dateTimeFormat.format(new Date(lesson.startsAt))}`;
    $('#remove-report').classList.toggle('hidden', !lesson.report);
    form.querySelector('.form-error').textContent = '';
    $('#report-dialog').showModal();
  }
  if (statusButton && window.confirm(statusButton.dataset.active === 'true' ? 'Ativar esta conta?' : 'Desativar esta conta e encerrar suas sessões?')) {
    post(`/api/users/${statusButton.dataset.accountStatus}/status`, { active: statusButton.dataset.active === 'true' }).then(loadAccounts).then(refresh).catch(error => toast(error.message));
  }
  if (event.target.closest('.close-dialog')) event.target.closest('dialog').close();
});
$('#about-link').addEventListener('click', event => { event.preventDefault(); $('#about-dialog').showModal(); });
$('#copy-invite').addEventListener('click', () => copyInvite(state.room.id));
window.addEventListener('hashchange', route);

const roleNames = { admin: 'Administração', teacher: 'Professor', student: 'Aluno', guardian: 'Responsável' };
function applyRole() {
  const admin = state.user.role === 'admin';
  const staff = admin || state.user.role === 'teacher';
  $$('.admin-only').forEach(element => element.classList.toggle('hidden', !admin));
  $$('.staff-only').forEach(element => element.classList.toggle('hidden', !staff));
  $$('[data-open="student-dialog"], [data-open="band-dialog"]').forEach(element => element.classList.toggle('hidden', !admin));
  $$('[data-open="lesson-dialog"], [data-open="material-dialog"], [data-open="study-dialog"]').forEach(element => element.classList.toggle('hidden', !staff));
  $('#bands-list').closest('.panel').classList.toggle('hidden', !admin);
  $('#profile-name').textContent = state.user.name;
  $('#profile-role').textContent = roleNames[state.user.role];
  $('#participant-name').textContent = `Você entrará como ${state.user.name}.`;
}
function resetSession() {
  leaveRoom();
  clearTimeout(sessionTimer);
  sessionTimer = null;
  state.user = null;
  state.csrf = null;
  state.modalities = [];
  state.students = [];
  state.teachers = [];
  state.lessons = [];
  state.materials = [];
  state.studies = [];
  state.bands = [];
  state.iceServers = [];
  state.room = null;
  for (const dialog of $$('dialog[open]')) dialog.close();
  for (const form of $$('dialog form')) form.reset();
  for (const id of ['dashboard-lessons', 'lessons-list', 'students-list', 'modalities-list', 'materials-list', 'studies-list', 'bands-list', 'accounts-list', 'room-materials', 'tracking-summary', 'tracking-reports']) $(`#${id}`).replaceChildren();
  $('#tracking-filters').reset();
  $$('#tracking-filters select').forEach(select => select.replaceChildren());
  $('#tracking-error').textContent = '';
  $('#report-lesson-details').textContent = '';
  $$('.modality-options').forEach(element => element.replaceChildren());
  $('#invite-link').value = '';
  $('#invite-result').classList.add('hidden');
  $('#profile-name').textContent = '';
  $('#profile-role').textContent = '';
  $('#room-title').textContent = '';
  $('#room-details').textContent = '';
  $('#participant-name').textContent = '';
  $('#lesson-reminder').textContent = '';
  $('#lesson-reminder').classList.add('hidden');
  $('#application').classList.add('hidden');
  $('#auth-screen').classList.remove('hidden');
  $('#activate-form').classList.add('hidden');
  $('#login-form').classList.remove('hidden');
}
async function enterSession(result) {
  state.user = result.user;
  state.csrf = result.csrf;
  let config;
  try {
    [, config] = await Promise.all([refresh(), api('/api/config')]);
  } catch (error) {
    resetSession();
    throw error;
  }
  state.iceServers = config.iceServers;
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => { resetSession(); toast('Sua sessão expirou. Entre novamente.'); }, Math.max(0, result.expiresAt - Date.now()));
  applyRole();
  $('#auth-screen').classList.add('hidden');
  $('#application').classList.remove('hidden');
  if (location.hash.startsWith('#sala/')) route();
  else showView('dashboard');
}
async function loadAccounts() {
  const accounts = await api('/api/users');
  $('#accounts-list').innerHTML = accounts.map(account => `<div class="student-row"><div class="row-info"><strong>${escapeHtml(account.name)}</strong><small>${escapeHtml(account.email)} · ${escapeHtml(roleNames[account.role])} · ${account.active ? 'Ativa' : 'Inativa'}${account.studentIds.length ? ` · ${escapeHtml(account.studentIds.map(studentName).join(', '))}` : ''}</small></div>${account.id === state.user.id ? '' : `<button class="button button-outline" data-account-status="${escapeHtml(account.id)}" data-active="${!account.active}">${account.active ? 'Desativar' : 'Ativar'}</button>`}</div>`).join('');
}
$('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    const result = await post('/api/login', Object.fromEntries(new FormData(form)));
    form.reset();
    await enterSession(result);
  } catch (issue) { error.textContent = issue.message; }
});
$('#logout').addEventListener('click', async () => {
  try {
    await post('/api/logout', {});
    sessionChannel?.postMessage('logout');
    resetSession();
    history.replaceState(null, '', location.pathname);
  } catch (error) { toast(error.message); }
});
$('#activate-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  if (form.elements.password.value !== form.elements.confirmation.value) { error.textContent = 'As senhas não coincidem.'; return; }
  try {
    await post('/api/activate', { token: state.inviteToken, password: form.elements.password.value });
    state.inviteToken = null;
    form.reset();
    form.classList.add('hidden');
    $('#login-form').classList.remove('hidden');
    toast('Conta ativada. Entre com seu e-mail e sua senha.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#back-to-login').addEventListener('click', () => {
  state.inviteToken = null;
  $('#activate-form').reset();
  $('#activate-form').classList.add('hidden');
  $('#login-form').classList.remove('hidden');
});
$('#invitation-form select[name="role"]').addEventListener('change', event => {
  const needsStudent = ['student', 'guardian'].includes(event.target.value);
  $('#invite-students-label').classList.toggle('hidden', !needsStudent);
});
$('#invitation-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const input = Object.fromEntries(new FormData(form));
  input.studentIds = ['student', 'guardian'].includes(input.role) ? [...form.elements.studentIds.selectedOptions].map(option => option.value) : [];
  try {
    const result = await post('/api/invitations', input);
    $('#invite-link').value = `${location.origin}${basePath}/#convite/${result.token}`;
    $('#invite-result').classList.remove('hidden');
    form.reset();
    $('#invite-students-label').classList.add('hidden');
    form.closest('dialog').close();
    toast('Convite criado. Copie o link para compartilhá-lo.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#copy-account-invite').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#invite-link').value); toast('Convite copiado.'); }
  catch { $('#invite-link').select(); toast('Selecione e copie o convite.'); }
});
$('#teacher-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    await post(`/api/lessons/${form.elements.id.value}/teacher`, { teacherId: form.elements.teacherId.value });
    await refresh();
    form.closest('dialog').close();
    toast('Professor vinculado à aula.');
  } catch (issue) { error.textContent = issue.message; }
});

$('#report-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const input = Object.fromEntries(new FormData(form));
  const id = input.id;
  delete input.id;
  try {
    await post(`/api/lessons/${id}/report`, input);
    await refresh();
    form.closest('dialog').close();
    toast('Relatório e frequência registrados.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#remove-report').addEventListener('click', async () => {
  if (!window.confirm('Excluir permanentemente o relatório e a frequência desta aula?')) return;
  const form = $('#report-form');
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    await post(`/api/lessons/${form.elements.id.value}/report/remove`, {});
    await refresh();
    form.closest('dialog').close();
    toast('Registro excluído. A aula pode ser alterada novamente.');
  } catch (issue) { error.textContent = issue.message; }
});

$('#student-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    const input = Object.fromEntries(new FormData(form));
    input.instruments = selectedModalities(form);
    if (!input.instruments.length) throw new Error('Selecione pelo menos uma modalidade.');
    await post('/api/students', input);
    await refresh();
    form.reset();
    form.querySelector('.modality-options').replaceChildren();
    form.closest('dialog').close();
    toast('Aluno cadastrado com sucesso.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#instruments-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    const instruments = selectedModalities(form);
    if (!instruments.length) throw new Error('Selecione pelo menos uma modalidade.');
    await post(`/api/students/${form.elements.id.value}/instruments`, { instruments });
    await refresh();
    form.closest('dialog').close();
    toast('Modalidades atualizadas.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#modality-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const { name, oldName } = Object.fromEntries(new FormData(form));
  try {
    await post(oldName ? '/api/modalities/rename' : '/api/modalities', { name, ...(oldName ? { oldName } : {}) });
    await refresh();
    form.reset();
    form.closest('dialog').close();
    toast(oldName ? 'Modalidade atualizada nos alunos e nas aulas.' : 'Modalidade cadastrada.');
  } catch (issue) { error.textContent = issue.message; }
});
function updateCourseOptions() {
  const form = $('#lesson-form');
  const student = state.students.find(item => item.id === form.elements.studentId.value);
  form.elements.course.innerHTML = '<option value="">Selecione uma modalidade</option>' +
    (student?.instruments || []).map(instrument => `<option value="${escapeHtml(instrument)}">${escapeHtml(instrument)}</option>`).join('');
}
$('#lesson-form select[name="studentId"]').addEventListener('change', updateCourseOptions);
function updateStudyCourseOptions() {
  const form = $('#study-form');
  const student = state.students.find(item => item.id === form.elements.studentId.value);
  setFilterOptions(form.elements.course, 'Sem modalidade', (student?.instruments || []).map(name => [name, name]));
}
$('#study-form select[name="studentId"]').addEventListener('change', updateStudyCourseOptions);
function updateMaterialLessonOptions() {
  const form = $('#material-form');
  const lessons = state.lessons.filter(item => item.studentId === form.elements.studentId.value);
  form.elements.lessonId.innerHTML = '<option value="">Sem aula vinculada</option>' +
    lessons.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.title)} · ${escapeHtml(dateTimeFormat.format(new Date(item.startsAt)))}</option>`).join('');
}
$('#material-form select[name="studentId"]').addEventListener('change', updateMaterialLessonOptions);
$('#lesson-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const input = Object.fromEntries(new FormData(form));
  const date = new Date(input.startsAt);
  if (Number.isNaN(date.getTime())) { error.textContent = 'Informe uma data válida.'; return; }
  const weeks = Number(input.weeks);
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 12) { error.textContent = 'Escolha entre 1 e 12 aulas.'; return; }
  input.occurrences = Array.from({ length: weeks }, (_, index) => {
    const occurrence = new Date(date);
    occurrence.setDate(date.getDate() + 7 * index);
    return occurrence.toISOString();
  });
  input.startsAt = input.occurrences[0];
  delete input.weeks;
  input.duration = Number(input.duration);
  try {
    await post('/api/lessons', input);
    await refresh();
    form.reset();
    form.closest('dialog').close();
    toast('Aula agendada! Copie o convite para compartilhar.');
    showView('lessons');
  } catch (issue) { error.textContent = issue.message; }
});

$('#reschedule-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const date = new Date(form.elements.startsAt.value);
  if (Number.isNaN(date.getTime())) { error.textContent = 'Informe uma data válida.'; return; }
  try {
    await post(`/api/lessons/${form.elements.id.value}/reschedule`, { startsAt: date.toISOString() });
    await refresh();
    form.closest('dialog').close();
    toast('Aula remarcada.');
  } catch (issue) { error.textContent = issue.message; }
});
for (const [formId, endpoint] of [['material-form', 'materials'], ['study-form', 'studies'], ['band-form', 'bands']]) {
  $(`#${formId}`).addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const error = form.querySelector('.form-error');
    error.textContent = '';
    try {
      const input = Object.fromEntries(new FormData(form));
      if (endpoint === 'bands' && input.rehearsalAt) input.rehearsalAt = new Date(input.rehearsalAt).toISOString();
      await post(`/api/${endpoint}`, input);
      await refresh();
      form.reset();
      form.closest('dialog').close();
      toast('Item adicionado.');
    } catch (issue) { error.textContent = issue.message; }
  });
}

async function signal(to, type, data) {
  await post(`/api/rooms/${state.room.id}/signal`, { from: state.clientId, to, type, data });
}
function removePeer(id) {
  const peer = state.peers.get(id);
  if (peer) peer.connection.close();
  state.peers.delete(id);
  state.names.delete(id);
  document.getElementById(`video-${id}`)?.remove();
  document.getElementById(`screen-${id}`)?.remove();
}
function createTile(id, label, stream, isScreen, muted = false) {
  let tile = document.getElementById(id);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = `video-tile${isScreen ? ' screen-tile' : ''}`;
    tile.id = id;
    tile.dataset.size = isScreen ? 'grande' : 'medio';
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = muted;
    const caption = document.createElement('span');
    caption.className = 'video-label';
    caption.textContent = label;
    const size = document.createElement('label');
    size.className = 'tile-size';
    size.append('Tamanho ');
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Tamanho da janela: ${label}`);
    for (const [value, text] of [['pequeno', 'Pequeno'], ['medio', 'Médio'], ['grande', 'Grande']]) {
      select.add(new Option(text, value, false, value === tile.dataset.size));
    }
    size.append(select);
    tile.append(video, caption, size);
    $('#video-grid').append(tile);
  }
  tile.querySelector('video').srcObject = stream;
}
$('#video-grid').addEventListener('change', event => {
  if (event.target.matches('.tile-size select')) event.target.closest('.video-tile').dataset.size = event.target.value;
});
function showRemoteScreen(id, peer) {
  if (peer.remoteScreenActive && peer.screenReceiver) {
    createTile(`screen-${id}`, `Tela de ${state.names.get(id) || 'participante'}`, new MediaStream([peer.screenReceiver]), true);
  }
}
function createPeer(id, name, offering = false) {
  if (state.peers.has(id)) return state.peers.get(id);
  const connection = new RTCPeerConnection({ iceServers: state.iceServers });
  const peer = { connection, candidates: [], remoteScreenActive: false, screenReceiver: null };
  state.peers.set(id, peer);
  state.names.set(id, name || 'Participante');
  state.stream.getTracks().forEach(track => connection.addTrack(track, state.stream));
  if (offering) peer.screenTransceiver = connection.addTransceiver(state.screenTrack || 'video', { direction: 'sendrecv', streams: [new MediaStream()] });
  connection.onicecandidate = event => {
    if (event.candidate) signal(id, 'candidate', event.candidate.toJSON()).catch(error => toast(`Erro de conexão: ${error.message}`));
  };
  connection.ontrack = event => {
    const videoTransceivers = connection.getTransceivers().filter(item => item.receiver.track.kind === 'video');
    if (event.transceiver === videoTransceivers[1]) {
      peer.screenReceiver = event.track;
      showRemoteScreen(id, peer);
    } else {
      createTile(`video-${id}`, state.names.get(id) || 'Participante', event.streams[0], false);
    }
  };
  connection.onconnectionstatechange = () => {
    if (connection.connectionState === 'failed') toast('Não foi possível conectar um participante. Verifique a rede e consulte o README.');
    if (connection.connectionState === 'connected' && state.screenTrack) {
      signal(id, 'screen', { active: true }).catch(error => toast(`Erro ao informar compartilhamento: ${error.message}`));
    }
  };
  return peer;
}
async function handleSignal(message) {
  const peer = createPeer(message.from, state.names.get(message.from));
  const connection = peer.connection;
  if (message.type === 'screen') {
    peer.remoteScreenActive = message.data.active;
    if (message.data.active) showRemoteScreen(message.from, peer);
    else document.getElementById(`screen-${message.from}`)?.remove();
    return;
  }
  if (message.type === 'candidate') {
    if (connection.remoteDescription) await connection.addIceCandidate(message.data);
    else peer.candidates.push(message.data);
    return;
  }
  await connection.setRemoteDescription(message.data);
  for (const candidate of peer.candidates.splice(0)) await connection.addIceCandidate(candidate);
  if (message.type === 'offer') {
    peer.screenTransceiver = connection.getTransceivers().filter(item => item.receiver.track.kind === 'video')[1];
    if (!peer.screenTransceiver) throw new Error('Canal de compartilhamento não negociado.');
    peer.screenTransceiver.direction = 'sendrecv';
    if (state.screenTrack) await peer.screenTransceiver.sender.replaceTrack(state.screenTrack);
    await connection.setLocalDescription(await connection.createAnswer());
    await signal(message.from, 'answer', connection.localDescription);
  }
}
async function joinRoom() {
  if (!state.user) { toast('Entre na sua conta para acessar a sala.'); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    toast('Câmera e microfone exigem navegador compatível e acesso por localhost ou HTTPS.');
    return;
  }
  const button = $('#join-room');
  button.disabled = true;
  const attempt = ++state.joinAttempt;
  try {
    const device = $('#microphone').value;
    const musicMode = $('#music-mode').checked;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: !musicMode, noiseSuppression: !musicMode, autoGainControl: !musicMode, ...(device ? { deviceId: { exact: device } } : {}) }, video: true });
    if (attempt !== state.joinAttempt) { stream.getTracks().forEach(track => track.stop()); return; }
    state.stream = stream;
    $('#local-video').srcObject = state.stream;
    state.clientId = crypto.randomUUID();
    const params = new URLSearchParams({ client: state.clientId });
    const events = new EventSource(`${basePath}/api/rooms/${state.room.id}/events?${params}`);
    state.events = events;
    events.addEventListener('peers', event => {
      const peers = JSON.parse(event.data);
      $('#call-status').textContent = peers.length ? 'Conectando participantes...' : 'Você está na sala. Aguardando participantes.';
      peers.forEach(async item => {
        try {
          const peer = createPeer(item.id, item.name, true);
          await peer.connection.setLocalDescription(await peer.connection.createOffer());
          await signal(item.id, 'offer', peer.connection.localDescription);
        } catch (error) { toast(`Erro de conexão: ${error.message}`); }
      });
    });
    events.addEventListener('joined', event => {
      const participant = JSON.parse(event.data);
      state.names.set(participant.id, participant.name);
      $('#call-status').textContent = `${participant.name} entrou na sala.`;
    });
    events.addEventListener('left', event => {
      const participant = JSON.parse(event.data);
      const name = state.names.get(participant.id) || 'Um participante';
      removePeer(participant.id);
      $('#call-status').textContent = `${name} saiu da sala.`;
    });
    events.addEventListener('signal', event => handleSignal(JSON.parse(event.data)).catch(error => toast(`Erro de conexão: ${error.message}`)));
    events.addEventListener('cancelled', () => { leaveRoom(); toast('A aula foi cancelada e a sala foi encerrada.'); refresh().catch(error => toast(error.message)); });
    events.addEventListener('room-updated', () => { leaveRoom(); toast('A aula foi atualizada. Entre novamente se ainda tiver acesso.'); refresh().catch(error => toast(error.message)); });
    events.addEventListener('session-ended', () => { resetSession(); toast('Sua sessão foi encerrada.'); });
    events.onerror = () => { leaveRoom(); toast('Conexão com a sala perdida ou sala cheia. Tente entrar novamente.'); };
    $('#prejoin').classList.add('hidden');
    $('#call').classList.remove('hidden');
  } catch (error) {
    if (attempt === state.joinAttempt) {
      leaveRoom();
      toast(`Não foi possível acessar câmera e microfone: ${error.message}`);
    }
  } finally { button.disabled = false; }
}
function leaveRoom() {
  stopMetronome();
  stopTuner();
  state.joinAttempt++;
  if (state.events) { state.events.close(); state.events = null; }
  for (const id of [...state.peers.keys()]) removePeer(id);
  state.names.clear();
  if (state.screenTrack) { state.screenTrack.onended = null; state.screenTrack.stop(); state.screenTrack = null; }
  document.getElementById('screen-local')?.remove();
  if (state.stream) { state.stream.getTracks().forEach(track => track.stop()); state.stream = null; }
  $('#local-video').srcObject = null;
  $('#prejoin').classList.remove('hidden');
  $('#call').classList.add('hidden');
  $('#toggle-mic').classList.remove('off');
  $('#toggle-camera').classList.remove('off');
  $('#toggle-mic').setAttribute('aria-pressed', 'false');
  $('#toggle-camera').setAttribute('aria-pressed', 'false');
  $('#share-screen').classList.remove('off');
  $('#share-screen').setAttribute('aria-pressed', 'false');
  $('#share-screen span').textContent = 'Compartilhar partitura ou tela';
}
$('#join-room').addEventListener('click', joinRoom);
$('#leave-room').addEventListener('click', leaveRoom);
$('#list-microphones').addEventListener('click', async () => {
  try {
    if (!navigator.mediaDevices?.enumerateDevices) throw new Error('Seleção de microfone indisponível neste navegador.');
    const devices = await navigator.mediaDevices.enumerateDevices();
    const select = $('#microphone');
    const selected = select.value;
    select.replaceChildren(new Option('Microfone padrão', ''));
    devices.filter(item => item.kind === 'audioinput').forEach((item, index) => select.add(new Option(item.label || `Microfone ${index + 1}`, item.deviceId)));
    if ([...select.options].some(option => option.value === selected)) select.value = selected;
    toast('Microfones atualizados. Os nomes podem exigir permissão do navegador.');
  } catch (error) { toast(error.message); }
});

let metronomeContext;
let metronomeTimer;
function stopMetronome() {
  clearTimeout(metronomeTimer);
  metronomeTimer = null;
  if (metronomeContext) { metronomeContext.close().catch(error => console.error(error)); metronomeContext = null; }
  $('#metronome').textContent = '▶ Metrônomo';
  $('#metronome').setAttribute('aria-pressed', 'false');
}
$('#metronome').addEventListener('click', async () => {
  if (metronomeContext) { stopMetronome(); return; }
  const tempo = Number($('#tempo').value);
  if (!Number.isFinite(tempo) || tempo < 40 || tempo > 240) { toast('Informe um andamento entre 40 e 240 BPM.'); return; }
  try {
    metronomeContext = new AudioContext();
    await metronomeContext.resume();
    $('#metronome').textContent = '■ Parar metrônomo';
    $('#metronome').setAttribute('aria-pressed', 'true');
    const tick = () => {
      if (!metronomeContext) return;
      const bpm = Number($('#tempo').value);
      if (!Number.isFinite(bpm) || bpm < 40 || bpm > 240) { stopMetronome(); toast('Informe um andamento entre 40 e 240 BPM.'); return; }
      const oscillator = metronomeContext.createOscillator();
      const gain = metronomeContext.createGain();
      oscillator.frequency.value = 1000;
      gain.gain.setValueAtTime(0.12, metronomeContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, metronomeContext.currentTime + 0.06);
      oscillator.connect(gain).connect(metronomeContext.destination);
      oscillator.start();
      oscillator.stop(metronomeContext.currentTime + 0.06);
      metronomeTimer = setTimeout(tick, 60000 / bpm);
    };
    tick();
  } catch (error) { stopMetronome(); toast(`Não foi possível iniciar o metrônomo: ${error.message}`); }
});

let tunerContext;
let tunerTimer;
function stopTuner() {
  clearInterval(tunerTimer);
  tunerTimer = null;
  if (tunerContext) { tunerContext.close().catch(error => console.error(error)); tunerContext = null; }
  $('#tuner').textContent = '♫ Afinador';
  $('#tuner').setAttribute('aria-pressed', 'false');
  $('#tuner-result').textContent = '';
}
function detectPitch(samples, sampleRate) {
  const size = samples.length;
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  if (Math.sqrt(energy / size) < 0.015) return null;
  const minLag = Math.floor(sampleRate / 1000);
  const maxLag = Math.min(Math.floor(sampleRate / 65), Math.floor(size / 2));
  let bestLag = 0;
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let correlation = 0;
    let left = 0;
    let right = 0;
    for (let i = 0; i < size - lag; i++) {
      correlation += samples[i] * samples[i + lag];
      left += samples[i] * samples[i];
      right += samples[i + lag] * samples[i + lag];
    }
    const score = correlation / Math.sqrt(left * right || 1);
    if (score > best) { best = score; bestLag = lag; }
    if (best > 0.9 && score < best - 0.01) break;
  }
  return best > 0.8 ? sampleRate / bestLag : null;
}
$('#tuner').addEventListener('click', async () => {
  if (tunerContext) { stopTuner(); return; }
  if (!state.stream?.getAudioTracks().length) { toast('Entre na sala para usar o afinador.'); return; }
  try {
    tunerContext = new AudioContext();
    await tunerContext.resume();
    const analyser = tunerContext.createAnalyser();
    analyser.fftSize = 2048;
    tunerContext.createMediaStreamSource(state.stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    $('#tuner').textContent = '■ Parar afinador';
    $('#tuner').setAttribute('aria-pressed', 'true');
    tunerTimer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const hz = detectPitch(samples, tunerContext.sampleRate);
      if (!hz) { $('#tuner-result').textContent = 'Toque uma nota próxima ao microfone.'; return; }
      const midi = Math.round(69 + 12 * Math.log2(hz / 440));
      const note = ['Dó', 'Dó♯', 'Ré', 'Ré♯', 'Mi', 'Fá', 'Fá♯', 'Sol', 'Sol♯', 'Lá', 'Lá♯', 'Si'][((midi % 12) + 12) % 12];
      const cents = Math.round(1200 * Math.log2(hz / (440 * 2 ** ((midi - 69) / 12))));
      $('#tuner-result').textContent = `${note}${Math.floor(midi / 12) - 1} · ${hz.toFixed(1)} Hz · ${cents > 0 ? '+' : ''}${cents} cents`;
    }, 250);
  } catch (error) { stopTuner(); toast(`Não foi possível iniciar o afinador: ${error.message}`); }
});
for (const [selector, kind] of [['#toggle-mic', 'audio'], ['#toggle-camera', 'video']]) {
  $(selector).addEventListener('click', () => {
    const track = state.stream?.getTracks().find(item => item.kind === kind);
    if (!track) return;
    track.enabled = !track.enabled;
    $(selector).classList.toggle('off', !track.enabled);
    $(selector).setAttribute('aria-pressed', String(!track.enabled));
  });
}
async function updateScreenPeers(track) {
  await Promise.all([...state.peers].map(async ([id, peer]) => {
    if (!peer.screenTransceiver) return;
    await peer.screenTransceiver.sender.replaceTrack(track);
    await signal(id, 'screen', { active: Boolean(track) });
  }));
}
async function stopScreenShare() {
  if (!state.screenTrack) return;
  const track = state.screenTrack;
  state.screenTrack = null;
  track.onended = null;
  track.stop();
  document.getElementById('screen-local')?.remove();
  $('#share-screen').classList.remove('off');
  $('#share-screen').setAttribute('aria-pressed', 'false');
  $('#share-screen span').textContent = 'Compartilhar partitura ou tela';
  if (state.stream) await updateScreenPeers(null);
}
$('#share-screen').addEventListener('click', async () => {
  try {
    if (state.screenTrack) { await stopScreenShare(); return; }
    if (!navigator.mediaDevices.getDisplayMedia) throw new Error('Compartilhamento de tela indisponível neste navegador.');
    const currentStream = state.stream;
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    if (!currentStream || state.stream !== currentStream) { screen.getTracks().forEach(track => track.stop()); return; }
    state.screenTrack = screen.getVideoTracks()[0];
    state.screenTrack.onended = () => stopScreenShare().catch(error => toast(error.message));
    $('#share-screen').classList.add('off');
    $('#share-screen').setAttribute('aria-pressed', 'true');
    $('#share-screen span').textContent = 'Parar compartilhamento';
    createTile('screen-local', 'Sua tela compartilhada', screen, true, true);
    await updateScreenPeers(state.screenTrack);
  } catch (error) {
    if (state.screenTrack) {
      try { await stopScreenShare(); } catch (stopError) { toast(`Erro ao encerrar compartilhamento: ${stopError.message}`); }
    }
    toast(`Não foi possível compartilhar a tela: ${error.message}`);
  }
});
window.addEventListener('beforeunload', leaveRoom);
async function initialize() {
  const invite = location.hash.match(/^#convite\/([A-Za-z0-9_-]{43})$/);
  if (invite) {
    state.inviteToken = invite[1];
    history.replaceState(null, '', location.pathname);
    $('#login-form').classList.add('hidden');
    $('#activate-form').classList.remove('hidden');
    return;
  }
  try { await enterSession(await api('/api/session')); }
  catch (error) {
    if (error.status !== 401) $('#login-form .form-error').textContent = `Não foi possível iniciar: ${error.message}`;
  }
}
initialize();
