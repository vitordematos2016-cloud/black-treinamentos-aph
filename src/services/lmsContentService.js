/**
 * ============================================================================
 * CAMADA DE SERVIÇO COMPARTILHADA — PORTAL DO ALUNO ↔ PAINEL ADMIN (CLEVE)
 * ============================================================================
 * Isola 100% dos dados da interface React (pronta para plugar o Supabase).
 * Tudo que o Cleve cria/aprova no Painel Admin (aulas 200h, PDFs, boletos,
 * comunicados, justificativas de falta e autorizações de certificado) reflete
 * ao vivo no Portal do Aluno via armazenamento sincronizado (localStorage hoje,
 * tabelas PostgreSQL + Supabase Storage em produção).
 */
import {
  CURSO_OFICIAL_200H,
  MODULOS_200H_ESTRUTURADOS,
  ATIVIDADES_INICIAIS_200H,
  PARCELAS_FINANCEIRO_DEMO,
  COMUNICADOS_OFICIAIS_200H,
} from '../data/courseContent200h';
import { isSupabaseReady } from './supabaseClient';
import {
  queueSupabaseKeyPush,
  startSupabaseCloudSync,
  getCloudSyncStatus,
  subscribeCloudSyncStatus,
  forceSyncFromCloudNow,
  flushPendingCloudPushes,
  seedAdminCloudDefaultsIfEmpty,
} from './supabaseSyncService';
import {
  signInStudentWithSupabase,
  signUpStudentWithSupabase,
  updateSupabasePassword,
  signOutSupabase,
} from './supabaseAuthService';

const STORAGE_KEYS = {
  SESSION: 'black_aph_student_session_v1',
  PROGRESS: 'black_aph_student_progress_v1',
  NOTES: 'black_aph_student_notes_v1',
  JUSTIFICATIONS: 'black_aph_student_justifications_v1',
  READ_NOTICES: 'black_aph_student_read_notices_v1',
  INSTALLMENTS: 'black_aph_student_installments_v1',
  AVATAR: 'black_aph_student_avatar_v1',
  ANNOUNCEMENTS: 'black_aph_announcements_v1',
  MODULES: 'black_aph_course_modules_200h_v1',
  CERT_REQUESTS: 'black_aph_certificate_requests_v1',
  STUDENTS_ADMIN: 'black_aph_admin_students_200h_v1',
  EXPENSES_ADMIN: 'black_aph_admin_expenses_v1',
  ATTENDANCE_ADMIN: 'black_aph_admin_attendance_v1',
  ONLINE_ATTENDANCE: 'black_aph_online_attendance_v1',
  LIVE_PRESENCE: 'black_aph_live_presence_v1',
  ADMIN_PROFILE: 'black_aph_admin_profile_v1',
  LOCK_MIGRATION: 'black_aph_module_lock_migration_v2',
  LESSON_RATINGS: 'black_aph_lesson_ratings_v1',
  LESSON_COMMENTS: 'black_aph_lesson_comments_v1',
  CHAT_NOTIFICATIONS: 'black_aph_chat_notifications_v1',
  READ_CHAT_NOTIFS: 'black_aph_read_chat_notifs_v1',
  STUDENT_PASSWORDS: 'black_aph_student_passwords_v1',
};

function safeRead(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignora erro de quota
  }
  queueSupabaseKeyPush(key, value);
}

export function initSupabaseCloudSync() {
  return startSupabaseCloudSync();
}

export function isSupabaseConfigured() {
  return isSupabaseReady();
}

export {
  getCloudSyncStatus,
  subscribeCloudSyncStatus,
  forceSyncFromCloudNow,
  flushPendingCloudPushes,
  seedAdminCloudDefaultsIfEmpty,
};

function ensureModuleLockPolicyMigration() {
  try {
    if (localStorage.getItem(STORAGE_KEYS.LOCK_MIGRATION)) return;
    localStorage.setItem(STORAGE_KEYS.LOCK_MIGRATION, '1');

    // Inicializa / restaura com política segura: somente Módulo 01 liberado até o professor liberar os próximos
    const existingMods = safeRead(STORAGE_KEYS.MODULES, null);
    if (Array.isArray(existingMods) && existingMods.length > 0) {
      const lockedMods = existingMods.map((m) => ({
        ...m,
        liberadoProfessor: m.modulo === '01',
      }));
      safeWrite(STORAGE_KEYS.MODULES, lockedMods);
    }

    // Zera conclusão simulada antiga para respeitar o fluxo real (Módulo 01 em diante)
    const freshProgress = {
      completedModuleIds: [],
      completedLessonIds: [],
      quizPassed: false,
      quizBestPct: null,
    };
    safeWrite(STORAGE_KEYS.PROGRESS, freshProgress);

    // Limpa eventuais solicitações de certificado criadas pela simulação antiga
    localStorage.removeItem(STORAGE_KEYS.CERT_REQUESTS);
  } catch {
    // ignora erro de storage
  }
}

/* ============================================================================
   1. CATÁLOGO & MÓDULOS DO CURSO APH 200H (EDITÁVEIS PELO ADMIN DO CLEVE!)
============================================================================ */
export function loadCourseModules200h() {
  ensureModuleLockPolicyMigration();
  const saved = safeRead(STORAGE_KEYS.MODULES, null);
  const source = Array.isArray(saved) && saved.length > 0 ? saved : MODULOS_200H_ESTRUTURADOS;
  return source.map((m) => ({
    ...m,
    liberadoProfessor:
      typeof m.liberadoProfessor === 'boolean' ? m.liberadoProfessor : m.modulo === '01',
  }));
}

export function saveCourseModules200h(modulesList) {
  safeWrite(STORAGE_KEYS.MODULES, modulesList);
}

function getLessonIdsForModules(moduleIds = []) {
  return loadCourseModules200h()
    .filter((m) => moduleIds.includes(m.modulo))
    .flatMap((m) => m.aulas.map((a) => a.id));
}

export function getCourseCatalog200h() {
  return {
    curso: CURSO_OFICIAL_200H,
    modulos: loadCourseModules200h(),
    atividadesIniciais: ATIVIDADES_INICIAIS_200H,
    dataSource: isSupabaseConfigured() ? 'supabase' : 'local_seed',
  };
}

/* ============================================================================
   2. SESSÃO, PROGRESSO, ANOTAÇÕES E FOTO DO ALUNO
============================================================================ */
export function loadStudentSession() {
  try {
    const tempRaw = sessionStorage.getItem(STORAGE_KEYS.SESSION);
    if (tempRaw) return JSON.parse(tempRaw);
  } catch {
    // ignora erro de sessionStorage
  }
  return safeRead(STORAGE_KEYS.SESSION, null);
}

export function saveStudentSession(session, rememberMe) {
  try {
    if (!session) {
      localStorage.removeItem(STORAGE_KEYS.SESSION);
      sessionStorage.removeItem(STORAGE_KEYS.SESSION);
      return;
    }
    const shouldRemember =
      typeof rememberMe === 'boolean'
        ? rememberMe
        : typeof session.rememberMe === 'boolean'
          ? session.rememberMe
          : true;
    const payload = JSON.stringify({ ...session, rememberMe: shouldRemember });
    if (shouldRemember) {
      localStorage.setItem(STORAGE_KEYS.SESSION, payload);
      sessionStorage.removeItem(STORAGE_KEYS.SESSION);
    } else {
      sessionStorage.setItem(STORAGE_KEYS.SESSION, payload);
      localStorage.removeItem(STORAGE_KEYS.SESSION);
    }
  } catch {
    // ignora erro de storage
  }
}

function getScopedStudentKey(baseKey, studentId = 'demo-student-001') {
  const sid = studentId || 'demo-student-001';
  return sid === 'demo-student-001' ? baseKey : `${baseKey}_${sid}`;
}

export function loadStudentProgress(studentId = 'demo-student-001') {
  ensureModuleLockPolicyMigration();
  const storageKey = getScopedStudentKey(STORAGE_KEYS.PROGRESS, studentId);
  const parsed = safeRead(storageKey, null);
  if (parsed) {
    const completedModuleIds = Array.isArray(parsed.completedModuleIds)
      ? parsed.completedModuleIds
      : [];
    const completedLessonIds = Array.isArray(parsed.completedLessonIds)
      ? parsed.completedLessonIds
      : getLessonIdsForModules(completedModuleIds);
    return {
      ...parsed,
      completedModuleIds,
      completedLessonIds,
    };
  }
  return {
    completedModuleIds: [],
    completedLessonIds: [],
    quizPassed: false,
    quizBestPct: null,
  };
}

export function saveStudentProgress(progress, studentId = 'demo-student-001') {
  const storageKey = getScopedStudentKey(STORAGE_KEYS.PROGRESS, studentId);
  safeWrite(storageKey, progress);
}

export function loadModuleNotes(studentId = 'demo-student-001') {
  const storageKey = getScopedStudentKey(STORAGE_KEYS.NOTES, studentId);
  return safeRead(storageKey, {});
}

export function saveModuleNotes(notesMap, studentId = 'demo-student-001') {
  const storageKey = getScopedStudentKey(STORAGE_KEYS.NOTES, studentId);
  safeWrite(storageKey, notesMap);
}

export function loadLessonRatings(studentId = 'demo-student-001') {
  const storageKey = getScopedStudentKey(STORAGE_KEYS.LESSON_RATINGS, studentId);
  const parsed = safeRead(storageKey, {});
  return parsed && typeof parsed === 'object' ? parsed : {};
}

export function saveLessonRatings(ratingsMap, studentId = 'demo-student-001') {
  const storageKey = getScopedStudentKey(STORAGE_KEYS.LESSON_RATINGS, studentId);
  safeWrite(storageKey, ratingsMap);
}

export function loadLessonComments() {
  const parsed = safeRead(STORAGE_KEYS.LESSON_COMMENTS, {});
  return parsed && typeof parsed === 'object' ? parsed : {};
}

export function saveLessonComments(commentsMap) {
  safeWrite(STORAGE_KEYS.LESSON_COMMENTS, commentsMap);
}

const DISTINCT_STUDENT_NAME_PALETTE = [
  '#FFFFFF', // 1º aluno da conversa sempre em branco (iniciador / primeiro comentário)
  '#38BDF8', // 2º aluno — Azul Sky
  '#34D399', // 3º aluno — Esmeralda
  '#F472B6', // 4º aluno — Rosa
  '#A78BFA', // 5º aluno — Violeta
  '#22D3EE', // 6º aluno — Ciano
  '#FB923C', // 7º aluno — Laranja
  '#A3E635', // 8º aluno — Lima
  '#2DD4BF', // 9º aluno — Turquesa
  '#818CF8', // 10º aluno — Índigo Claro
];

/**
 * Mapeia deterministicamente a cor do nome de cada aluno em uma aula por ordem de chegada:
 * - O 1º aluno distinto da conversa sempre fica em branco (#FFFFFF).
 * - Do 2º em diante (2, 3, ..., 10+), cada novo aluno recebe uma cor distinta legível.
 */
export function buildLessonStudentColorMap(comments = []) {
  const map = new Map();
  let studentOrder = 0;

  comments.forEach((c) => {
    if (!c || c.authorRole === 'professor') return;
    const key = String(c.authorName || 'aluno').trim().toLowerCase();
    if (!map.has(key)) {
      const color =
        studentOrder < DISTINCT_STUDENT_NAME_PALETTE.length
          ? DISTINCT_STUDENT_NAME_PALETTE[studentOrder]
          : `hsl(${Math.round(((studentOrder - 9) * 137.508 + 25) % 360)}, 85%, 72%)`;
      map.set(key, { color, orderIndex: studentOrder });
      studentOrder += 1;
    }
  });

  return map;
}

export function getLessonParticipantColor(colorMap, authorName, authorRole = 'aluno') {
  if (authorRole === 'professor') return '#FFFFFF';
  const key = String(authorName || 'aluno').trim().toLowerCase();
  return colorMap.get(key)?.color || '#FFFFFF';
}

/* ============================================================================
   2B. NOTIFICAÇÕES DE DÚVIDAS & CHAT DAS AULAS (SEPARADAS DOS COMUNICADOS!)
============================================================================ */
export function loadChatNotifications() {
  const parsed = safeRead(STORAGE_KEYS.CHAT_NOTIFICATIONS, []);
  return Array.isArray(parsed) ? parsed : [];
}

export function saveChatNotifications(list) {
  safeWrite(STORAGE_KEYS.CHAT_NOTIFICATIONS, Array.isArray(list) ? list : []);
}

export function pushChatNotification(entry) {
  const current = loadChatNotifications();
  const next = [entry, ...current].slice(0, 80);
  saveChatNotifications(next);
  return next;
}

export function loadReadChatNotifIds(readerKey = 'default') {
  const parsed = safeRead(`${STORAGE_KEYS.READ_CHAT_NOTIFS}_${readerKey}`, []);
  return Array.isArray(parsed) ? parsed : [];
}

export function saveReadChatNotifIds(readerKey = 'default', ids = []) {
  safeWrite(
    `${STORAGE_KEYS.READ_CHAT_NOTIFS}_${readerKey}`,
    Array.from(new Set(ids))
  );
}

export function loadStudentAvatar(studentId = 'default') {
  try {
    return localStorage.getItem(`${STORAGE_KEYS.AVATAR}_${studentId}`) || '';
  } catch {
    return '';
  }
}

export function saveStudentAvatar(studentId = 'default', dataUrl = '') {
  try {
    if (!dataUrl) {
      localStorage.removeItem(`${STORAGE_KEYS.AVATAR}_${studentId}`);
    } else {
      localStorage.setItem(`${STORAGE_KEYS.AVATAR}_${studentId}`, dataUrl);
    }
  } catch {
    // ignora
  }
}

/* ============================================================================
   3. COMUNICADOS & NOTIFICAÇÕES PERSISTENTES (ADMIN → SININHO DO ALUNO)
============================================================================ */
export function loadAnnouncements() {
  const saved = safeRead(STORAGE_KEYS.ANNOUNCEMENTS, null);
  if (Array.isArray(saved) && saved.length > 0) return saved;
  return COMUNICADOS_OFICIAIS_200H;
}

export function saveAnnouncements(list) {
  safeWrite(STORAGE_KEYS.ANNOUNCEMENTS, list);
}

export function loadReadNoticeIds(studentId = 'default') {
  const parsed = safeRead(`${STORAGE_KEYS.READ_NOTICES}_${studentId}`, []);
  return Array.isArray(parsed) ? parsed : [];
}

export function saveReadNoticeIds(studentId = 'default', ids = []) {
  safeWrite(`${STORAGE_KEYS.READ_NOTICES}_${studentId}`, Array.from(new Set(ids)));
}

/* ============================================================================
   4. JUSTIFICATIVAS DE FALTA / ATESTADOS (ALUNO → ADMIN APROVA/RECUSA)
============================================================================ */
export function loadAbsenceJustifications() {
  const parsed = safeRead(STORAGE_KEYS.JUSTIFICATIONS, []);
  return Array.isArray(parsed) ? parsed : [];
}

export function saveAbsenceJustifications(list) {
  safeWrite(STORAGE_KEYS.JUSTIFICATIONS, list);
}

/* ============================================================================
   5. FINANCEIRO & BOLETOS 10X (ADMIN ANEXA/REMOVE → ALUNO VISUALIZA/BAIXA)
============================================================================ */
export function loadStudentInstallments(studentId = 'demo-student-001') {
  const sid = studentId || 'demo-student-001';
  const storageKey =
    sid === 'demo-student-001'
      ? STORAGE_KEYS.INSTALLMENTS
      : `${STORAGE_KEYS.INSTALLMENTS}_${sid}`;

  const OVERDUE_DEMO_FLAG = 'black_aph_overdue_slice_v2';
  const PRICE_200_MIGRATION_FLAG = 'black_aph_installments_200_v1';
  const parsed = safeRead(storageKey, null);
  if (Array.isArray(parsed) && parsed.length > 0) {
    let working = parsed;
    let changed = false;

    try {
      // Migração oficial de mensalidade para R$ 200,00 (10x = R$ 2.000,00 total)
      if (sid === 'demo-student-001' && !localStorage.getItem(PRICE_200_MIGRATION_FLAG)) {
        localStorage.setItem(PRICE_200_MIGRATION_FLAG, '1');
        working = working.map((p) =>
          p.valor === 'R$ 180,00' || p.valorCentavos === 18000 || !p.valorCentavos
            ? { ...p, valor: 'R$ 200,00', valorCentavos: 20000 }
            : p
        );
        changed = true;
      }

      if (sid === 'demo-student-001' && !localStorage.getItem(OVERDUE_DEMO_FLAG)) {
        localStorage.setItem(OVERDUE_DEMO_FLAG, '1');
      }
      if (sid === 'demo-student-001' && !localStorage.getItem('black_aph_fix_future_status_v1')) {
        localStorage.setItem('black_aph_fix_future_status_v1', '1');
        working = working.map((p) => {
          if (p.status === 'atrasada' && typeof p.vencimento === 'string') {
            const [d, m, y] = p.vencimento.split('/').map(Number);
            const due = new Date(y, m - 1, d);
            const today = new Date();
            if (due > today) {
              return { ...p, status: p.numero === 5 ? 'aberta' : p.numero < 5 ? 'paga' : 'futura' };
            }
          }
          return p;
        });
        changed = true;
      }

      if (changed) {
        safeWrite(storageKey, working);
      }
    } catch {
      // ignora
    }
    return working;
  }

  const allStudents = loadAdminStudents();
  const targetStudent = allStudents.find((s) => s.id === sid);
  const paidCount =
    typeof targetStudent?.parcelasPagas === 'number'
      ? targetStudent.parcelasPagas
      : sid === 'demo-student-001'
        ? 4
        : 0;
  const hasPendingOverdue = targetStudent?.statusFinanceiro === 'Pendente';

  const seeded = PARCELAS_FINANCEIRO_DEMO.map((p, idx) => {
    let status = p.status;
    let metodo = p.metodo;
    let pagoEm = p.status === 'paga' ? `${p.vencimento} às 14:20` : '';
    if (sid !== 'demo-student-001') {
      if (idx < paidCount) {
        status = 'paga';
        metodo = idx % 3 === 1 ? 'Cartão de Crédito' : idx % 3 === 2 ? 'Dinheiro' : 'PIX';
        pagoEm = `${p.vencimento} às 14:20`;
      } else if (idx === paidCount) {
        status = hasPendingOverdue ? 'atrasada' : 'aberta';
        metodo = 'Boleto / PIX';
        pagoEm = '';
      } else {
        status = 'futura';
        metodo = 'Boleto / PIX';
        pagoEm = '';
      }
    }
    return {
      ...p,
      status,
      metodo,
      pagoEm,
      valor: 'R$ 200,00',
      valorCentavos: 20000,
      boletoFileId: '',
      boletoNome: '',
      boletoTamanho: '',
      boletoTipo: '',
      boletoDataUrl: '',
    };
  });
  try {
    if (sid === 'demo-student-001') {
      localStorage.setItem(OVERDUE_DEMO_FLAG, '1');
      localStorage.setItem(PRICE_200_MIGRATION_FLAG, '1');
      localStorage.setItem('black_aph_fix_future_status_v1', '1');
    }
  } catch {
    // ignora
  }
  return seeded;
}

export function saveStudentInstallments(list, studentId = 'demo-student-001') {
  const sid = studentId || 'demo-student-001';
  const storageKey =
    sid === 'demo-student-001'
      ? STORAGE_KEYS.INSTALLMENTS
      : `${STORAGE_KEYS.INSTALLMENTS}_${sid}`;
  safeWrite(storageKey, list);

  if (Array.isArray(list)) {
    const paidCount = list.filter((p) => p.status === 'paga').length;
    const hasOverdue = list.some((p) => p.status === 'atrasada');
    const students = loadAdminStudents();
    let studentChanged = false;
    const updatedStudents = students.map((s) => {
      if (s.id !== sid) return s;
      studentChanged = true;
      return {
        ...s,
        parcelasPagas: paidCount,
        parcelasTotal: list.length || 10,
        statusFinanceiro: hasOverdue ? 'Pendente' : 'Em dia',
      };
    });
    if (studentChanged) {
      saveAdminStudents(updatedStudents);
    }
  }
}

/* ============================================================================
   6. SOLICITAÇÕES DE LIBERAÇÃO DE CERTIFICADO (ALUNO SOLICITA → CLEVE AUTORIZA!)
   Impede emissão automática com nome errado ou pegadinha — passa pelo Cleve!
============================================================================ */
const INITIAL_CERT_REQUESTS = [
  {
    id: 'cert-req-demo-01',
    studentId: 'alu-102',
    studentName: 'JULIANA ANDRADE PEREIRA',
    studentCpf: '112.648.209-15',
    turma: 'Turma 13/02/2027 • 200h',
    modulosConcluidos: 11,
    frequenciaPct: 92,
    notaProvaPct: 95,
    status: 'pending', // 'pending' | 'approved' | 'rejected'
    requestedAt: '22/11/2026',
    reviewedAt: '',
    reviewerNote: '',
  },
];

export function loadCertificateRequests() {
  const parsed = safeRead(STORAGE_KEYS.CERT_REQUESTS, null);
  if (Array.isArray(parsed)) return parsed;
  return INITIAL_CERT_REQUESTS;
}

export function saveCertificateRequests(list) {
  safeWrite(STORAGE_KEYS.CERT_REQUESTS, list);
}

export function getStudentCertificateRequest(studentId) {
  const list = loadCertificateRequests();
  return list.find((r) => r.studentId === studentId) || null;
}

/* ============================================================================
   7. ALUNOS, DESPESAS E CHAMADA DO ADMIN (100% FOCADO EM APH 200H)
============================================================================ */
const INITIAL_ADMIN_STUDENTS = [
  {
    id: 'demo-student-001',
    nome: 'VITOR MATOS',
    cpf: '108.492.739-00',
    email: 'vitor.matos@aluno.blackaph.com.br',
    telefone: '(45) 99837-8795',
    turma: 'Turma 13/02/2027 • Sábados',
    parcelasPagas: 4,
    parcelasTotal: 10,
    frequenciaPct: 88,
    progressoPct: 100,
    statusFinanceiro: 'Em dia',
    dataMatricula: '15/01/2027',
  },
  {
    id: 'alu-102',
    nome: 'JULIANA ANDRADE PEREIRA',
    cpf: '112.648.209-15',
    email: 'juliana.andrade@email.com',
    telefone: '(45) 99912-4410',
    turma: 'Turma 13/02/2027 • Sábados',
    parcelasPagas: 5,
    parcelasTotal: 10,
    frequenciaPct: 92,
    progressoPct: 100,
    statusFinanceiro: 'Em dia',
    dataMatricula: '18/01/2027',
  },
  {
    id: 'alu-103',
    nome: 'RAFAEL MARTINS SOUZA',
    cpf: '084.312.959-40',
    email: 'rafael.martins@email.com',
    telefone: '(45) 99844-1120',
    turma: 'Turma 13/02/2027 • Sábados',
    parcelasPagas: 4,
    parcelasTotal: 10,
    frequenciaPct: 84,
    progressoPct: 73,
    statusFinanceiro: 'Em dia',
    dataMatricula: '22/01/2027',
  },
  {
    id: 'alu-104',
    nome: 'CARLOS FERREIRA LIMA',
    cpf: '059.841.339-82',
    email: 'carlos.ferreira@email.com',
    telefone: '(45) 99701-8834',
    turma: 'Turma 13/02/2027 • Sábados',
    parcelasPagas: 3,
    parcelasTotal: 10,
    frequenciaPct: 79,
    progressoPct: 64,
    statusFinanceiro: 'Pendente',
    dataMatricula: '28/01/2027',
  },
  {
    id: 'alu-105',
    nome: 'AMANDA COSTA RIBEIRO',
    cpf: '093.120.479-08',
    email: 'amanda.costa@email.com',
    telefone: '(45) 99935-6219',
    turma: 'Turma 13/02/2027 • Sábados',
    parcelasPagas: 5,
    parcelasTotal: 10,
    frequenciaPct: 95,
    progressoPct: 82,
    statusFinanceiro: 'Em dia',
    dataMatricula: '02/02/2027',
  },
  {
    id: 'alu-106',
    nome: 'DIEGO SANTOS OLIVEIRA',
    cpf: '077.450.119-63',
    email: 'diego.santos@email.com',
    telefone: '(45) 99819-3044',
    turma: 'Turma 13/02/2027 • Sábados',
    parcelasPagas: 4,
    parcelasTotal: 10,
    frequenciaPct: 81,
    progressoPct: 55,
    statusFinanceiro: 'Em dia',
    dataMatricula: '05/02/2027',
  },
];

export function loadAdminStudents() {
  const parsed = safeRead(STORAGE_KEYS.STUDENTS_ADMIN, null);
  if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  return INITIAL_ADMIN_STUDENTS;
}

export function saveAdminStudents(list) {
  safeWrite(STORAGE_KEYS.STUDENTS_ADMIN, list);
}

export function updateStudentProfileContact({
  studentId = 'demo-student-001',
  email,
  telefone,
  nome,
}) {
  const students = loadAdminStudents();
  let changed = false;
  const nextStudents = students.map((student) => {
    if (student.id !== studentId) return student;
    changed = true;
    return {
      ...student,
      ...(typeof nome === 'string' && nome.trim() ? { nome: nome.trim().toUpperCase() } : {}),
      ...(typeof email === 'string' && email.trim() ? { email: email.trim() } : {}),
      ...(typeof telefone === 'string' && telefone.trim() ? { telefone: telefone.trim() } : {}),
    };
  });

  if (changed) {
    saveAdminStudents(nextStudents);
  }

  const currentSession = loadStudentSession();
  if (currentSession && currentSession.id === studentId) {
    saveStudentSession({
      ...currentSession,
      ...(typeof nome === 'string' && nome.trim() ? { nome: nome.trim().toUpperCase() } : {}),
      ...(typeof email === 'string' && email.trim() ? { email: email.trim() } : {}),
      ...(typeof telefone === 'string' && telefone.trim() ? { telefone: telefone.trim() } : {}),
    });
  }

  return nextStudents;
}

const INITIAL_EXPENSES = [
  { id: 'exp-1', descricao: 'Aluguel Sala / Estrutura Unicesumar', categoria: 'Estrutura', valor: 1850, data: '05/06/2027' },
  { id: 'exp-2', descricao: 'Insumos de Prática (Gaze, Ataduras, Luvas, Torniquetes)', categoria: 'Materiais APH', valor: 1240, data: '08/06/2027' },
  { id: 'exp-3', descricao: 'Ajuda de Custo Equipe de Instrutores', categoria: 'Equipe', valor: 2600, data: '12/06/2027' },
  { id: 'exp-4', descricao: 'Impressão de Apostilas e Certificados Couchê', categoria: 'Gráfica', valor: 680, data: '15/06/2027' },
];

export function loadAdminExpenses() {
  const parsed = safeRead(STORAGE_KEYS.EXPENSES_ADMIN, null);
  if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  return INITIAL_EXPENSES;
}

export function saveAdminExpenses(list) {
  safeWrite(STORAGE_KEYS.EXPENSES_ADMIN, list);
}

const DEFAULT_ATTENDANCE_SEED = {
  '2027-02-13': {
    'demo-student-001': 'presente',
    'alu-102': 'presente',
    'alu-103': 'presente',
    'alu-104': 'presente',
    'alu-105': 'presente',
    'alu-106': 'presente',
  },
  '2027-02-27': {
    'demo-student-001': 'presente',
    'alu-102': 'presente',
    'alu-103': 'justificada',
    'alu-104': 'falta',
    'alu-105': 'presente',
    'alu-106': 'presente',
  },
};

const DEFAULT_CONFIRMED_DAYS = {
  '2027-02-13': { savedAt: '13/02/2027 às 17:15' },
  '2027-02-27': { savedAt: '27/02/2027 às 17:10' },
};

export function loadAttendanceMap() {
  const saved = safeRead(STORAGE_KEYS.ATTENDANCE_ADMIN, null);
  if (saved && typeof saved === 'object') {
    return { ...DEFAULT_ATTENDANCE_SEED, ...saved };
  }
  return DEFAULT_ATTENDANCE_SEED;
}

export function saveAttendanceMap(map) {
  safeWrite(STORAGE_KEYS.ATTENDANCE_ADMIN, map);
}

export function loadConfirmedAttendanceDays() {
  const saved = safeRead('black_aph_confirmed_days_v1', null);
  if (saved && typeof saved === 'object') return saved;
  return DEFAULT_CONFIRMED_DAYS;
}

export function saveConfirmedAttendanceDays(map) {
  safeWrite('black_aph_confirmed_days_v1', map);
}

export function loadAdminProfile(defaultAvatar = '') {
  const saved = safeRead(STORAGE_KEYS.ADMIN_PROFILE, null);
  if (saved && saved.nome) return saved;
  return {
    nome: 'Cleverson da Cruz',
    cargo: 'Diretor & Coordenador',
    email: 'contato@blacktreinamentosaph.com.br',
    telefone: '(45) 99986-7555',
    avatarUrl: defaultAvatar,
  };
}

export function saveAdminProfile(profile) {
  safeWrite(STORAGE_KEYS.ADMIN_PROFILE, profile);
}

/* ============================================================================
   8. AUTENTICAÇÃO DO ALUNO (PRONTA PARA PLUGAR NO SUPABASE AUTH)
============================================================================ */
export function normalizeCpfDigits(rawValue = '') {
  return String(rawValue || '').replace(/\D/g, '').slice(0, 11);
}

export function formatCpfInput(rawValue = '') {
  const digits = normalizeCpfDigits(rawValue);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

/**
 * Valida CPF brasileiro pelo algoritmo oficial (Módulo 11 — 2 dígitos verificadores)
 * e bloqueia sequências repetidas (000.000.000-00, 555.555.555-55, etc.).
 */
export function validateCpf(rawValue = '') {
  const digits = normalizeCpfDigits(rawValue);
  if (digits.length !== 11) {
    return {
      valid: false,
      reason: 'incomplete',
      digits,
      formatted: formatCpfInput(digits),
      message: 'Informe os 11 dígitos do CPF (000.000.000-00).',
    };
  }

  if (/^(\d)\1{10}$/.test(digits)) {
    return {
      valid: false,
      reason: 'repeated',
      digits,
      formatted: formatCpfInput(digits),
      message: 'CPF inválido: não é permitido usar todos os dígitos iguais.',
    };
  }

  const calcDigit = (len) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) {
      sum += Number(digits[i]) * (len + 1 - i);
    }
    const remainder = (sum * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };

  const firstCheck = calcDigit(9);
  const secondCheck = calcDigit(10);

  if (firstCheck !== Number(digits[9]) || secondCheck !== Number(digits[10])) {
    return {
      valid: false,
      reason: 'checksum',
      digits,
      formatted: formatCpfInput(digits),
      message: 'CPF inválido: os dígitos verificadores não conferem.',
    };
  }

  return {
    valid: true,
    reason: 'ok',
    digits,
    formatted: formatCpfInput(digits),
    message: 'CPF válido (dígitos verificadores OK) ✓',
  };
}

export function isValidCpf(rawValue = '') {
  return validateCpf(rawValue).valid;
}

/**
 * Gera feedback determinístico para campos de CPF (vazio, digitando, inválido, duplicado ou válido).
 */
export function getCpfFieldFeedback(rawValue = '', { studentsList = null, ignoreStudentId = null } = {}) {
  const digits = normalizeCpfDigits(rawValue);
  if (!digits.length) {
    return {
      status: 'empty',
      message: 'Formato automático: 000.000.000-00 (validação oficial de CPF)',
    };
  }
  if (digits.length < 11) {
    const remaining = 11 - digits.length;
    return {
      status: 'typing',
      message: `Digite os ${remaining} dígito${remaining > 1 ? 's' : ''} restante${remaining > 1 ? 's' : ''} do CPF`,
    };
  }

  const check = validateCpf(digits);
  if (!check.valid) {
    return {
      status: 'invalid',
      message: check.message,
    };
  }

  if (Array.isArray(studentsList)) {
    const duplicate = studentsList.find(
      (s) => s?.id !== ignoreStudentId && normalizeCpfDigits(s?.cpf) === digits
    );
    if (duplicate) {
      return {
        status: 'duplicate',
        duplicateStudentName: duplicate.nome || 'outro aluno',
        message: `CPF já cadastrado para ${duplicate.nome || 'outro aluno'}.`,
      };
    }
  }

  return {
    status: 'valid',
    message: check.message,
  };
}

export function formatPhoneInput(rawValue = '') {
  const digits = String(rawValue || '').replace(/\D/g, '').slice(0, 11);
  if (!digits) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

export function validateStrongPassword(password = '') {
  const cleaned = String(password || '').trim();
  const minLength = cleaned.length >= 6;
  const hasUppercase = /[A-ZÀ-Ý]/.test(cleaned);
  const hasSpecial = /[^A-Za-zÀ-ÿ0-9\s]/.test(cleaned);
  const missing = [];
  if (!minLength) missing.push('no mínimo 6 dígitos');
  if (!hasUppercase) missing.push('1 letra maiúscula');
  if (!hasSpecial) missing.push('1 caractere especial (ex: ! @ # $)');

  return {
    valid: minLength && hasUppercase && hasSpecial,
    checks: { minLength, hasUppercase, hasSpecial },
    error: missing.length > 0 ? `A senha deve conter ${missing.join(', ')}.` : '',
  };
}

export function getCustomStudentPassword(studentId = 'demo-student-001') {
  const map = safeRead(STORAGE_KEYS.STUDENT_PASSWORDS, {});
  return typeof map?.[studentId] === 'string' ? map[studentId] : '';
}

export function hasCustomStudentPassword(studentId = 'demo-student-001') {
  return getCustomStudentPassword(studentId).length >= 6;
}

export function saveCustomStudentPassword(studentId = 'demo-student-001', newPassword = '') {
  const cleaned = String(newPassword || '').trim();
  const check = validateStrongPassword(cleaned);
  if (!check.valid) return false;
  const map = safeRead(STORAGE_KEYS.STUDENT_PASSWORDS, {});
  safeWrite(STORAGE_KEYS.STUDENT_PASSWORDS, {
    ...(map && typeof map === 'object' ? map : {}),
    [studentId]: cleaned,
  });
  return true;
}

export async function changeStudentPassword({
  studentId = 'demo-student-001',
  currentPassword = '',
  newPassword = '',
}) {
  const next = String(newPassword || '').trim();
  const curr = String(currentPassword || '').trim();
  const strength = validateStrongPassword(next);
  if (!strength.valid) {
    return { ok: false, error: strength.error };
  }

  const activeSession = loadStudentSession();
  if (isSupabaseConfigured() && activeSession?.provider === 'supabase') {
    const res = await updateSupabasePassword(next);
    if (!res.ok) return res;
    return { ok: true };
  }

  const saved = getCustomStudentPassword(studentId);
  if (saved) {
    if (!curr) {
      return { ok: false, error: 'Informe sua senha atual para confirmar a alteração.' };
    }
    if (curr !== saved) {
      return { ok: false, error: 'A senha atual informada está incorreta.' };
    }
  }
  if (saved && next === saved) {
    return { ok: false, error: 'A nova senha precisa ser diferente da senha atual.' };
  }

  saveCustomStudentPassword(studentId, next);
  return { ok: true };
}

export async function registerStudentFirstAccess({
  identifier,
  password,
  fullName = '',
  rememberMe = true,
}) {
  const cleaned = (identifier || '').trim();
  const cleanedPassword = (password || '').trim();
  if (!cleaned || !cleanedPassword) {
    return { ok: false, error: 'Informe seu CPF ou e-mail de matrícula e a senha desejada.' };
  }
  const strength = validateStrongPassword(cleanedPassword);
  if (!strength.valid) {
    return { ok: false, error: strength.error };
  }

  if (isSupabaseConfigured()) {
    const res = await signUpStudentWithSupabase({
      identifier: cleaned,
      password: cleanedPassword,
      nome: fullName,
    });
    if (!res.ok) return res;
    if (res.needsEmailConfirmation) return res;

    const st = res.studentRow || {};
    const session = {
      id: res.profile?.aluno_id || st.id,
      nome: (fullName || st.nome || res.profile?.nome || 'ALUNO APH').toUpperCase(),
      cpf: st.cpf || (cleaned.includes('@') ? '' : cleaned),
      email: st.email || res.profile?.email || '',
      telefone: st.telefone || '',
      turma: st.turma || CURSO_OFICIAL_200H.turma,
      provider: 'supabase',
      rememberMe: Boolean(rememberMe),
      loggedAt: new Date().toISOString(),
    };
    saveStudentSession(session, rememberMe);
    return { ok: true, session };
  }

  const res = await authenticateStudent({
    identifier: cleaned,
    password: cleanedPassword,
    skipPasswordCheck: true,
    rememberMe,
  });
  if (!res.ok) return res;
  saveCustomStudentPassword(res.session.id, cleanedPassword);
  const updatedSession = {
    ...res.session,
    nome: (fullName || res.session.nome).toUpperCase(),
    ...(cleaned.includes('@') ? { email: cleaned } : {}),
  };
  updateStudentProfileContact({
    studentId: updatedSession.id,
    nome: updatedSession.nome,
    email: updatedSession.email,
  });
  saveStudentSession(updatedSession, rememberMe);
  return { ok: true, session: updatedSession };
}

export async function authenticateStudent({
  identifier,
  password,
  skipPasswordCheck = false,
  rememberMe = true,
}) {
  const cleaned = (identifier || '').trim();
  const cleanedPassword = (password || '').trim();
  if (!cleaned || !cleanedPassword) {
    return {
      ok: false,
      error: 'Informe seu CPF ou e-mail e sua senha de acesso.',
    };
  }
  const strength = validateStrongPassword(cleanedPassword);
  if (!strength.valid) {
    return {
      ok: false,
      error: strength.error,
    };
  }

  if (isSupabaseConfigured() && !skipPasswordCheck) {
    const res = await signInStudentWithSupabase({
      identifier: cleaned,
      password: cleanedPassword,
    });
    if (!res.ok) return res;
    const st = res.studentRow || {};
    const session = {
      id: res.profile?.aluno_id || st.id,
      nome: st.nome || res.profile?.nome || 'ALUNO APH',
      cpf: st.cpf || (!cleaned.includes('@') ? cleaned : ''),
      email: st.email || res.profile?.email || '',
      telefone: st.telefone || '',
      turma: st.turma || CURSO_OFICIAL_200H.turma,
      provider: 'supabase',
      rememberMe: Boolean(rememberMe),
      loggedAt: new Date().toISOString(),
    };
    saveStudentSession(session, rememberMe);
    return { ok: true, session };
  }

  const isCpf = /\d{3}/.test(cleaned) && !cleaned.includes('@');
  const students = loadAdminStudents();
  const demoStudent = students.find((s) => s.id === 'demo-student-001');
  const studentId = 'demo-student-001';

  const savedPassword = getCustomStudentPassword(studentId);
  if (!skipPasswordCheck && savedPassword && cleanedPassword !== savedPassword) {
    return {
      ok: false,
      error: 'Senha incorreta. Tente novamente ou clique em "Esqueci minha senha".',
    };
  }

  const session = {
    id: studentId,
    nome: demoStudent?.nome || 'VITOR MATOS',
    cpf: isCpf ? cleaned : demoStudent?.cpf || '108.492.739-00',
    email: demoStudent?.email || (cleaned.includes('@') ? cleaned : 'vitor.matos@aluno.blackaph.com.br'),
    telefone: demoStudent?.telefone || '(45) 99837-8795',
    turma: CURSO_OFICIAL_200H.turma,
    provider: 'demo',
    rememberMe: Boolean(rememberMe),
    loggedAt: new Date().toISOString(),
  };

  saveStudentSession(session, rememberMe);
  return { ok: true, session };
}

export function loginAsDemoStudent() {
  const students = loadAdminStudents();
  const demoStudent = students.find((s) => s.id === 'demo-student-001');
  const session = {
    id: 'demo-student-001',
    nome: demoStudent?.nome || 'VITOR MATOS',
    cpf: demoStudent?.cpf || '108.492.739-00',
    email: demoStudent?.email || 'vitor.matos@aluno.blackaph.com.br',
    telefone: demoStudent?.telefone || '(45) 99837-8795',
    turma: CURSO_OFICIAL_200H.turma,
    provider: 'demo',
    loggedAt: new Date().toISOString(),
  };
  saveStudentSession(session);
  return session;
}

export function logoutStudent() {
  saveStudentSession(null);
  if (isSupabaseConfigured()) {
    signOutSupabase();
  }
}

/* ============================================================================
   9. PRESENÇA ONLINE AUTOMÁTICA (REGRA DE 90% DE AULA ASSISTIDA)
============================================================================ */
export const ONLINE_PRESENCE_THRESHOLD_PCT = 90;

function buildDefaultOnlineAttendanceSeed() {
  const seed = {};
  const demoProgress = loadStudentProgress();
  const completedSet = new Set(demoProgress?.completedLessonIds || []);
  const alunos = loadAdminStudents();
  const baseStamp = '30/11/2026 • 10:30';

  alunos.forEach((st, stIdx) => {
    const mapForStudent = {};
    const modsDone = Number(st.modulosConcluidos || 0);

    MODULOS_200H_ESTRUTURADOS.forEach((mod, modIdx) => {
      mod.aulas.forEach((aula, aIdx) => {
        const durSec = Math.max(60, (aula.duracaoMin || 40) * 60);
        if (st.id === 'demo-student-001') {
          if (completedSet.has(aula.id)) {
            mapForStudent[aula.id] = {
              pct: 96,
              maxWatchedSec: Math.round(durSec * 0.96),
              durationSec: durSec,
              present: true,
              completedAt: baseStamp,
              updatedAt: baseStamp,
            };
          }
          return;
        }

        if (modsDone > 0 && modIdx < modsDone) {
          const pct = Math.min(100, 92 + ((stIdx + modIdx + aIdx) % 8));
          mapForStudent[aula.id] = {
            pct,
            maxWatchedSec: Math.round((durSec * pct) / 100),
            durationSec: durSec,
            present: true,
            completedAt: baseStamp,
            updatedAt: baseStamp,
          };
        } else if (modsDone > 0 && modIdx === modsDone && aIdx === 0) {
          const pct = 35 + ((stIdx * 17) % 45);
          mapForStudent[aula.id] = {
            pct,
            maxWatchedSec: Math.round((durSec * pct) / 100),
            durationSec: durSec,
            present: false,
            updatedAt: baseStamp,
          };
        }
      });
    });

    seed[st.id] = mapForStudent;
  });

  return seed;
}

export function loadOnlineAttendanceMap() {
  const saved = safeRead(STORAGE_KEYS.ONLINE_ATTENDANCE, null);
  if (saved && typeof saved === 'object' && Object.keys(saved).length > 0) {
    return saved;
  }
  const seeded = buildDefaultOnlineAttendanceSeed();
  safeWrite(STORAGE_KEYS.ONLINE_ATTENDANCE, seeded);
  return seeded;
}

export function saveOnlineAttendanceMap(map) {
  safeWrite(STORAGE_KEYS.ONLINE_ATTENDANCE, map && typeof map === 'object' ? map : {});
}

export function recordOnlineLessonProgress({
  studentId = 'demo-student-001',
  lessonId,
  watchedSec = 0,
  durationSec = 60,
  thresholdPct = ONLINE_PRESENCE_THRESHOLD_PCT,
}) {
  if (!studentId || !lessonId) return { map: loadOnlineAttendanceMap(), entry: null, justReachedPresence: false };

  const currentMap = loadOnlineAttendanceMap();
  const studentMap = { ...(currentMap[studentId] || {}) };
  const prev = studentMap[lessonId] || {
    pct: 0,
    maxWatchedSec: 0,
    durationSec: Math.max(60, durationSec),
    present: false,
  };

  const safeDur = Math.max(60, Math.round(durationSec || prev.durationSec || 60));
  const safeMax = Math.max(prev.maxWatchedSec || 0, Math.min(safeDur, Math.round(watchedSec || 0)));
  const computedPct = Math.min(100, Math.max(prev.pct || 0, Math.round((safeMax / safeDur) * 100)));
  const wasPresent = Boolean(prev.present);
  const isNowPresent = wasPresent || computedPct >= thresholdPct;

  const now = new Date();
  const stamp = `${now.toLocaleDateString('pt-BR')} • ${now.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;

  const entry = {
    pct: computedPct,
    maxWatchedSec: safeMax,
    durationSec: safeDur,
    present: isNowPresent,
    completedAt: prev.completedAt || (isNowPresent ? stamp : undefined),
    updatedAt: stamp,
  };

  const nextMap = {
    ...currentMap,
    [studentId]: {
      ...studentMap,
      [lessonId]: entry,
    },
  };
  saveOnlineAttendanceMap(nextMap);

  return {
    map: nextMap,
    entry,
    justReachedPresence: !wasPresent && isNowPresent,
  };
}

/* ============================================================================
   10. STATUS ONLINE / OFFLINE & "VISTO POR ÚLTIMO" EM TEMPO REAL (PROF ↔ ALUNO)
============================================================================ */
export const PRESENCE_ONLINE_TTL_MS = 45000;
const PRESENCE_CHANNEL_NAME = 'black_aph_live_presence_ch';

function broadcastPresenceChange() {
  try {
    if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
      const ch = new window.BroadcastChannel(PRESENCE_CHANNEL_NAME);
      ch.postMessage({ type: 'presence_updated', at: Date.now() });
      ch.close();
    }
  } catch {
    // ignora em navegadores restritos
  }
}

function buildDefaultLivePresenceSeed() {
  const now = Date.now();
  const alunos = loadAdminStudents();
  const seed = {
    'admin-cleve': {
      userId: 'admin-cleve',
      role: 'admin',
      name: 'Cleverson Black',
      isActiveTab: false,
      lastSeenMs: now - 28 * 60 * 1000,
      activity: 'Coordenação APH',
    },
  };

  const offsetsMin = [18, 95, 240, 1140, 1520, 2900];
  alunos.forEach((st, idx) => {
    const minsAgo = offsetsMin[idx % offsetsMin.length];
    seed[st.id] = {
      userId: st.id,
      role: 'student',
      name: st.nome,
      isActiveTab: false,
      lastSeenMs: now - minsAgo * 60 * 1000,
      activity: st.modulosConcluidos > 0 ? `Módulo ${String(Math.min(11, st.modulosConcluidos)).padStart(2, '0')}` : 'Portal do Aluno',
    };
  });
  return seed;
}

export function loadLivePresenceMap() {
  const saved = safeRead(STORAGE_KEYS.LIVE_PRESENCE, null);
  if (saved && typeof saved === 'object' && Object.keys(saved).length > 0) {
    return saved;
  }
  const seeded = buildDefaultLivePresenceSeed();
  safeWrite(STORAGE_KEYS.LIVE_PRESENCE, seeded);
  return seeded;
}

export function touchLivePresence({
  userId,
  role = 'student',
  name = '',
  active = true,
  activity = '',
}) {
  if (!userId) return loadLivePresenceMap();
  const map = loadLivePresenceMap();
  const prev = map[userId] || {};
  const next = {
    ...map,
    [userId]: {
      ...prev,
      userId,
      role,
      name: name || prev.name || '',
      isActiveTab: Boolean(active),
      lastSeenMs: Date.now(),
      activity: activity || prev.activity || '',
    },
  };
  safeWrite(STORAGE_KEYS.LIVE_PRESENCE, next);
  broadcastPresenceChange();
  return next;
}

export function formatLastSeenPtBr(lastSeenMs) {
  if (!lastSeenMs || !Number.isFinite(lastSeenMs)) {
    return { full: 'Ainda sem registro de acesso', short: 'Offline' };
  }
  const seen = new Date(lastSeenMs);
  const now = new Date();
  const timeStr = seen.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const sameDay =
    seen.getFullYear() === now.getFullYear() &&
    seen.getMonth() === now.getMonth() &&
    seen.getDate() === now.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    seen.getFullYear() === yesterday.getFullYear() &&
    seen.getMonth() === yesterday.getMonth() &&
    seen.getDate() === yesterday.getDate();

  if (sameDay) {
    return {
      full: `Visto por último hoje às ${timeStr}`,
      short: `Hoje às ${timeStr}`,
    };
  }
  if (isYesterday) {
    return {
      full: `Visto por último ontem às ${timeStr}`,
      short: `Ontem às ${timeStr}`,
    };
  }
  const dateStr = seen.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return {
    full: `Visto por último em ${dateStr} às ${timeStr}`,
    short: `${dateStr} às ${timeStr}`,
  };
}

export function getPresenceStatusInfo(userId, map = null, nowMs = Date.now()) {
  const source = map || loadLivePresenceMap();
  const entry = source?.[userId];
  if (!entry || !entry.lastSeenMs) {
    return {
      online: false,
      label: 'Offline • Sem acesso recente',
      shortLabel: 'Offline',
      badgeText: 'Offline',
      activity: '',
    };
  }

  const online = Boolean(entry.isActiveTab) && nowMs - entry.lastSeenMs <= PRESENCE_ONLINE_TTL_MS;
  if (online) {
    return {
      online: true,
      label: 'Online agora',
      shortLabel: 'Online agora',
      badgeText: 'Online',
      activity: entry.activity || '',
    };
  }

  const formatted = formatLastSeenPtBr(entry.lastSeenMs);
  return {
    online: false,
    label: formatted.full,
    shortLabel: formatted.short,
    badgeText: 'Offline',
    activity: entry.activity || '',
  };
}

export function resolveStudentPresenceId(studentName = '', studentsList = []) {
  const clean = String(studentName || '').trim().toLowerCase();
  if (!clean) return '';
  const match = studentsList.find((s) => String(s.nome || '').trim().toLowerCase() === clean);
  return match?.id || '';
}

export function subscribeLivePresence(onUpdate) {
  if (typeof window === 'undefined') return () => {};
  const handleStorage = (e) => {
    if (!e || e.key === STORAGE_KEYS.LIVE_PRESENCE) {
      onUpdate(loadLivePresenceMap());
    }
  };
  window.addEventListener('storage', handleStorage);

  let channel = null;
  try {
    if (typeof window.BroadcastChannel === 'function') {
      channel = new window.BroadcastChannel(PRESENCE_CHANNEL_NAME);
      channel.onmessage = () => onUpdate(loadLivePresenceMap());
    }
  } catch {
    channel = null;
  }

  return () => {
    window.removeEventListener('storage', handleStorage);
    try {
      channel?.close();
    } catch {
      // ignora
    }
  };
}
