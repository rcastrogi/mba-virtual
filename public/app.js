const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const basePath = location.pathname.replace(/\/$/, '');
const state = { user: null, csrf: null, inviteToken: null, recoveryToken: null, modalities: [], branches: [], students: [], minorsWithoutGuardians: [], waitlist: [], notices: [], teachers: [], teacherProfiles: [], lessons: [], materials: [], studies: [], evaluations: [], bands: [], spaces: [], bookings: [], spaceSchedule: [], iceServers: [], room: null, stream: null, events: null, peers: new Map(), names: new Map(), clientId: null, screenTrack: null, joinAttempt: 0 };
for (const slot of $$('.personal-slot')) slot.append($('#personal-template').content.cloneNode(true));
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
let financeVersion = 0;
let financeBusy = false;
let financialSettingsVersion = 0;
let reminderVersion = 0;
let privacyVersion = 0;
let privacyLoadVersion = 0;
const sessionChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('music-beat-session') : null;
if (sessionChannel) sessionChannel.onmessage = event => {
  if (event.data === 'logout' && state.user) { resetSession(); toast('Sua sessão foi encerrada em outra aba.'); }
  if (event.data === 'login' && state.user) { resetSession(); toast('Um novo acesso encerrou esta sessão.'); }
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
function showConflictWarnings(result) {
  const warnings = result.conflictWarnings;
  if (!warnings) return;
  const messages = [];
  if (warnings.studentConflict) messages.push('Aluno ou integrante possui outro compromisso no mesmo horário.');
  if (warnings.teacherConflict) messages.push('Professor possui outro compromisso no mesmo horário.');
  if (warnings.unknownParticipants) messages.push('Há ensaios antigos sem lista de integrantes; não foi possível verificar todos os conflitos.');
  if (messages.length) window.alert(`A operação foi realizada, mas requer atenção:\n\n${messages.join('\n')}\n\nRevise a agenda e remarque se necessário.`);
}
const navigation = $('#primary-navigation');
const mobileMenuToggle = $('.mobile-menu-toggle');
function closeMobileMenu() {
  const restoreFocus = navigation.contains(document.activeElement);
  navigation.classList.remove('navigation-open');
  mobileMenuToggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus && window.matchMedia('(max-width: 720px)').matches) mobileMenuToggle.focus();
}
mobileMenuToggle.addEventListener('click', () => {
  const open = navigation.classList.toggle('navigation-open');
  mobileMenuToggle.setAttribute('aria-expanded', String(open));
});
$$('.nav-group').forEach(group => group.addEventListener('toggle', () => {
  if (group.open) $$('.nav-group').forEach(other => { if (other !== group) other.open = false; });
}));
function showView(view) {
  if (view !== 'room') leaveRoom();
  if (view !== 'reminders') clearReminders();
  if (view !== 'privacy') clearPrivacy();
  if (view !== 'finance') clearFinance();
  else if (!$('#finance-access').elements.month.value) $('#finance-access').elements.month.value = financeToday().slice(0, 7);
  if (view !== 'settings') clearFinancialSettings();
  $$('.view').forEach(element => element.classList.add('hidden'));
  $(`#${view}-view`).classList.remove('hidden');
  const navView = view === 'room' ? 'lessons' : view;
  const activeLink = $$('.nav-link').find(element => element.dataset.view === navView);
  $$('.nav-link').forEach(element => {
    const active = element === activeLink;
    element.classList.toggle('active', active);
    if (active) element.setAttribute('aria-current', 'page');
    else element.removeAttribute('aria-current');
  });
  const activeGroup = activeLink?.closest('.nav-group');
  $$('.nav-group').forEach(group => group.classList.toggle('has-active', group === activeGroup));
  if (activeGroup) activeGroup.open = true;
  else $$('.nav-group').forEach(group => { group.open = false; });
  if (window.matchMedia('(max-width: 720px)').matches) closeMobileMenu();
  const learningLabel = state.user.role === 'admin' ? 'MATERIAIS, ATIVIDADES E BANDAS' : 'MATERIAIS E ATIVIDADES';
  $('#breadcrumb').textContent = { dashboard: 'VISÃO GERAL', lessons: 'MINHAS AULAS', reminders: 'LEMBRETES MANUAIS', students: 'ALUNOS', reports: 'ACOMPANHAMENTO', spaces: 'SALAS E ESTÚDIOS', modalities: 'MODALIDADES', branches: 'FILIAIS', teachers: 'PROFESSORES', finance: 'FINANCEIRO', settings: 'CONFIGURAÇÕES', learning: learningLabel, notices: 'AVISOS', accounts: 'CONTAS E CONVITES', audit: 'AUDITORIA', privacy: 'PRIVACIDADE', room: 'SALA VIRTUAL' }[view];
  if (view !== 'accounts') clearRecoveryLink();
  if (view === 'accounts') loadAccounts().catch(error => toast(error.message));
  if (view === 'teachers') loadTeachers().catch(error => toast(error.message));
  if (view === 'audit') loadAudit().catch(error => toast(error.message));
  if (view === 'reminders') loadReminders();
  if (view === 'privacy') {
    const students = ['student', 'guardian'].includes(state.user.role) ? state.students.filter(student => state.user.studentIds.includes(student.id)) : [];
    setFilterOptions($('#privacy-form').elements.studentId, 'Minha conta', students.map(student => [student.id, student.name]));
    loadPrivacy();
  }
  if (view !== 'room' && location.hash) history.replaceState(null, '', location.pathname);
  window.scrollTo(0, 0);
}
function studentName(id) {
  return state.students.find(student => student.id === id)?.name || 'Aluno não encontrado';
}
function branchName(id) {
  return state.branches.find(branch => branch.id === id)?.name || 'Sem filial';
}
function sortedLessons() {
  return [...state.lessons].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
}
function replacementStatus(lesson) {
  const visited = new Set([lesson.id]);
  const queue = [lesson.id];
  const replacements = [];
  while (queue.length) {
    const id = queue.shift();
    for (const item of state.lessons) {
      if (item.replacementForId !== id || visited.has(item.id)) continue;
      visited.add(item.id);
      queue.push(item.id);
      if (item.status !== 'cancelled') replacements.push(item);
    }
  }
  if (replacements.some(item => item.report?.outcome === 'held')) return 'Concluída';
  return replacements.some(item => !item.report) ? 'Agendada' : 'Pendente';
}
function pendingReplacementLessons(lessons) {
  const byId = new Map(lessons.map(item => [item.id, item]));
  return lessons.filter(item => {
    if (item.status !== 'cancelled') return false;
    const visited = new Set([item.id]);
    let parent = byId.get(item.replacementForId);
    while (parent && !visited.has(parent.id)) {
      if (parent.status === 'cancelled') return false;
      visited.add(parent.id);
      parent = byId.get(parent.replacementForId);
    }
    return true;
  });
}
function renderDashboardSummary(lessons) {
  const today = localDateKey(Date.now());
  const events = [
    ...lessons.filter(item => item.status !== 'cancelled').map(item => ({ ...item, label: item.title })),
    ...state.bookings.filter(item => item.status !== 'cancelled').map(item => ({ ...item, label: `Ensaio · ${item.bandTitle}` }))
  ].filter(item => localDateKey(item.startsAt) === today).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const participant = ['student', 'guardian'].includes(state.user.role);
  const pending = state.user.role === 'admin'
    ? `${state.waitlist.filter(item => item.status === 'waiting').length} interesse(s) na lista de espera · ${pendingReplacementLessons(lessons).filter(item => replacementStatus(item) === 'Pendente').length} reposição(ões) pendente(s).`
    : state.user.role === 'teacher'
      ? `${lessons.filter(item => item.status !== 'cancelled' && !item.report && Date.parse(item.startsAt) <= Date.now()).length} aula(s) aguardando relatório.`
      : `${state.notices.filter(item => !item.read).length} aviso(s) não marcado(s) como lido(s).`;
  $('#dashboard-summary').innerHTML = `<p>${escapeHtml(pending)}</p>` + (events.map(item =>
    `<div class="learning-item"><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(timeFormat.format(new Date(item.startsAt)))} · ${item.duration} min</small></div>`
  ).join('') || '<p class="empty-state">Nenhuma aula ou ensaio hoje.</p>');
  $('#participant-progress-panel').classList.toggle('hidden', !participant);
  const reports = participant ? lessons.filter(item => item.attendanceSummary) : [];
  $('#participant-progress').innerHTML = reports.map(item =>
    `<div class="learning-item"><strong>${escapeHtml(studentName(item.studentId))} · ${escapeHtml(item.title)}</strong><small>${escapeHtml(dateTimeFormat.format(new Date(item.startsAt)))} · ${item.attendanceSummary.outcome === 'held' ? 'Realizada' : 'Não realizada'} · ${item.attendanceSummary.attendance === 'present' ? 'Presente' : 'Ausente'}</small></div>`
  ).join('') || '<p class="empty-state">Nenhuma frequência registrada.</p>';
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
  const replacementButton = state.user.role === 'admin' ? `<button class="button button-outline" data-replacement="${escapeHtml(lesson.id)}">Agendar reposição</button>` : '';
  const physical = lesson.mode === 'in_person';
  const location = `${physical ? `Presencial · ${escapeHtml(lesson.spaceName || 'Espaço não encontrado')}` : 'Virtual'}${lesson.branchId ? ` · ${escapeHtml(branchName(lesson.branchId))}` : ''}`;
  const roomButtons = physical ? '' : `<button class="button button-outline" data-invite="${escapeHtml(lesson.id)}">Copiar link</button><button class="button button-dark" data-room="${escapeHtml(lesson.id)}">Entrar na sala ↗</button>`;
  return `<div class="lesson-row"><div class="date-box"><strong>${escapeHtml(day)}</strong><small>${escapeHtml(month)}</small></div><div class="row-info"><strong>${escapeHtml(lesson.title)}${lesson.replacementForId ? ' · Reposição' : ''}${cancelled ? ' · Cancelada' : lesson.report ? ' · Registrada' : ''}</strong><small>${escapeHtml(studentName(lesson.studentId))} · ${escapeHtml(lesson.teacher)}${lesson.course ? ` · ${escapeHtml(lesson.course)}` : ''}<br>${escapeHtml(timeFormat.format(date))} · ${lesson.duration} min · ${location}</small></div><div class="row-actions">${cancelled ? '' : `${teacherButton}${manageButtons}${reportButton}${roomButtons}`}${replacementButton}</div></div>`;
}
function render() {
  const lessons = sortedLessons();
  const future = lessons.filter(lesson => lesson.status !== 'cancelled' && new Date(lesson.startsAt).getTime() + lesson.duration * 60000 >= Date.now());
  $('#stat-lessons').textContent = future.length;
  $('#stat-students').textContent = state.students.length;
  const empty = '<div class="empty-state"><strong>Ainda não há aulas por aqui.</strong>Agende uma aula para começar a fazer som.</div>';
  $('#dashboard-lessons').innerHTML = future.length ? future.slice(0, 3).map(lessonRow).join('') : empty;
  $('#lessons-list').innerHTML = lessons.length ? lessons.map(lessonRow).join('') : empty;
  renderDashboardSummary(lessons);
  $('#replacement-list').innerHTML = state.user.role === 'admin' ? pendingReplacementLessons(lessons).map(item =>
    `<div class="student-row"><div class="row-info"><strong>${escapeHtml(studentName(item.studentId))} · ${escapeHtml(item.title)}</strong><small>${escapeHtml(dateTimeFormat.format(new Date(item.startsAt)))} · ${replacementStatus(item)}</small></div><button class="button button-outline" data-replacement="${escapeHtml(item.id)}">Agendar reposição</button></div>`
  ).join('') || '<p class="empty-state">Nenhuma aula cancelada.</p>' : '';
  $('#students-list').innerHTML = state.students.length ? state.students.map(student => `<div class="student-row"><div class="student-avatar">${escapeHtml(student.name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase())}</div><div class="row-info"><strong>${escapeHtml(student.name)}</strong><small>${escapeHtml(student.instruments.join(', '))} · ${escapeHtml(student.email)} · ${escapeHtml(branchName(student.branchId))}</small>${state.minorsWithoutGuardians.includes(student.id) ? '<small>⚠ Menor sem conta ativa de responsável vinculada.</small>' : ''}</div>${state.user.role === 'admin' ? `<button class="button button-outline" data-edit-student="${escapeHtml(student.id)}">Editar cadastro</button>` : ''}</div>`).join('') : '<div class="empty-state">Nenhum aluno cadastrado.</div>';
  $('#branches-list').innerHTML = state.branches.map(branch => `<div class="student-row"><div class="row-info"><strong>${escapeHtml(branch.name)}</strong></div><button class="button button-outline" data-edit-branch="${escapeHtml(branch.id)}">Editar</button></div>`).join('');
  const branches = state.branches.map(branch => [branch.id, branch.name]);
  for (const select of $$('select[name="branchId"]')) setFilterOptions(select, 'Selecione uma filial', branches);
  $('#modalities-list').innerHTML = state.modalities.map(name => `<div class="student-row"><div class="row-info"><strong>${escapeHtml(name)}</strong></div><button class="button button-outline" data-edit-modality="${escapeHtml(name)}">Editar</button></div>`).join('');
  const options = '<option value="">Selecione um aluno</option>' + state.students.map(student => `<option value="${escapeHtml(student.id)}">${escapeHtml(student.name)}</option>`).join('');
  for (const select of $$('#lesson-form select[name="studentId"], #waitlist-form select[name="studentId"], #material-form select[name="studentId"], #study-form select[name="studentId"]')) select.innerHTML = options;
  $('#notice-form select[name="studentId"]').innerHTML = options;
  $('#tuition-form select[name="studentId"]').innerHTML = options;
  updateCourseOptions();
  updateMaterialLessonOptions();
  updateStudyCourseOptions();
  const teacherOptions = '<option value="">Selecione um professor</option>' + state.teachers.map(teacher => `<option value="${escapeHtml(teacher.id)}">${escapeHtml(teacher.name)}</option>`).join('');
  $('#lesson-form select[name="teacherId"]').innerHTML = teacherOptions;
  $('#waitlist-form select[name="teacherId"]').innerHTML = teacherOptions;
  $('#teacher-form select[name="teacherId"]').innerHTML = teacherOptions;
  if (state.user.role === 'teacher') $('#lesson-form select[name="teacherId"]').value = state.user.id;
  $('#invitation-form select[name="studentIds"]').innerHTML = state.students.map(student => `<option value="${escapeHtml(student.id)}">${escapeHtml(student.name)}</option>`).join('');
  updateReminder();
  $('#materials-list').innerHTML = state.materials.length ? state.materials.map(item => `<div class="learning-item"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(studentName(item.studentId))}</small><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">Abrir material ↗</a></div>`).join('') : '<p class="empty-state">Nenhum material adicionado.</p>';
  const kinds = { atividade: 'Atividade', meta: 'Meta', feedback: 'Feedback', desafio: 'Desafio', pratica: 'Registro de prática' };
  $('#studies-list').innerHTML = state.studies.length ? state.studies.map(item => `<div class="learning-item"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(studentName(item.studentId))} · ${escapeHtml(kinds[item.kind] || 'Atividade')} · ${item.completed ? 'Concluída' : 'Em andamento'}</small><p>${escapeHtml(item.details)}</p>${state.user.role !== 'guardian' ? `<button class="text-button" data-study="${escapeHtml(item.id)}" data-completed="${!item.completed}">${item.completed ? 'Reabrir atividade' : 'Marcar como concluída'}</button>` : ''}</div>`).join('') : '<p class="empty-state">Nenhuma atividade adicionada.</p>';
  $('#bands-list').innerHTML = state.user.role === 'admin' && state.bands.length ? state.bands.map(item => `<div class="learning-item"><strong>${escapeHtml(item.title)}</strong><small>Alunos vinculados: ${escapeHtml(item.studentIds?.map(studentName).join(', ') || 'Nenhum; revise o cadastro')}${item.members ? `<br>Texto anterior (histórico): ${escapeHtml(item.members)}` : ''}</small><p>Repertório: ${escapeHtml(item.repertoire)}</p>${item.rehearsalAt ? `<small>Data antiga de ensaio (não reserva estúdio): ${escapeHtml(dateTimeFormat.format(new Date(item.rehearsalAt)))}</small>` : ''}<button class="button button-outline" data-edit-band="${escapeHtml(item.id)}">Editar banda</button></div>`).join('') : '<p class="empty-state">Nenhuma banda cadastrada.</p>';
  if (['admin', 'teacher'].includes(state.user.role)) {
    renderTracking();
    renderSpaces();
  }
  const participant = ['student', 'guardian'].includes(state.user.role);
  $('#participant-bookings-panel').classList.toggle('hidden', !participant);
  $('#participant-bookings-list').innerHTML = participant ? state.bookings.map(item =>
    `<article class="tracking-report"><strong>${escapeHtml(item.bandTitle)}${item.status === 'cancelled' ? ' · Cancelado' : ''}</strong><small>${escapeHtml(item.spaceName)} · ${escapeHtml(branchName(item.branchId))} · ${escapeHtml(dateTimeFormat.format(new Date(item.startsAt)))}</small>${rehearsalReportMarkup(item)}</article>`
  ).join('') || '<p class="empty-state">Nenhum ensaio disponível.</p>' : '';
  renderCalendar();
  if (state.user.role === 'admin') renderWaitlist();
  renderNotices();
}
function rehearsalReportMarkup(item) {
  if (!item.rehearsalReport) return '';
  return `<p><b>Repertório:</b> ${escapeHtml(item.rehearsalReport.repertoire)}</p><p><b>Presença:</b> ${item.rehearsalReport.attendance.map(entry =>
    `${escapeHtml(item.participantNames?.[entry.studentId] || 'Aluno não encontrado')}: ${entry.status === 'present' ? 'presente' : 'ausente'}`).join(' · ')}</p>`;
}
function renderSpaces() {
  const spaceName = id => state.spaces.find(space => space.id === id)?.name || 'Espaço não encontrado';
  const bandName = id => state.bands.find(band => band.id === id)?.title || 'Banda não encontrada';
  $('#spaces-list').innerHTML = state.spaces.map(space => `<div class="student-row"><div class="row-info"><strong>${escapeHtml(space.name)}</strong><small>${escapeHtml(branchName(space.branchId))} · ${space.type === 'studio' ? 'Estúdio' : 'Sala'} · ${space.active ? 'Ativo' : 'Inativo'} · ${escapeHtml(space.modalities.join(', '))}${space.equipment ? `<br>Equipamentos: ${escapeHtml(space.equipment)}` : ''}</small></div>${state.user.role === 'admin' ? `<button class="button button-outline" data-edit-space="${escapeHtml(space.id)}">Editar</button>` : ''}</div>`).join('') || '<p class="empty-state">Nenhum espaço cadastrado.</p>';
  const schedule = state.spaceSchedule.filter(item => Date.parse(item.startsAt) + item.duration * 60000 >= Date.now()).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  $('#space-schedule').innerHTML = schedule.map(item => `<div class="learning-item"><strong>${escapeHtml(spaceName(item.spaceId))} · ${escapeHtml(branchName(item.branchId))}</strong><small>${escapeHtml(dateTimeFormat.format(new Date(item.startsAt)))} · ${item.duration} min · Ocupado</small></div>`).join('') || '<p class="empty-state">Nenhum espaço ocupado em horários futuros.</p>';
  $('#bookings-list').innerHTML = [...state.bookings].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)).map(item => {
    const manage = state.user.role === 'admin' || item.createdBy === state.user.id;
    const report = state.user.role === 'admin' || item.teacherId === state.user.id;
    const actions = item.status === 'cancelled' ? '' : [
      manage && !item.hasRehearsalReport ? `<button class="button button-outline" data-booking-teacher="${escapeHtml(item.id)}">Professor</button><button class="button button-outline" data-reschedule-booking="${escapeHtml(item.id)}">Remarcar</button><button class="button button-outline" data-cancel-booking="${escapeHtml(item.id)}">Cancelar</button>` : '',
      state.user.role === 'admin' && !item.studentIds ? `<button class="button button-outline" data-booking-participants="${escapeHtml(item.id)}">Fixar integrantes</button>` : '',
      report && item.studentIds ? `<button class="button button-outline" data-rehearsal-report="${escapeHtml(item.id)}"${Date.parse(item.startsAt) > Date.now() ? ' disabled' : ''}>${item.rehearsalReport ? 'Editar registro' : 'Registrar ensaio'}</button>` : ''
    ].join('');
    return `<div class="student-row"><div class="row-info"><strong>${escapeHtml(bandName(item.bandId))}${item.status === 'cancelled' ? ' · Cancelado' : ''}</strong><small>${escapeHtml(spaceName(item.spaceId))} · ${escapeHtml(branchName(item.branchId))} · ${escapeHtml(dateTimeFormat.format(new Date(item.startsAt)))} · ${item.duration} min${item.teacherId ? ` · Professor: ${escapeHtml(state.teachers.find(teacher => teacher.id === item.teacherId)?.name || 'indisponível')}` : ''}</small>${rehearsalReportMarkup(item)}</div><div class="row-actions">${actions}</div></div>`;
  }).join('') || '<p class="empty-state">Nenhuma reserva de ensaio.</p>';
  setFilterOptions($('#booking-form').elements.bandId, 'Selecione uma banda', state.bands.map(band => [band.id, band.title]));
  setFilterOptions($('#booking-form').elements.teacherId, 'Sem professor responsável', state.teachers.map(teacher => [teacher.id, teacher.name]));
  updateBookingSpaceOptions();
  updateLessonSpaceOptions();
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
function renderCalendar() {
  const form = $('#calendar-filters');
  if (!form.elements.date.value) form.elements.date.value = localDateKey(new Date());
  setFilterOptions(form.elements.branch, 'Todas as filiais', state.branches.map(branch => [branch.id, branch.name]));
  const teachers = new Map(state.lessons.filter(item => item.teacherId).map(item => [item.teacherId, item.teacher]));
  for (const teacher of state.teachers) teachers.set(teacher.id, teacher.name);
  setFilterOptions(form.elements.teacher, 'Todos os professores', [...teachers.entries()]);
  setFilterOptions(form.elements.course, 'Todas as modalidades', state.modalities.map(name => [name, name]));
  const spaces = new Map(state.lessons.filter(item => item.spaceId).map(item => [item.spaceId, item.spaceName]));
  for (const space of state.spaces) spaces.set(space.id, space.name);
  for (const booking of state.bookings) spaces.set(booking.spaceId, booking.spaceName);
  setFilterOptions(form.elements.space, 'Todos os espaços', [...spaces.entries()]);
  const { date, branch, teacher, course, space, mode } = Object.fromEntries(new FormData(form));
  const start = new Date(`${date}T00:00:00`);
  if (!Number.isFinite(start.getTime())) { $('#weekly-calendar').textContent = 'Informe uma data válida.'; return; }
  start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  const lessons = state.lessons.filter(item => (!branch || item.branchId === branch) &&
    (!teacher || item.teacherId === teacher) && (!course || item.course === course) &&
    (!space || item.spaceId === space) && (!mode || (item.mode || 'virtual') === mode));
  const bookings = state.bookings.filter(item => item.status !== 'cancelled' && (!teacher || item.teacherId === teacher) && !course &&
    (!branch || item.branchId === branch) && (!space || item.spaceId === space) && mode !== 'virtual');
  const dayFormat = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    const next = new Date(day);
    next.setDate(day.getDate() + 1);
    const inDay = item => Date.parse(item.startsAt) < next.getTime() &&
      Date.parse(item.startsAt) + item.duration * 60000 > day.getTime();
    const events = [
      ...lessons.filter(inDay).map(item => ({ ...item, label: `${item.title}${item.replacementForId ? ' · Reposição' : ''}${item.status === 'cancelled' ? ' · Cancelada' : ''}`, detail: `${studentName(item.studentId)} · ${item.teacher} · ${item.mode === 'in_person' ? item.spaceName : 'Virtual'}${item.branchId ? ` · ${branchName(item.branchId)}` : ''} · ${item.duration} min` })),
      ...bookings.filter(inDay).map(item => ({ ...item, label: 'Ensaio', detail: `${item.bandTitle} · ${spaces.get(item.spaceId) || 'Espaço não encontrado'} · ${branchName(item.branchId)} · ${item.duration} min` }))
    ].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
    return `<section class="calendar-day"><h3>${escapeHtml(dayFormat.format(day))}</h3>${events.map(item =>
      `<div class="calendar-event"><strong>${escapeHtml(timeFormat.format(new Date(item.startsAt)))}${Date.parse(item.startsAt) < day.getTime() ? ' (dia anterior)' : ''} · ${escapeHtml(item.label)}</strong><small>${escapeHtml(item.detail)}</small></div>`
    ).join('') || '<small class="calendar-empty">Sem eventos</small>'}</section>`;
  });
  $('#weekly-calendar').innerHTML = days.join('');
}
$('#calendar-filters').addEventListener('change', renderCalendar);
$('#calendar-filters').addEventListener('submit', event => event.preventDefault());
function moveCalendarWeek(days) {
  const field = $('#calendar-filters').elements.date;
  const date = new Date(`${field.value}T12:00:00`);
  if (!Number.isFinite(date.getTime())) return;
  date.setDate(date.getDate() + days);
  field.value = localDateKey(date);
  renderCalendar();
}
$('#calendar-previous').addEventListener('click', () => moveCalendarWeek(-7));
$('#calendar-next').addEventListener('click', () => moveCalendarWeek(7));
$('#calendar-today').addEventListener('click', () => { $('#calendar-filters').elements.date.value = localDateKey(new Date()); renderCalendar(); });
function renderWaitlist() {
  const statuses = { waiting: 'Aguardando', scheduled: 'Agendada', cancelled: 'Cancelada' };
  $('#waitlist-list').innerHTML = state.waitlist.map(item => `<div class="student-row"><div class="row-info"><strong>${escapeHtml(studentName(item.studentId))} · ${escapeHtml(item.course)}</strong><small>${escapeHtml(item.branchId ? branchName(item.branchId) : 'Qualquer filial')} · ${escapeHtml(item.teacherId ? state.teachers.find(teacher => teacher.id === item.teacherId)?.name || 'Professor indisponível' : 'Qualquer professor')} · ${escapeHtml(statuses[item.status] || item.status)} · ${escapeHtml(dateTimeFormat.format(new Date(item.createdAt)))}${item.notes ? `<br>${escapeHtml(item.notes)}` : ''}</small></div>${item.status === 'waiting' ? `<div class="row-actions"><button class="button button-outline" data-waitlist-schedule="${escapeHtml(item.id)}">Agendar</button><button class="button button-outline" data-waitlist-cancel="${escapeHtml(item.id)}">Cancelar interesse</button></div>` : ''}</div>`).join('') || '<p class="empty-state">Nenhum interesse cadastrado.</p>';
}
function renderNotices() {
  const admin = state.user.role === 'admin';
  const unread = admin ? 0 : state.notices.filter(notice => !notice.read).length;
  $('#notice-unread').textContent = unread ? `· ${unread} não ${unread === 1 ? 'lido' : 'lidos'}` : '';
  $('#notice-reminder').classList.toggle('hidden', !unread);
  $('#notice-reminder-text').textContent = unread ? `Você tem ${unread} ${unread === 1 ? 'aviso não lido' : 'avisos não lidos'}.` : '';
  $('#notices-list').innerHTML = [...state.notices].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map(notice => {
    const audience = admin && notice.audience === 'all' ? `Todos os alunos do envio (${notice.studentIds.length})` : notice.studentIds.map(studentName).join(', ');
    const status = admin ? (notice.status === 'revoked' ? 'Cancelado' : 'Publicado') : (notice.read ? 'Lido' : 'Não lido');
    const action = admin && notice.status === 'published' ? `<button class="button button-outline" data-revoke-notice="${escapeHtml(notice.id)}">Cancelar aviso</button>` :
      !admin && !notice.read ? `<button class="button button-outline" data-read-notice="${escapeHtml(notice.id)}">Marcar como lido</button>` : '';
    return `<article class="learning-item notice-item"><strong>${escapeHtml(notice.title)}</strong><small>${escapeHtml(dateTimeFormat.format(new Date(notice.createdAt)))} · ${escapeHtml(status)} · ${escapeHtml(audience)}</small><p>${escapeHtml(notice.message)}</p>${action}</article>`;
  }).join('') || '<p class="empty-state">Nenhum aviso disponível.</p>';
}
$('#refresh-notices').addEventListener('click', () => refresh().then(() => toast('Avisos atualizados.')).catch(error => toast(error.message)));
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
    $('#tracking-evaluations').replaceChildren();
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
  const evaluations = state.evaluations.filter(item => (!from || item.date >= from) && (!to || item.date <= to) &&
    (!studentId || item.studentId === studentId) && (!selectedTeacher || item.teacherId === selectedTeacher) &&
    (!course || item.course === course));
  const fields = [['summary', 'Avaliação'], ['strengths', 'Pontos fortes'], ['difficulties', 'Dificuldades'], ['recommendations', 'Recomendações'], ['goals', 'Próximas metas']];
  $('#tracking-evaluations').innerHTML = evaluations.sort((a, b) => b.date.localeCompare(a.date)).map(item => {
    const teacher = state.teachers.find(person => person.id === item.teacherId)?.name ||
      state.lessons.find(lesson => lesson.teacherId === item.teacherId)?.teacher || 'Professor indisponível';
    return `<article class="tracking-report"><strong>${escapeHtml(studentName(item.studentId))} · ${escapeHtml(item.course)}</strong><small>${escapeHtml(teacher)} · ${escapeHtml(item.date.split('-').reverse().join('/'))}</small>${fields.filter(([key]) => item[key]).map(([key, label]) => `<p><b>${label}:</b> ${escapeHtml(item[key])}</p>`).join('')}<button class="text-button" data-edit-evaluation="${escapeHtml(item.id)}">Editar avaliação</button></article>`;
  }).join('') || '<p class="empty-state">Nenhuma avaliação para os filtros selecionados.</p>';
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
function clearReminders() {
  reminderVersion++;
  $('#reminders-list').replaceChildren();
  $('#reminders-error').textContent = '';
  $('#reminder-recipients').replaceChildren();
  $('#reminder-message').value = '';
  $('#reminder-warning').textContent = '';
  if ($('#reminder-dialog').open) $('#reminder-dialog').close();
}
function reminderEvents(data) {
  const now = Date.now();
  return [
    ...data.lessons.map(item => ({ kind: 'lesson', item })),
    ...data.bookings.map(item => ({ kind: 'booking', item }))
  ].filter(({ item }) => {
    const remaining = Date.parse(item.startsAt) - now;
    return Number.isFinite(remaining) && remaining > 0 && (item.status === 'cancelled' || remaining <= 24 * 60 * 60000);
  }).sort((a, b) => Date.parse(a.item.startsAt) - Date.parse(b.item.startsAt));
}
async function loadReminders() {
  const version = ++reminderVersion;
  const currentUser = state.user;
  $('#reminders-error').textContent = '';
  $('#reminders-list').textContent = 'Atualizando lista...';
  try {
    const data = await api('/api/data');
    if (version !== reminderVersion || state.user !== currentUser || currentUser?.role !== 'admin') return;
    $('#reminders-list').innerHTML = reminderEvents(data).map(({ kind, item }) => {
      const name = kind === 'lesson' ? item.title : data.bands.find(band => band.id === item.bandId)?.title || 'Banda não encontrada';
      return `<div class="student-row"><div class="row-info"><strong>${kind === 'lesson' ? 'Aula' : 'Ensaio'} · ${escapeHtml(name)}${item.status === 'cancelled' ? ' · Cancelado' : ''}</strong><small>${escapeHtml(dateTimeFormat.format(new Date(item.startsAt)))}</small></div><button class="button button-outline" data-reminder-kind="${kind}" data-reminder-id="${escapeHtml(item.id)}">Preparar mensagem</button></div>`;
    }).join('') || '<p class="empty-state">Nenhum lembrete ou cancelamento futuro nesta lista.</p>';
  } catch (error) {
    if (version === reminderVersion && state.user === currentUser) {
      $('#reminders-list').replaceChildren();
      $('#reminders-error').textContent = error.message;
    }
  }
}
$('#refresh-reminders').addEventListener('click', loadReminders);
async function openManualReminder(kind, id) {
  const version = reminderVersion;
  const currentUser = state.user;
  try {
    const [data, accounts] = await Promise.all([api('/api/data'), api('/api/users')]);
    if (version !== reminderVersion || state.user !== currentUser || currentUser?.role !== 'admin') return;
    const event = reminderEvents(data).find(entry => entry.kind === kind && entry.item.id === id);
    if (!event) throw new Error('O compromisso mudou ou não está mais na lista. Atualize os lembretes.');
    const { item } = event;
    const band = kind === 'booking' ? data.bands.find(entry => entry.id === item.bandId) : null;
    const ids = kind === 'lesson' ? [item.studentId] : item.studentIds || [];
    const recipients = [];
    const warnings = [];
    for (const studentId of ids) {
      const student = data.students.find(entry => entry.id === studentId);
      if (!student) { warnings.push('Aluno vinculado não encontrado.'); continue; }
      recipients.push({ role: 'Aluno', name: student.name, email: student.email });
      for (const account of accounts.filter(entry => entry.active && ['student', 'guardian'].includes(entry.role) && entry.studentIds.includes(studentId))) {
        recipients.push({ role: account.role === 'student' ? 'Aluno' : 'Responsável', name: account.name, email: account.email });
      }
      if (!accounts.some(entry => entry.active && entry.role === 'guardian' && entry.studentIds.includes(studentId))) warnings.push(`Nenhum responsável ativo vinculado a ${student.name}.`);
    }
    if (kind === 'booking' && !ids.length) warnings.push('Ensaio antigo sem lista fixada: confirme os integrantes antes de enviar.');
    const teacher = accounts.find(entry => entry.id === item.teacherId && entry.role === 'teacher' && entry.active);
    if (teacher) recipients.push({ role: 'Professor', name: teacher.name, email: teacher.email });
    else warnings.push('Professor responsável não identificado ou inativo; confira o destinatário.');
    const unique = [...new Map(recipients.map(entry => [`${entry.role}:${entry.email.toLocaleLowerCase('pt-BR')}`, entry])).values()];
    $('#reminder-recipients').innerHTML = unique.map(entry => `<p>${escapeHtml(entry.role)}: ${escapeHtml(entry.name)} · ${escapeHtml(entry.email)}</p>`).join('') || '<p>Nenhum contato identificado.</p>';
    $('#reminder-warning').textContent = warnings.join(' ');
    const title = kind === 'lesson' ? item.title : `Ensaio da banda ${band?.title || 'não identificada'}`;
    const place = kind === 'lesson' && item.mode !== 'in_person' ? 'Virtual' :
      `${data.spaces.find(space => space.id === item.spaceId)?.name || 'Espaço não encontrado'} · ${data.branches.find(branch => branch.id === item.branchId)?.name || 'Filial não identificada'}`;
    const heading = item.status === 'cancelled' ? 'Cancelamento' : 'Lembrete';
    const link = kind === 'lesson' && item.mode !== 'in_person' && item.status !== 'cancelled' ? `\nLink da sala: ${inviteUrl(item.id)}` : '';
    $('#reminder-message').value = `Music Beat Academy\n${heading}: ${title}.\nData e horário: ${dateTimeFormat.format(new Date(item.startsAt))} (${Intl.DateTimeFormat().resolvedOptions().timeZone}).\nLocal: ${place}.${link}`;
    $('#reminder-dialog').showModal();
  } catch (error) {
    if (version === reminderVersion && state.user === currentUser) $('#reminders-error').textContent = error.message;
  }
}
$('#reminder-dialog').addEventListener('close', () => {
  $('#reminder-recipients').replaceChildren();
  $('#reminder-warning').textContent = '';
  $('#reminder-message').value = '';
});
$('#copy-reminder').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#reminder-message').value); toast('Mensagem copiada. Envie-a manualmente.'); }
  catch { $('#reminder-message').select(); toast('Selecione e copie a mensagem.'); }
});
setInterval(updateReminder, 60000);
async function refresh() {
  const data = await api('/api/data');
  if (!['modalities', 'branches', 'spaces', 'bookings', 'spaceSchedule', 'notices', 'evaluations'].every(key => Array.isArray(data[key])) ||
      (state.user.role === 'admin' && (!Array.isArray(data.minorsWithoutGuardians) || !Array.isArray(data.waitlist)))) {
    throw new Error('O servidor está desatualizado. Reinicie-o e atualize a página.');
  }
  state.modalities = data.modalities;
  state.branches = data.branches;
  state.students = data.students;
  state.minorsWithoutGuardians = data.minorsWithoutGuardians || [];
  state.waitlist = data.waitlist || [];
  state.notices = data.notices;
  state.teachers = data.teachers;
  state.lessons = data.lessons;
  state.materials = data.materials;
  state.studies = data.studies;
  state.evaluations = data.evaluations;
  state.bands = data.bands;
  state.spaces = data.spaces;
  state.bookings = data.bookings;
  state.spaceSchedule = data.spaceSchedule;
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
const personFields = ['phone', 'birthDate', 'cpf'];
const addressFields = ['postalCode', 'street', 'number', 'complement', 'district', 'city', 'region', 'country'];
function preparePerson(form, person) {
  form.reset();
  form.elements.id.value = person?.id || '';
  form.elements.name.value = person?.name || '';
  form.elements.email.value = person?.email || '';
  form.elements.branchId.value = person?.branchId || 'branch-matriz';
  for (const field of personFields) form.elements[field].value = person?.personal?.[field] || '';
  for (const field of addressFields) form.elements[field].value = person?.personal?.address?.[field] || (field === 'country' ? 'Brasil' : '');
  renderModalityOptions(form, person?.instruments || person?.modalities || []);
  form.querySelector('.form-error').textContent = '';
  form.querySelector('.cep-message').textContent = 'A consulta envia o CEP ao ViaCEP; use apenas dados fictícios nesta demonstração.';
}
function readPerson(form) {
  return {
    ...Object.fromEntries(personFields.map(field => [field, form.elements[field].value])),
    address: Object.fromEntries(addressFields.map(field => [field, form.elements[field].value]))
  };
}
document.addEventListener('click', async event => {
  const button = event.target.closest('.lookup-cep');
  if (!button) return;
  const form = button.closest('form');
  const message = form.querySelector('.cep-message');
  const cep = form.elements.postalCode.value.replace(/[-\s]/g, '');
  if (!/^\d{8}$/.test(cep)) { message.textContent = 'Informe um CEP com 8 dígitos.'; return; }
  button.disabled = true;
  message.textContent = 'Consultando CEP...';
  try {
    const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Não foi possível consultar o CEP.');
    const result = await response.json();
    if (!form.closest('dialog').open || form.elements.postalCode.value.replace(/[-\s]/g, '') !== cep) return;
    if (result.erro) throw new Error('CEP não encontrado.');
    for (const [field, key] of Object.entries({ street: 'logradouro', district: 'bairro', city: 'localidade', region: 'uf' })) {
      if (typeof result[key] === 'string') form.elements[field].value = result[key];
    }
    message.textContent = 'Endereço preenchido. Confira e complete os campos.';
  } catch (error) {
    if (form.closest('dialog').open) message.textContent = error.message || 'Falha ao consultar o CEP.';
  } finally { button.disabled = false; }
});
async function loadTeachers() {
  const currentUser = state.user;
  const profiles = await api('/api/teachers');
  if (state.user !== currentUser) return;
  state.teacherProfiles = profiles;
  $('#teachers-list').innerHTML = profiles.map(teacher => `<div class="student-row"><div class="row-info"><strong>${escapeHtml(teacher.name)}</strong><small>${escapeHtml(teacher.email)} · ${escapeHtml(branchName(teacher.branchId))} · ${teacher.active ? 'Ativo' : 'Inativo'} · ${escapeHtml(teacher.modalities.join(', ') || 'Sem modalidades')}</small></div><button class="button button-outline" data-edit-teacher="${escapeHtml(teacher.id)}">Editar cadastro</button></div>`).join('') || '<p class="empty-state">Nenhum professor com conta ativa ou inativa.</p>';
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
  if (!lesson || lesson.status === 'cancelled' || lesson.mode === 'in_person') { toast('Sala virtual não disponível para esta aula.'); showView('lessons'); return; }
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
  const recoveryButton = event.target.closest('[data-account-recovery]');
  const spaceButton = event.target.closest('[data-edit-space]');
  const studentButton = event.target.closest('[data-edit-student]');
  const teacherProfileButton = event.target.closest('[data-edit-teacher]');
  const branchButton = event.target.closest('[data-edit-branch]');
  const bandButton = event.target.closest('[data-edit-band]');
  const cancelBookingButton = event.target.closest('[data-cancel-booking]');
  const rescheduleBookingButton = event.target.closest('[data-reschedule-booking]');
  const bookingTeacherButton = event.target.closest('[data-booking-teacher]');
  const bookingParticipantsButton = event.target.closest('[data-booking-participants]');
  const rehearsalReportButton = event.target.closest('[data-rehearsal-report]');
  const replacementButton = event.target.closest('[data-replacement]');
  const waitlistScheduleButton = event.target.closest('[data-waitlist-schedule]');
  const waitlistCancelButton = event.target.closest('[data-waitlist-cancel]');
  const noticeReadButton = event.target.closest('[data-read-notice]');
  const noticeRevokeButton = event.target.closest('[data-revoke-notice]');
  const chargeButton = event.target.closest('[data-charge-action]');
  const earningButton = event.target.closest('[data-adjust-earning]');
  const reminderButton = event.target.closest('[data-reminder-kind]');
  const evaluationButton = event.target.closest('[data-edit-evaluation]');
  if (viewButton) showView(viewButton.dataset.view);
  if (reminderButton) openManualReminder(reminderButton.dataset.reminderKind, reminderButton.dataset.reminderId);
  if (openButton) {
    if (openButton.dataset.open === 'lesson-dialog') prepareLesson();
    if (openButton.dataset.open === 'waitlist-dialog') {
      const form = $('#waitlist-form');
      form.reset();
      form.querySelector('.form-error').textContent = '';
      updateWaitlistCourseOptions();
    }
    if (openButton.dataset.open === 'notice-dialog') {
      const form = $('#notice-form');
      form.reset();
      form.querySelector('.form-error').textContent = '';
      updateNoticeAudience();
    }
    if (openButton.dataset.open === 'tuition-dialog') {
      $('#tuition-form').reset();
      $('#tuition-form .form-error').textContent = '';
    }
    if (openButton.dataset.open === 'student-dialog') preparePerson($('#student-form'));
    if (openButton.dataset.open === 'band-dialog') prepareBand();
    if (openButton.dataset.open === 'evaluation-dialog') prepareEvaluation();
    if (openButton.dataset.open === 'branch-dialog') {
      $('#branch-form').reset();
      $('#branch-form .form-error').textContent = '';
    }
    if (openButton.dataset.open === 'invitation-dialog') {
      $('#invitation-form').elements.branchId.value = 'branch-matriz';
      updateInvitationFields();
    }
    if (openButton.dataset.open === 'financial-dialog') {
      loadTeachers().then(() => updateFinancialTeachers()).catch(error => toast(error.message));
    }
    if (openButton.dataset.open === 'modality-dialog') {
      $('#modality-form').reset();
      $('#modality-form .form-error').textContent = '';
      $('#modality-dialog-title').innerHTML = 'Cadastrar modalidade<span>.</span>';
    }
    if (openButton.dataset.open === 'space-dialog') {
      const form = $('#space-form');
      form.reset();
      form.elements.id.value = '';
      form.elements.branchId.value = 'branch-matriz';
      form.querySelector('.form-error').textContent = '';
      renderModalityOptions(form);
    }
    $(`#${openButton.dataset.open}`).showModal();
  }
  if (replacementButton) {
    const lesson = state.lessons.find(item => item.id === replacementButton.dataset.replacement);
    prepareLesson('replacement', lesson);
    $('#lesson-dialog').showModal();
  }
  if (waitlistScheduleButton) {
    const request = state.waitlist.find(item => item.id === waitlistScheduleButton.dataset.waitlistSchedule);
    prepareLesson('waitlist', request);
    $('#lesson-dialog').showModal();
  }
  if (waitlistCancelButton && window.confirm('Cancelar este interesse da lista de espera?')) {
    post(`/api/waitlist/${waitlistCancelButton.dataset.waitlistCancel}/cancel`, {}).then(refresh).then(() => toast('Interesse cancelado.')).catch(error => toast(error.message));
  }
  if (noticeReadButton) {
    post(`/api/notices/${noticeReadButton.dataset.readNotice}/read`, {}).then(refresh).then(() => toast('Aviso marcado como lido.')).catch(error => toast(error.message));
  }
  if (noticeRevokeButton && window.confirm('Cancelar este aviso? Quem já o visualizou pode ter lido seu conteúdo.')) {
    post(`/api/notices/${noticeRevokeButton.dataset.revokeNotice}/revoke`, {}).then(refresh).then(() => toast('Aviso cancelado.')).catch(error => toast(error.message));
  }
  if (chargeButton) {
    const action = chargeButton.dataset.chargeAction;
    if (action === 'settle') {
      const form = $('#tuition-payment-form');
      form.reset();
      form.elements.chargeId.value = chargeButton.dataset.chargeId;
      form.elements.paidOn.value = financeToday();
      form.querySelector('.form-error').textContent = '';
      $('#tuition-payment-dialog').showModal();
    } else {
      const message = action === 'undo' ? 'Desfazer a baixa? Isso não devolve dinheiro.' : 'Cancelar esta mensalidade pendente?';
      if (window.confirm(message)) {
        financeRequest(`/api/financial/tuition/${action}`, { chargeId: chargeButton.dataset.chargeId })
          .then(done => { if (done) toast(action === 'undo' ? 'Baixa desfeita.' : 'Mensalidade cancelada.'); })
          .catch(error => { $('#finance-error').textContent = error.message; });
      }
    }
  }
  if (earningButton) {
    const form = $('#earning-form');
    form.reset();
    form.elements.lessonId.value = earningButton.dataset.adjustEarning;
    form.elements.amount.value = earningButton.dataset.amount ? (Number(earningButton.dataset.amount) / 100).toFixed(2).replace('.', ',') : '';
    form.querySelector('.form-error').textContent = '';
    $('#earning-dialog').showModal();
  }
  if (studentButton) {
    preparePerson($('#student-form'), state.students.find(item => item.id === studentButton.dataset.editStudent));
    $('#student-dialog').showModal();
  }
  if (teacherProfileButton) {
    preparePerson($('#teacher-profile-form'), state.teacherProfiles.find(item => item.id === teacherProfileButton.dataset.editTeacher));
    $('#teacher-profile-dialog').showModal();
  }
  if (branchButton) {
    const branch = state.branches.find(item => item.id === branchButton.dataset.editBranch);
    const form = $('#branch-form');
    form.reset();
    form.elements.id.value = branch.id;
    form.elements.name.value = branch.name;
    form.querySelector('.form-error').textContent = '';
    $('#branch-dialog').showModal();
  }
  if (spaceButton) {
    const space = state.spaces.find(item => item.id === spaceButton.dataset.editSpace);
    const form = $('#space-form');
    form.reset();
    form.elements.id.value = space.id;
    form.elements.branchId.value = space.branchId;
    form.elements.name.value = space.name;
    form.elements.type.value = space.type;
    form.elements.equipment.value = space.equipment || '';
    form.elements.active.value = String(space.active);
    form.querySelector('.form-error').textContent = '';
    renderModalityOptions(form, space.modalities);
    $('#space-dialog').showModal();
  }
  if (cancelBookingButton && window.confirm('Cancelar esta reserva de ensaio?')) {
    post(`/api/bookings/${cancelBookingButton.dataset.cancelBooking}/cancel`, {}).then(refresh).then(() => toast('Reserva cancelada.')).catch(error => toast(error.message));
  }
  if (bandButton) {
    const band = state.bands.find(item => item.id === bandButton.dataset.editBand);
    if (band) { prepareBand(band); $('#band-dialog').showModal(); }
  }
  if (evaluationButton) {
    const evaluation = state.evaluations.find(item => item.id === evaluationButton.dataset.editEvaluation);
    if (evaluation) { prepareEvaluation(evaluation); $('#evaluation-dialog').showModal(); }
  }
  if (bookingTeacherButton) {
    const booking = state.bookings.find(item => item.id === bookingTeacherButton.dataset.bookingTeacher);
    if (booking) {
      const form = $('#booking-teacher-form');
      form.reset();
      form.elements.id.value = booking.id;
      setFilterOptions(form.elements.teacherId, 'Sem professor responsável', state.teachers.map(teacher => [teacher.id, teacher.name]));
      form.elements.teacherId.value = booking.teacherId || '';
      form.querySelector('.form-error').textContent = '';
      $('#booking-teacher-dialog').showModal();
    }
  }
  if (bookingParticipantsButton) {
    const booking = state.bookings.find(item => item.id === bookingParticipantsButton.dataset.bookingParticipants);
    const band = booking && state.bands.find(item => item.id === booking.bandId);
    if (booking) {
      const form = $('#booking-participants-form');
      form.reset();
      form.elements.id.value = booking.id;
      form.querySelector('.form-error').textContent = '';
      $('#booking-participant-options').innerHTML = (band?.studentIds || []).map(id =>
        `<label><input type="checkbox" name="studentIds" value="${escapeHtml(id)}">${escapeHtml(studentName(id))}</label>`
      ).join('') || '<p>Vincule alunos à banda antes de revisar a reserva.</p>';
      $('#booking-participants-dialog').showModal();
    }
  }
  if (rehearsalReportButton) {
    const booking = state.bookings.find(item => item.id === rehearsalReportButton.dataset.rehearsalReport);
    if (booking?.studentIds) {
      const form = $('#rehearsal-report-form');
      form.reset();
      form.elements.id.value = booking.id;
      form.elements.repertoire.value = booking.rehearsalReport?.repertoire || '';
      form.querySelector('.form-error').textContent = '';
      $('#remove-rehearsal-report').classList.toggle('hidden', !booking.rehearsalReport);
      $('#rehearsal-attendance').innerHTML = booking.studentIds.map(id => {
        const status = booking.rehearsalReport?.attendance.find(entry => entry.studentId === id)?.status || '';
        return `<label>${escapeHtml(booking.participantNames?.[id] || 'Aluno não encontrado')}<select name="attendance" data-student-id="${escapeHtml(id)}" required><option value="">Selecione</option><option value="present"${status === 'present' ? ' selected' : ''}>Presente</option><option value="absent"${status === 'absent' ? ' selected' : ''}>Ausente</option></select></label>`;
      }).join('');
      $('#rehearsal-report-dialog').showModal();
    }
  }
  if (rescheduleBookingButton) {
    const form = $('#booking-reschedule-form');
    form.reset();
    form.elements.id.value = rescheduleBookingButton.dataset.rescheduleBooking;
    form.querySelector('.form-error').textContent = '';
    $('#booking-reschedule-dialog').showModal();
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
  if (recoveryButton) issueRecoveryLink(recoveryButton.dataset.accountRecovery);
  if (event.target.closest('.close-dialog')) event.target.closest('dialog').close();
});
$('#about-link').addEventListener('click', event => { event.preventDefault(); $('#about-dialog').showModal(); });
$('#copy-invite').addEventListener('click', () => copyInvite(state.room.id));
window.addEventListener('hashchange', () => {
  if (/^#(?:convite|recuperar)\/[A-Za-z0-9_-]{43}$/.test(location.hash)) location.reload();
  else route();
});

const roleNames = { admin: 'Administração', teacher: 'Professor', student: 'Aluno', guardian: 'Responsável' };
function applyRole() {
  const admin = state.user.role === 'admin';
  const staff = admin || state.user.role === 'teacher';
  $$('.admin-only').forEach(element => element.classList.toggle('hidden', !admin));
  $$('.staff-only').forEach(element => element.classList.toggle('hidden', !staff));
  $$('.notice-only').forEach(element => element.classList.toggle('hidden', !['admin', 'student', 'guardian'].includes(state.user.role)));
  $$('[data-open="student-dialog"], [data-open="band-dialog"]').forEach(element => element.classList.toggle('hidden', !admin));
  $$('[data-open="lesson-dialog"], [data-open="material-dialog"], [data-open="study-dialog"]').forEach(element => element.classList.toggle('hidden', !staff));
  $('#bands-list').closest('.panel').classList.toggle('hidden', !admin);
  const learningLabel = admin ? 'Materiais, atividades e bandas' : 'Materiais e atividades';
  $('.nav-link[data-view="learning"]').textContent = learningLabel;
  $('#learning-title').firstChild.nodeValue = learningLabel;
  $('#profile-name').textContent = state.user.name;
  $('#profile-role').textContent = roleNames[state.user.role];
  $('#participant-name').textContent = `Você entrará como ${state.user.name}.`;
}
function resetSession() {
  clearFinance();
  clearFinancialSettings();
  clearReminders();
  clearPrivacy();
  leaveRoom();
  closeMobileMenu();
  $$('.nav-group').forEach(group => { group.open = false; });
  clearTimeout(sessionTimer);
  sessionTimer = null;
  state.user = null;
  state.csrf = null;
  state.modalities = [];
  state.branches = [];
  state.students = [];
  state.minorsWithoutGuardians = [];
  state.waitlist = [];
  state.notices = [];
  $('#notice-reminder').classList.add('hidden');
  $('#notice-reminder-text').textContent = '';
  state.teachers = [];
  state.teacherProfiles = [];
  state.lessons = [];
  state.materials = [];
  state.studies = [];
  state.evaluations = [];
  state.bands = [];
  state.spaces = [];
  state.bookings = [];
  state.spaceSchedule = [];
  state.iceServers = [];
  state.room = null;
  for (const dialog of $$('dialog[open]')) dialog.close();
  for (const form of $$('dialog form')) form.reset();
  for (const id of ['dashboard-lessons', 'dashboard-summary', 'participant-progress', 'replacement-list', 'lessons-list', 'students-list', 'modalities-list', 'branches-list', 'teachers-list', 'materials-list', 'studies-list', 'bands-list', 'accounts-list', 'audit-list', 'room-materials', 'tracking-summary', 'tracking-reports', 'tracking-evaluations', 'spaces-list', 'space-schedule', 'bookings-list', 'participant-bookings-list', 'waitlist-list', 'weekly-calendar', 'notices-list', 'notice-unread']) $(`#${id}`).replaceChildren();
  $('#calendar-filters').reset();
  for (const name of ['branch', 'teacher', 'course', 'space']) $('#calendar-filters').elements[name].replaceChildren();
  clearLessonContext();
  $('#tracking-filters').reset();
  $$('#tracking-filters select').forEach(select => select.replaceChildren());
  $('#tracking-error').textContent = '';
  $('#report-lesson-details').textContent = '';
  $$('.modality-options').forEach(element => element.replaceChildren());
  $('#invite-link').value = '';
  $('#invite-result').classList.add('hidden');
  clearRecoveryLink();
  state.recoveryToken = null;
  $('#recover-form').reset();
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
  $('#recover-form').classList.add('hidden');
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
  $('#accounts-list').innerHTML = accounts.map(account => `<div class="student-row"><div class="row-info"><strong>${escapeHtml(account.name)}</strong><small>${escapeHtml(account.email)} · ${escapeHtml(roleNames[account.role])} · ${account.active ? 'Ativa' : 'Inativa'}${account.studentIds.length ? ` · ${escapeHtml(account.studentIds.map(studentName).join(', '))}` : ''}</small></div><div class="row-actions">${account.active ? `<button class="button button-outline" data-account-recovery="${escapeHtml(account.id)}">Recuperar senha</button>` : ''}${account.id === state.user.id ? '' : `<button class="button button-outline" data-account-status="${escapeHtml(account.id)}" data-active="${!account.active}">${account.active ? 'Desativar' : 'Ativar'}</button>`}</div></div>`).join('');
}
function clearRecoveryLink() {
  $('#recovery-link').value = '';
  $('#recovery-result').classList.add('hidden');
}
let issuingRecovery = false;
async function issueRecoveryLink(id) {
  if (issuingRecovery || !window.confirm('Criar um link de recuperação? Links anteriores desta conta serão invalidados.')) return;
  const currentUser = state.user;
  issuingRecovery = true;
  clearRecoveryLink();
  try {
    const result = await post(`/api/users/${encodeURIComponent(id)}/recovery`, {});
    if (state.user !== currentUser || $('#accounts-view').classList.contains('hidden')) return;
    $('#recovery-link').value = `${location.origin}${basePath}/#recuperar/${result.token}`;
    $('#recovery-result').classList.remove('hidden');
    toast('Link criado. Confirme a identidade da pessoa antes de enviá-lo.');
  } catch (error) { if (state.user === currentUser) toast(error.message); }
  finally { issuingRecovery = false; }
}
$('#clear-recovery-link').addEventListener('click', clearRecoveryLink);
$('#copy-recovery-link').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#recovery-link').value); toast('Link copiado.'); }
  catch { $('#recovery-link').select(); toast('Selecione e copie o link.'); }
});
const auditActions = {
  'account.activated': 'Conta ativada', 'account.invitation_created': 'Convite criado',
  'account.recovery_issued': 'Link de recuperação criado', 'account.password_recovered': 'Senha recuperada',
  'privacy.created': 'Solicitação de privacidade registrada', 'privacy.status_updated': 'Situação de privacidade alterada', 'privacy.response_sent': 'Resposta de privacidade enviada',
  'account.enabled': 'Conta ativada pela administração', 'account.disabled': 'Conta desativada',
  'financial.viewed': 'Valores consultados', 'financial.password_changed': 'Senha financeira configurada ou alterada',
  'financial.fee_saved': 'Valor por aula salvo', 'financial.fee_removed': 'Valor por aula removido',
  'teacher.profile_updated': 'Cadastro de professor atualizado', 'student.created': 'Aluno cadastrado',
  'student.profile_updated': 'Cadastro de aluno atualizado', 'student.modalities_updated': 'Modalidades do aluno atualizadas',
  'branch.created': 'Filial cadastrada', 'branch.updated': 'Filial atualizada', 'modality.created': 'Modalidade cadastrada',
  'modality.renamed': 'Modalidade renomeada', 'space.created': 'Espaço cadastrado', 'space.updated': 'Espaço atualizado',
  'booking.created': 'Ensaio reservado', 'booking.cancelled': 'Ensaio cancelado', 'booking.rescheduled': 'Ensaio remarcado', 'booking.teacher_updated': 'Professor do ensaio alterado', 'booking.participants_set': 'Integrantes do ensaio fixados', 'booking.report_saved': 'Registro de ensaio salvo', 'booking.report_removed': 'Registro de ensaio excluído',
  'waitlist.created': 'Interesse registrado', 'waitlist.cancelled': 'Interesse cancelado', 'waitlist.scheduled': 'Interesse agendado',
  'notice.published': 'Aviso publicado', 'notice.revoked': 'Aviso cancelado',
  'lesson.created': 'Aula agendada', 'lesson.cancel': 'Aula cancelada', 'lesson.reschedule': 'Aula remarcada',
  'lesson.teacher': 'Professor da aula alterado', 'lesson.report_saved': 'Relatório salvo', 'lesson.report_removed': 'Relatório excluído',
  'materials.created': 'Material cadastrado', 'studies.created': 'Atividade cadastrada', 'bands.created': 'Banda cadastrada', 'bands.updated': 'Banda atualizada',
  'evaluation.created': 'Avaliação registrada', 'evaluation.updated': 'Avaliação atualizada',
  'studies.completion_updated': 'Situação de atividade alterada'
};
async function loadAudit() {
  const currentUser = state.user;
  const result = await api('/api/audit');
  if (state.user !== currentUser) return;
  $('#audit-list').innerHTML = result.events.map(event => `<div class="learning-item"><strong>${escapeHtml(auditActions[event.action] || event.action)}</strong><small>${escapeHtml(dateTimeFormat.format(new Date(event.at)))} · ${escapeHtml(event.actorName)}${event.targetId ? ` · Identificador: ${escapeHtml(event.targetId)}` : ''}</small></div>`).join('') || '<p class="empty-state">Nenhum evento registrado.</p>';
}
let privacyResponseVersion = 0;
function clearPrivacy() {
  privacyVersion++;
  if ($('#privacy-response-dialog').open) $('#privacy-response-dialog').close();
  $('#privacy-response-form').reset();
  $('#privacy-response-form .form-error').textContent = '';
  $('#privacy-form').reset();
  $('#privacy-form .form-error').textContent = '';
  $('#privacy-form').elements.studentId.replaceChildren();
  $('#privacy-error').textContent = '';
  $('#privacy-list').replaceChildren();
}
async function loadPrivacy() {
  const version = privacyVersion;
  const loadVersion = ++privacyLoadVersion;
  const currentUser = state.user;
  $('#privacy-error').textContent = '';
  try {
    const requests = await api('/api/privacy-requests');
    if (version !== privacyVersion || loadVersion !== privacyLoadVersion || currentUser !== state.user) return;
    const names = { access: 'Acesso aos dados', correction: 'Correção', deletion: 'Exclusão', other: 'Outro pedido' };
    $('#privacy-list').innerHTML = requests.slice().reverse().map(item => {
      const requester = currentUser.role === 'admin' ? `<br>Solicitante: ${escapeHtml(item.requesterName)} · ${escapeHtml(item.requesterEmail)}` : '';
      const responses = item.responses.map(response => `<div class="tracking-report"><small>Administração · ${escapeHtml(dateTimeFormat.format(new Date(response.createdAt)))}</small><p>${escapeHtml(response.message)}</p></div>`).join('');
      const action = currentUser.role === 'admin' ? `<div class="row-actions"><button type="button" class="button button-outline" data-privacy-response="${escapeHtml(item.id)}">Responder</button><button type="button" class="button button-outline" data-privacy-status="${escapeHtml(item.id)}" data-next-status="${item.status === 'pending' ? 'completed' : 'pending'}">${item.status === 'pending' ? 'Marcar como concluída' : 'Reabrir'}</button></div>` : '';
      return `<div class="student-row"><div class="row-info"><strong>${escapeHtml(names[item.type] || 'Solicitação')} · ${item.status === 'pending' ? 'Pendente' : 'Concluída'}</strong><small>${escapeHtml(dateTimeFormat.format(new Date(item.createdAt)))} · ${escapeHtml(item.subjectName)}${requester}</small>${item.details ? `<p>${escapeHtml(item.details)}</p>` : ''}${responses}</div>${action}</div>`;
    }).join('') || '<p class="empty-state">Nenhuma solicitação registrada.</p>';
  } catch (error) {
    if (version === privacyVersion && loadVersion === privacyLoadVersion && currentUser === state.user) $('#privacy-error').textContent = error.message;
  }
}
$('#refresh-privacy').addEventListener('click', loadPrivacy);
$('#privacy-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"], button:not([type])');
  const currentUser = state.user;
  const version = privacyVersion;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  button.disabled = true;
  try {
    await post('/api/privacy-requests', Object.fromEntries(new FormData(form)));
    if (currentUser !== state.user || version !== privacyVersion) return;
    form.reset();
    toast('Solicitação registrada para análise.');
    await loadPrivacy();
  } catch (issue) {
    if (currentUser === state.user && version === privacyVersion) error.textContent = issue.message;
  } finally { button.disabled = false; }
});
$('#privacy-list').addEventListener('click', async event => {
  const responseButton = event.target.closest('[data-privacy-response]');
  if (responseButton) {
    privacyResponseVersion++;
    const form = $('#privacy-response-form');
    form.reset();
    form.elements.id.value = responseButton.dataset.privacyResponse;
    form.querySelector('.form-error').textContent = '';
    $('#privacy-response-dialog').showModal();
    return;
  }
  const button = event.target.closest('[data-privacy-status]');
  if (!button) return;
  const currentUser = state.user;
  const version = privacyVersion;
  button.disabled = true;
  try {
    await post(`/api/privacy-requests/${encodeURIComponent(button.dataset.privacyStatus)}/status`, { status: button.dataset.nextStatus });
    if (currentUser === state.user && version === privacyVersion) await loadPrivacy();
  } catch (error) {
    if (currentUser === state.user && version === privacyVersion) $('#privacy-error').textContent = error.message;
  } finally { button.disabled = false; }
});
$('#privacy-response-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"], button:not([type])');
  const currentUser = state.user;
  const version = privacyVersion;
  const responseVersion = privacyResponseVersion;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  button.disabled = true;
  try {
    await post(`/api/privacy-requests/${encodeURIComponent(form.elements.id.value)}/responses`, { message: form.elements.message.value });
    if (currentUser !== state.user || version !== privacyVersion) return;
    if (responseVersion === privacyResponseVersion && form.closest('dialog').open) {
      form.closest('dialog').close();
      form.reset();
    }
    toast('Resposta enviada.');
    await loadPrivacy();
  } catch (issue) {
    if (currentUser === state.user && version === privacyVersion) {
      if (responseVersion === privacyResponseVersion && form.closest('dialog').open) error.textContent = issue.message;
      else toast(issue.message);
    }
  } finally { button.disabled = false; }
});
$('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    const result = await post('/api/login', Object.fromEntries(new FormData(form)));
    sessionChannel?.postMessage('login');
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
$('#recover-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  if (form.elements.password.value !== form.elements.confirmation.value) { error.textContent = 'As senhas não coincidem.'; return; }
  try {
    await post('/api/recover', { token: state.recoveryToken, password: form.elements.password.value });
    state.recoveryToken = null;
    form.reset();
    form.classList.add('hidden');
    $('#login-form').classList.remove('hidden');
    toast('Senha alterada. Entre novamente com a nova senha.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#cancel-recovery').addEventListener('click', () => {
  state.recoveryToken = null;
  $('#recover-form').reset();
  $('#recover-form').classList.add('hidden');
  $('#login-form').classList.remove('hidden');
});
function updateInvitationFields() {
  const form = $('#invitation-form');
  const needsStudent = ['student', 'guardian'].includes(form.elements.role.value);
  $('#invite-students-label').classList.toggle('hidden', !needsStudent);
  $('#invite-branch-label').classList.toggle('hidden', form.elements.role.value !== 'teacher');
  form.elements.branchId.required = form.elements.role.value === 'teacher';
}
$('#invitation-form select[name="role"]').addEventListener('change', updateInvitationFields);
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
    updateInvitationFields();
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
    showConflictWarnings(await post(`/api/lessons/${form.elements.id.value}/teacher`, { teacherId: form.elements.teacherId.value }));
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
    input.personal = readPerson(form);
    for (const field of [...personFields, ...addressFields]) delete input[field];
    const id = input.id;
    delete input.id;
    if (!input.instruments.length) throw new Error('Selecione pelo menos uma modalidade.');
    await post(id ? `/api/students/${id}/profile` : '/api/students', input);
    await refresh();
    form.reset();
    form.querySelector('.modality-options').replaceChildren();
    form.closest('dialog').close();
    toast(id ? 'Cadastro do aluno atualizado.' : 'Aluno cadastrado com sucesso.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#teacher-profile-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const input = {
    name: form.elements.name.value, email: form.elements.email.value, branchId: form.elements.branchId.value,
    modalities: selectedModalities(form), personal: readPerson(form)
  };
  try {
    await post(`/api/teachers/${form.elements.id.value}/profile`, input);
    await Promise.all([refresh(), loadTeachers()]);
    form.reset();
    form.closest('dialog').close();
    toast('Cadastro do professor atualizado.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#branch-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const id = form.elements.id.value;
  try {
    await post(id ? `/api/branches/${id}` : '/api/branches', { name: form.elements.name.value });
    await refresh();
    form.reset();
    form.closest('dialog').close();
    toast(id ? 'Filial atualizada.' : 'Filial cadastrada.');
  } catch (issue) { error.textContent = issue.message; }
});
let financialDialogVersion = 0;
const financialDialog = $('#financial-dialog');
financialDialog.addEventListener('close', () => {
  financialDialogVersion++;
  $('#financial-form').reset();
  $('#financial-details').classList.add('hidden');
  $('#fees-list').replaceChildren();
  financialDialog.querySelectorAll('.form-error').forEach(element => { element.textContent = ''; });
});
function updateFinancialTeachers() {
  const form = $('#financial-form');
  setFilterOptions(form.elements.teacherId, 'Selecione um professor', state.teacherProfiles.map(item => [item.id, item.name]));
  updateFinancialCourses();
}
function updateFinancialCourses() {
  const form = $('#financial-form');
  const teacher = state.teacherProfiles.find(item => item.id === form.elements.teacherId.value);
  setFilterOptions(form.elements.course, 'Selecione uma modalidade', (teacher?.modalities || []).map(course => [course, course]));
}
$('#financial-form').elements.teacherId.addEventListener('change', updateFinancialCourses);
function displayFees(fees) {
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  $('#fees-list').innerHTML = fees.map(fee => `<div class="learning-item"><strong>${escapeHtml(state.teacherProfiles.find(item => item.id === fee.teacherId)?.name || 'Professor não encontrado')} · ${escapeHtml(fee.course)}</strong><small>${escapeHtml(currency.format(fee.amountCents / 100))} por aula</small></div>`).join('') || '<p class="empty-state">Nenhum valor cadastrado.</p>';
  $('#financial-details').classList.remove('hidden');
}
async function revealFees(version) {
  const form = $('#financial-form');
  const result = await post('/api/financial/fees', { password: form.elements.password.value });
  if (financialDialog.open && version === financialDialogVersion && state.user?.role === 'admin') displayFees(result.fees);
}
$('#reveal-fees').addEventListener('click', async () => {
  const form = $('#financial-form');
  const error = form.querySelector('.form-error');
  error.textContent = '';
  $('#financial-details').classList.add('hidden');
  $('#fees-list').replaceChildren();
  try { await revealFees(financialDialogVersion); }
  catch (issue) { if (financialDialog.open) error.textContent = issue.message; }
});
function clearFinancialSettings() {
  financialSettingsVersion++;
  const form = $('#financial-password-form');
  form.reset();
  form.querySelector('.form-error').textContent = '';
}
$('#financial-password-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  if (form.elements.newPassword.value !== form.elements.confirmation.value) { error.textContent = 'As senhas não coincidem.'; return; }
  const version = financialSettingsVersion;
  try {
    await post('/api/financial/password', { password: form.elements.password.value, newPassword: form.elements.newPassword.value });
    if (version !== financialSettingsVersion || state.user?.role !== 'admin' || $('#settings-view').classList.contains('hidden')) return;
    form.reset();
    toast('Senha financeira configurada.');
  } catch (issue) { if (version === financialSettingsVersion && state.user?.role === 'admin' && !$('#settings-view').classList.contains('hidden')) error.textContent = issue.message; }
});
async function saveFee(remove) {
  const form = $('#financial-form');
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const version = financialDialogVersion;
  const amount = form.elements.amount.value;
  if (!form.elements.teacherId.value || !form.elements.course.value || (!remove && (!amount || !form.elements.amount.checkValidity()))) {
    error.textContent = 'Selecione professor, modalidade e um valor válido.';
    return;
  }
  try {
    await post('/api/financial/fees/save', {
      password: form.elements.password.value, teacherId: form.elements.teacherId.value, course: form.elements.course.value,
      amountCents: remove ? null : Math.round(Number(amount) * 100)
    });
    if (!financialDialog.open || version !== financialDialogVersion) return;
    await revealFees(version);
    if (financialDialog.open && version === financialDialogVersion) toast(remove ? 'Valor removido.' : 'Valor salvo.');
  } catch (issue) { if (financialDialog.open && version === financialDialogVersion) error.textContent = issue.message; }
}
$('#financial-form').addEventListener('submit', event => { event.preventDefault(); saveFee(false); });
$('#remove-fee').addEventListener('click', () => saveFee(true));
function financeToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).filter(part => ['year', 'month', 'day'].includes(part.type)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function invalidateFinance() {
  financeVersion++;
  $('#finance-content').classList.add('hidden');
  $('#tuition-list').replaceChildren();
  $('#earnings-list').replaceChildren();
  $('#finance-error').textContent = '';
}
function clearFinance() {
  invalidateFinance();
  $('#finance-access').reset();
  for (const id of ['tuition-dialog', 'tuition-payment-dialog', 'earning-dialog']) {
    const dialog = $(`#${id}`);
    if (dialog.open) dialog.close();
    dialog.querySelector('form').reset();
    dialog.querySelector('.form-error').textContent = '';
  }
}
function moneyCents(value, allowZero = false) {
  const match = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error('Informe um valor válido, por exemplo 120,50.');
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  if (cents > 100000000 || (!allowZero && cents === 0)) throw new Error('Informe um valor dentro do limite permitido.');
  return cents;
}
function renderFinance(period) {
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const amount = cents => currency.format(cents / 100);
  const formatDate = value => value.split('-').reverse().join('/');
  const pending = period.charges.filter(item => item.status === 'pending');
  const paid = period.charges.filter(item => item.status === 'paid');
  const sum = values => values.reduce((total, item) => total + item.amountCents, 0);
  $('#tuition-list').innerHTML = `<p class="tracking-note">Pendente: ${escapeHtml(amount(sum(pending)))} · Baixado: ${escapeHtml(amount(sum(paid)))}</p>` +
    (period.charges.map(item => {
      const status = item.status === 'paid' ? `Baixada em ${formatDate(item.paidOn)}` : item.status === 'cancelled' ? 'Cancelada' :
        item.dueDate < financeToday() ? 'Pendente · Vencida' : 'Pendente';
      const actions = item.status === 'pending' ? `<button class="button button-outline" data-charge-action="settle" data-charge-id="${escapeHtml(item.id)}">Registrar baixa</button><button class="button button-outline" data-charge-action="cancel" data-charge-id="${escapeHtml(item.id)}">Cancelar</button>` :
        item.status === 'paid' ? `<button class="button button-outline" data-charge-action="undo" data-charge-id="${escapeHtml(item.id)}">Desfazer baixa</button>` : '';
      const history = (item.paymentHistory || []).map(payment => `${formatDate(payment.paidOn)}${payment.undoneAt ? ' (baixa desfeita)' : ' (baixa ativa)'}`).join('; ');
      return `<div class="student-row"><div class="row-info"><strong>${escapeHtml(studentName(item.studentId))} · ${escapeHtml(amount(item.amountCents))}</strong><small>Vencimento: ${escapeHtml(formatDate(item.dueDate))} · ${escapeHtml(status)}${history ? `<br>Histórico: ${escapeHtml(history)}` : ''}</small></div><div class="row-actions">${actions}</div></div>`;
    }).join('') || '<p class="empty-state">Nenhuma mensalidade nesta competência.</p>');
  const fixed = period.earnings.filter(item => item.amountCents !== null);
  const missing = period.earnings.length - fixed.length;
  $('#earnings-list').innerHTML = `<p class="tracking-note">Total ${missing ? 'parcial' : 'apurado'}: ${escapeHtml(amount(sum(fixed)))}${missing ? ` · ${missing} ${missing === 1 ? 'aula sem valor' : 'aulas sem valor'}` : ''}</p>` +
    (period.earnings.map(item => {
      const value = item.amountCents === null ? 'Valor pendente' : amount(item.amountCents);
      const source = item.source === 'manual' ? `Ajuste manual${item.reason ? `: ${item.reason}` : ''}` : item.source === 'fee' ? 'Valor fixado ao registrar a aula' : 'Informe o valor histórico manualmente';
      const action = item.teacherId && item.course ? `<button class="button button-outline" data-adjust-earning="${escapeHtml(item.lessonId)}" data-amount="${item.amountCents === null ? '' : item.amountCents}">Ajustar valor</button>` : '<small>Professor ou modalidade não identificados.</small>';
      const history = item.history.map(previous => `${previous.amountCents === null ? 'Sem valor' : amount(previous.amountCents)}${previous.reason ? ` (${previous.reason})` : ''}`).join('; ');
      return `<div class="student-row"><div class="row-info"><strong>${escapeHtml(item.teacher || 'Professor não identificado')} · ${escapeHtml(value)}</strong><small>${escapeHtml(studentName(item.studentId))} · ${escapeHtml(item.course || 'Sem modalidade')} · ${escapeHtml(dateTimeFormat.format(new Date(item.startsAt)))}<br>${escapeHtml(source)}${history ? `<br>Valores anteriores: ${escapeHtml(history)}` : ''}</small></div>${action}</div>`;
    }).join('') || '<p class="empty-state">Nenhuma aula elegível nesta competência.</p>');
  $('#finance-content').classList.remove('hidden');
}
async function financeRequest(url, values = {}) {
  if (financeBusy) throw new Error('Aguarde a operação financeira anterior.');
  const form = $('#finance-access');
  const version = financeVersion;
  financeBusy = true;
  try {
    const result = await post(url, { ...values, password: form.elements.password.value, month: form.elements.month.value });
    if (version !== financeVersion || state.user?.role !== 'admin' || $('#finance-view').classList.contains('hidden')) return false;
    renderFinance(result);
    return true;
  } finally { financeBusy = false; }
}
$('#finance-access').addEventListener('submit', async event => {
  event.preventDefault();
  invalidateFinance();
  try { await financeRequest('/api/financial/ledger'); }
  catch (error) { $('#finance-error').textContent = error.message; }
});
$('#finance-access').elements.month.addEventListener('change', invalidateFinance);
$('#finance-access').elements.password.addEventListener('input', invalidateFinance);
$('#hide-finance').addEventListener('click', () => { clearFinance(); $('#finance-access').elements.month.value = financeToday().slice(0, 7); });
$('#tuition-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    const done = await financeRequest('/api/financial/tuition/create', { studentId: form.elements.studentId.value,
      dueDate: form.elements.dueDate.value, amountCents: moneyCents(form.elements.amount.value) });
    if (done) { form.reset(); form.closest('dialog').close(); toast('Mensalidade lançada.'); }
  } catch (issue) { error.textContent = issue.message; }
});
$('#tuition-payment-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    const done = await financeRequest('/api/financial/tuition/settle', { chargeId: form.elements.chargeId.value, paidOn: form.elements.paidOn.value });
    if (done) { form.reset(); form.closest('dialog').close(); toast('Baixa integral registrada.'); }
  } catch (issue) { error.textContent = issue.message; }
});
$('#earning-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    const done = await financeRequest('/api/financial/earnings/save', { lessonId: form.elements.lessonId.value,
      amountCents: moneyCents(form.elements.amount.value, true), reason: form.elements.reason.value });
    if (done) { form.reset(); form.closest('dialog').close(); toast('Valor da aula ajustado.'); }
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
  updateLessonSpaceOptions();
}
$('#lesson-form select[name="studentId"]').addEventListener('change', updateCourseOptions);
function updateLessonSpaceOptions() {
  const form = $('#lesson-form');
  const physical = form.elements.mode.value === 'in_person';
  $('#lesson-space-label').classList.toggle('hidden', !physical);
  form.elements.spaceId.required = physical;
  form.elements.spaceId.disabled = !physical;
  form.elements.branchId.required = physical;
  setFilterOptions(form.elements.spaceId, 'Selecione um espaço', state.spaces.filter(space =>
    space.active && space.branchId === form.elements.branchId.value && space.modalities.includes(form.elements.course.value)).map(space => [space.id, space.name]));
}
function updateWaitlistCourseOptions() {
  const form = $('#waitlist-form');
  const student = state.students.find(item => item.id === form.elements.studentId.value);
  setFilterOptions(form.elements.course, 'Selecione uma modalidade', (student?.instruments || []).map(course => [course, course]));
}
function updateNoticeAudience() {
  const form = $('#notice-form');
  const individual = form.elements.audience.value === 'student';
  $('#notice-student-label').classList.toggle('hidden', !individual);
  form.elements.studentId.disabled = !individual;
  form.elements.studentId.required = individual;
}
$('#notice-form select[name="audience"]').addEventListener('change', updateNoticeAudience);
function clearLessonContext() {
  const form = $('#lesson-form');
  form.elements.waitlistId.value = '';
  form.elements.replacementForId.value = '';
  form.elements.weeks.readOnly = false;
  $('#lesson-context').textContent = '';
  $('#lesson-context').classList.add('hidden');
}
function prepareLesson(kind, source) {
  const form = $('#lesson-form');
  form.reset();
  form.querySelector('.form-error').textContent = '';
  clearLessonContext();
  if (source) {
    form.elements.studentId.value = source.studentId;
    updateCourseOptions();
    if (source.course) form.elements.course.value = source.course;
    form.elements.teacherId.value = source.teacherId || '';
    form.elements.branchId.value = source.branchId || '';
    form.elements.title.value = (kind === 'replacement' ? source.title : `Aula de ${source.course}`).slice(0, 100);
    form.elements.mode.value = kind === 'replacement' ? source.mode || 'virtual' : 'virtual';
    form.elements.weeks.value = '1';
    form.elements.weeks.readOnly = true;
    form.elements[kind === 'replacement' ? 'replacementForId' : 'waitlistId'].value = source.id;
    $('#lesson-context').textContent = kind === 'replacement'
      ? 'Reposição vinculada à aula original. Mantenha aluno e modalidade; frequência e cobranças não são alteradas automaticamente.'
      : 'Agendamento vinculado à lista de espera. Mantenha aluno, modalidade e filial desejada; o professor é uma preferência.';
    $('#lesson-context').classList.remove('hidden');
    updateLessonSpaceOptions();
    if (kind === 'replacement' && source.spaceId) form.elements.spaceId.value = source.spaceId;
  } else {
    if (state.user.role === 'teacher') form.elements.teacherId.value = state.user.id;
    updateCourseOptions();
  }
}
$('#lesson-dialog').addEventListener('close', clearLessonContext);
$('#waitlist-form select[name="studentId"]').addEventListener('change', updateWaitlistCourseOptions);
$('#lesson-form select[name="mode"]').addEventListener('change', updateLessonSpaceOptions);
$('#lesson-form select[name="course"]').addEventListener('change', updateLessonSpaceOptions);
$('#lesson-form select[name="branchId"]').addEventListener('change', updateLessonSpaceOptions);
function updateBookingSpaceOptions() {
  const form = $('#booking-form');
  setFilterOptions(form.elements.spaceId, 'Selecione um estúdio', state.spaces.filter(space =>
    space.type === 'studio' && space.active && space.branchId === form.elements.branchId.value).map(space => [space.id, space.name]));
}
$('#booking-form select[name="branchId"]').addEventListener('change', updateBookingSpaceOptions);
$('#space-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const input = Object.fromEntries(new FormData(form));
  const id = input.id;
  delete input.id;
  delete input.instruments;
  input.modalities = selectedModalities(form);
  input.active = input.active === 'true';
  try {
    if (!input.modalities.length) throw new Error('Selecione pelo menos uma modalidade.');
    await post(id ? `/api/spaces/${id}` : '/api/spaces', input);
    await refresh();
    form.reset();
    form.closest('dialog').close();
    toast(id ? 'Espaço atualizado.' : 'Espaço cadastrado.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#booking-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const input = Object.fromEntries(new FormData(form));
  const start = new Date(input.startsAt);
  if (Number.isNaN(start.getTime())) { error.textContent = 'Informe uma data válida.'; return; }
  input.startsAt = start.toISOString();
  input.duration = Number(input.duration);
  try {
    showConflictWarnings(await post('/api/bookings', input));
    await refresh();
    form.reset();
    form.closest('dialog').close();
    toast('Ensaio reservado.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#booking-reschedule-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const start = new Date(form.elements.startsAt.value);
  if (Number.isNaN(start.getTime())) { error.textContent = 'Informe uma data válida.'; return; }
  try {
    showConflictWarnings(await post(`/api/bookings/${form.elements.id.value}/reschedule`, { startsAt: start.toISOString() }));
    await refresh();
    form.closest('dialog').close();
    toast('Ensaio remarcado.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#booking-teacher-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    showConflictWarnings(await post(`/api/bookings/${encodeURIComponent(form.elements.id.value)}/teacher`, { teacherId: form.elements.teacherId.value }));
    await refresh();
    form.closest('dialog').close();
    toast('Professor do ensaio atualizado.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#booking-participants-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const studentIds = new FormData(form).getAll('studentIds');
  if (!studentIds.length) { error.textContent = 'Selecione pelo menos um aluno.'; return; }
  try {
    showConflictWarnings(await post(`/api/bookings/${encodeURIComponent(form.elements.id.value)}/participants`, { studentIds }));
    await refresh();
    form.closest('dialog').close();
    toast('Integrantes fixados para este ensaio.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#rehearsal-report-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const attendance = [...form.querySelectorAll('select[name="attendance"]')].map(select => ({ studentId: select.dataset.studentId, status: select.value }));
  try {
    await post(`/api/bookings/${encodeURIComponent(form.elements.id.value)}/report`, { repertoire: form.elements.repertoire.value, attendance });
    await refresh();
    form.closest('dialog').close();
    toast('Registro do ensaio salvo.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#remove-rehearsal-report').addEventListener('click', async () => {
  if (!window.confirm('Excluir permanentemente o registro do ensaio?')) return;
  const form = $('#rehearsal-report-form');
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    await post(`/api/bookings/${encodeURIComponent(form.elements.id.value)}/report/remove`, {});
    await refresh();
    form.closest('dialog').close();
    toast('Registro do ensaio excluído.');
  } catch (issue) { error.textContent = issue.message; }
});
function updateEvaluationOptions() {
  const form = $('#evaluation-form');
  const student = state.students.find(item => item.id === form.elements.studentId.value);
  setFilterOptions(form.elements.course, 'Selecione uma modalidade', (student?.instruments || []).map(course => [course, course]));
  const linked = new Set(state.lessons.filter(item => item.studentId === student?.id && item.teacherId).map(item => item.teacherId));
  setFilterOptions(form.elements.teacherId, 'Selecione um professor vinculado', state.teachers.filter(item => linked.has(item.id)).map(item => [item.id, item.name]));
  if (state.user.role === 'teacher' && linked.has(state.user.id)) form.elements.teacherId.value = state.user.id;
}
function prepareEvaluation(evaluation) {
  const form = $('#evaluation-form');
  form.reset();
  form.elements.studentId.disabled = false;
  form.elements.teacherId.disabled = false;
  form.elements.id.value = evaluation?.id || '';
  setFilterOptions(form.elements.studentId, 'Selecione um aluno', state.students.map(item => [item.id, item.name]));
  form.elements.studentId.value = evaluation?.studentId || '';
  updateEvaluationOptions();
  if (evaluation) {
    if (![...form.elements.teacherId.options].some(option => option.value === evaluation.teacherId)) {
      form.elements.teacherId.add(new Option('Professor indisponível', evaluation.teacherId));
    }
    if (![...form.elements.course.options].some(option => option.value === evaluation.course)) {
      form.elements.course.add(new Option(evaluation.course, evaluation.course));
    }
    form.elements.teacherId.value = evaluation.teacherId;
    form.elements.course.value = evaluation.course;
    form.elements.studentId.disabled = true;
    form.elements.teacherId.disabled = true;
    for (const field of ['date', 'summary', 'strengths', 'difficulties', 'recommendations', 'goals']) form.elements[field].value = evaluation[field];
  } else form.elements.date.value = financeToday();
  form.elements.date.max = financeToday();
  form.querySelector('.form-error').textContent = '';
}
$('#evaluation-form').elements.studentId.addEventListener('change', updateEvaluationOptions);
$('#evaluation-dialog').addEventListener('close', () => {
  const form = $('#evaluation-form');
  form.reset();
  form.elements.studentId.disabled = false;
  form.elements.teacherId.disabled = false;
  form.querySelector('.form-error').textContent = '';
});
$('#evaluation-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const fields = ['studentId', 'teacherId', 'course', 'date', 'summary', 'strengths', 'difficulties', 'recommendations', 'goals'];
  const input = Object.fromEntries(fields.map(field => [field, form.elements[field].value]));
  try {
    const id = form.elements.id.value;
    await post(id ? `/api/evaluations/${encodeURIComponent(id)}` : '/api/evaluations', input);
    await refresh();
    form.closest('dialog').close();
    toast(id ? 'Avaliação atualizada.' : 'Avaliação registrada.');
  } catch (issue) { error.textContent = issue.message; }
});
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
  if (!input.waitlistId) delete input.waitlistId;
  if (!input.replacementForId) delete input.replacementForId;
  input.duration = Number(input.duration);
  try {
    showConflictWarnings(await post('/api/lessons', input));
    await refresh();
    form.reset();
    updateLessonSpaceOptions();
    form.closest('dialog').close();
    toast(input.mode === 'in_person' ? 'Aula presencial agendada.' : 'Aula agendada! Copie o convite para compartilhar.');
    showView('lessons');
  } catch (issue) { error.textContent = issue.message; }
});
$('#waitlist-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    await post('/api/waitlist', Object.fromEntries(new FormData(form)));
    await refresh();
    form.reset();
    form.closest('dialog').close();
    toast('Interesse adicionado à lista de espera.');
  } catch (issue) { error.textContent = issue.message; }
});
$('#notice-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  try {
    await post('/api/notices', Object.fromEntries(new FormData(form)));
    await refresh();
    form.reset();
    form.closest('dialog').close();
    toast('Aviso publicado na plataforma.');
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
    showConflictWarnings(await post(`/api/lessons/${form.elements.id.value}/reschedule`, { startsAt: date.toISOString() }));
    await refresh();
    form.closest('dialog').close();
    toast('Aula remarcada.');
  } catch (issue) { error.textContent = issue.message; }
});
function prepareBand(band) {
  const form = $('#band-form');
  form.reset();
  form.elements.id.value = band?.id || '';
  form.elements.title.value = band?.title || '';
  form.elements.repertoire.value = band?.repertoire || '';
  form.querySelector('.form-error').textContent = '';
  $('#band-legacy').textContent = band?.members ? `Texto anterior dos integrantes (histórico): ${band.members}` : '';
  $('#band-students').innerHTML = state.students.map(student =>
    `<label><input type="checkbox" name="studentIds" value="${escapeHtml(student.id)}"${band?.studentIds?.includes(student.id) ? ' checked' : ''}>${escapeHtml(student.name)}</label>`
  ).join('') || '<p>Cadastre alunos antes de criar a banda.</p>';
}
$('#band-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = form.querySelector('.form-error');
  error.textContent = '';
  const input = { title: form.elements.title.value, repertoire: form.elements.repertoire.value, studentIds: new FormData(form).getAll('studentIds') };
  if (!input.studentIds.length) { error.textContent = 'Selecione pelo menos um aluno.'; return; }
  try {
    const id = form.elements.id.value;
    await post(id ? `/api/bands/${encodeURIComponent(id)}` : '/api/bands', input);
    await refresh();
    form.reset();
    form.closest('dialog').close();
    toast(id ? 'Banda atualizada.' : 'Banda cadastrada.');
  } catch (issue) { error.textContent = issue.message; }
});
for (const [formId, endpoint] of [['material-form', 'materials'], ['study-form', 'studies']]) {
  $(`#${formId}`).addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const error = form.querySelector('.form-error');
    error.textContent = '';
    try {
      const input = Object.fromEntries(new FormData(form));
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
  const recovery = location.hash.match(/^#recuperar\/([A-Za-z0-9_-]{43})$/);
  if (recovery) {
    state.recoveryToken = recovery[1];
    history.replaceState(null, '', location.pathname);
    $('#login-form').classList.add('hidden');
    $('#recover-form').classList.remove('hidden');
    return;
  }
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
