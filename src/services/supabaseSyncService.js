/**
 * ============================================================================
 * SINCRONIZAÇÃO EM TEMPO REAL COM SUPABASE (PostgreSQL + RLS + Realtime)
 * ============================================================================
 * - Opera respeitando integralmente o crachá JWT (`auth.users`) e o RLS por usuário:
 *   • Sem login: zero leitura ou gravação de dados privados.
 *   • Admin (`role = 'admin'`): sincroniza KV administrativo + todas as tabelas relacionais.
 *   • Aluno (`role = 'student'`): lê apenas os dados compartilhados do curso e lê/escreve
 *     estritamente seus próprios registros (parcelas, presenças, atestados, dúvidas, certificado).
 * - Nunca sincroniza senhas em JSON (`black_aph_student_passwords_v1` fica bloqueado/ignorado).
 */
import { supabase, isSupabaseReady } from './supabaseClient';
import {
  getCachedAuthProfile,
  refreshAuthProfile,
  subscribeAuthProfile,
} from './supabaseAuthService';

const SYNC_KV_TABLE = 'black_sync_kv';

const ADMIN_KV_PREFIXES = [
  'black_aph_course_modules_200h_v1',
  'black_aph_admin_students_200h_v1',
  'black_aph_announcements_v1',
  'black_aph_student_justifications_v1',
  'black_aph_certificate_requests_v1',
  'black_aph_admin_expenses_v1',
  'black_aph_admin_attendance_v1',
  'black_aph_confirmed_days_v1',
  'black_aph_online_attendance_v1',
  'black_aph_live_presence_v1',
  'black_aph_lesson_comments_v1',
  'black_aph_chat_notifications_v1',
  'black_aph_admin_profile_v1',
  'black_aph_student_installments_v1',
  'black_aph_supabase_file_urls_v1',
];

const STUDENT_SCOPED_KV_PREFIXES = [
  'black_aph_online_attendance_v1_',
  'black_aph_chat_notifications_v1_',
  'black_aph_student_progress_v1_',
  'black_aph_student_notes_v1_',
  'black_aph_student_read_notices_v1_',
];

const pendingPushTimers = new Map();

function isAdminKvKey(key = '') {
  if (!key || key === 'black_aph_student_passwords_v1') return false;
  return ADMIN_KV_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}_`));
}

function isStudentWritableKvKey(key = '', alunoId = '') {
  if (!key || !alunoId) return false;
  return STUDENT_SCOPED_KV_PREFIXES.some((prefix) => key === `${prefix}${alunoId}`);
}

function writeLocalQuietly(key, dataObj) {
  try {
    const nextStr = JSON.stringify(dataObj);
    if (localStorage.getItem(key) !== nextStr) {
      localStorage.setItem(key, nextStr);
      return true;
    }
  } catch {
    // ignora quota
  }
  return false;
}

function resolveInstallmentStudentIdFromKey(key = '') {
  if (key === 'black_aph_student_installments_v1') return 'demo-student-001';
  if (key.startsWith('black_aph_student_installments_v1_')) {
    return key.slice('black_aph_student_installments_v1_'.length);
  }
  return '';
}

function readLocalStudentsList() {
  try {
    const raw = localStorage.getItem('black_aph_admin_students_200h_v1');
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function matchAlunoIdFromEntry(entry = {}, knownStudents = []) {
  if (entry.alunoId) return entry.alunoId;
  if (entry.studentId) return entry.studentId;
  const cpfDigits = String(entry.alunoCpf || entry.studentCpf || '').replace(/\D/g, '');
  const nameLower = String(entry.alunoNome || entry.studentName || '').trim().toLowerCase();
  const match = knownStudents.find(
    (s) =>
      (cpfDigits && String(s.cpf || '').replace(/\D/g, '') === cpfDigits) ||
      (nameLower && String(s.nome || '').trim().toLowerCase() === nameLower)
  );
  return match?.id || null;
}

/* ============================================================================
   ESPELHAMENTO RELACIONAL (DADOS PROTEGIDOS POR RLS POR USUÁRIO)
============================================================================ */
async function syncAlunosAdmin(studentsList = []) {
  if (!supabase || !Array.isArray(studentsList) || studentsList.length === 0) return;
  const rows = studentsList.map((st) => ({
    id: st.id,
    nome: st.nome || 'ALUNO APH',
    cpf: st.cpf || '',
    email: st.email || '',
    telefone: st.telefone || '',
    turma: st.turma || 'Turma 13/02/2027',
    status_financeiro: st.statusFinanceiro || 'Em dia',
    parcelas_pagas: Number(st.parcelasPagas || 0),
    parcelas_total: Number(st.parcelasTotal || 10),
    progresso_pct: Number(st.progressoPct || 0),
    frequencia_pct: Number(st.frequenciaPct || 100),
    modulos_concluidos: Number(st.modulosConcluidos || 0),
    data_matricula: st.dataMatricula || '13/02/2027',
    avatar_url: st.avatarUrl || '',
    ativo: true,
    updated_at: new Date().toISOString(),
  }));

  await supabase.from('alunos').upsert(rows, { onConflict: 'id' });

  // Remove no banco os alunos excluídos no Admin
  const { data: existingRows } = await supabase.from('alunos').select('id');
  if (Array.isArray(existingRows)) {
    const keepIds = new Set(rows.map((r) => r.id));
    const toDelete = existingRows.map((r) => r.id).filter((id) => !keepIds.has(id));
    if (toDelete.length > 0) {
      await supabase.from('alunos').delete().in('id', toDelete);
    }
  }
}

async function syncInstallmentsAdmin(studentId, list = []) {
  if (!supabase || !studentId || !Array.isArray(list)) return;
  const rows = list.map((p) => {
    const numStr = String(p.valor || '200').replace(/[^\d,]/g, '').replace(',', '.');
    const centavos = Math.round((parseFloat(numStr) || 200) * 100);
    return {
      id: `${studentId}-p${p.numero}`,
      aluno_id: studentId,
      numero: Number(p.numero),
      valor: p.valor || 'R$ 200,00',
      valor_centavos: Number(p.valorCentavos || centavos || 20000),
      vencimento: p.vencimento || '',
      status: p.status || 'futura',
      metodo: p.metodo || '',
      pago_em: p.pagoEm || '',
      recebido_por: p.recebidoPor || '',
      observacao_pagamento: p.observacaoPagamento || '',
      boleto_url: p.boletoDataUrl || '',
      boleto_storage_path: p.boletoStoragePath || '',
      boleto_file_id: p.boletoFileId || '',
      boleto_nome: p.boletoNome || '',
      boleto_tamanho: p.boletoTamanho || '',
      boleto_tipo: p.boletoTipo || '',
      updated_at: new Date().toISOString(),
    };
  });
  if (rows.length > 0) {
    await supabase.from('parcelas_aluno').upsert(rows, { onConflict: 'aluno_id,numero' });
  }
}

async function syncAttendanceAdmin(attendanceMap = {}) {
  if (!supabase || !attendanceMap || typeof attendanceMap !== 'object') return;
  const rows = [];
  Object.entries(attendanceMap).forEach(([dataIso, studentsMap]) => {
    if (!studentsMap || typeof studentsMap !== 'object') return;
    Object.entries(studentsMap).forEach(([alunoId, status]) => {
      if (!dataIso || !alunoId || !status) return;
      rows.push({
        data_iso: dataIso,
        aluno_id: alunoId,
        status,
        confirmado_em: new Date().toLocaleDateString('pt-BR'),
      });
    });
  });
  if (rows.length > 0) {
    await supabase.from('chamada_sabados').upsert(rows, { onConflict: 'data_iso,aluno_id' });
  }
}

async function syncJustificationsRelational(list = [], profile) {
  if (!supabase || !Array.isArray(list)) return;
  const knownStudents = readLocalStudentsList();
  const isAdmin = profile?.role === 'admin';
  const myAlunoId = profile?.aluno_id;

  const filtered = isAdmin
    ? list
    : list.filter((item) => !item.alunoId || item.alunoId === myAlunoId);

  const rows = filtered.map((item) => ({
    id: item.id,
    aluno_id: isAdmin ? matchAlunoIdFromEntry(item, knownStudents) : myAlunoId,
    aluno_nome: item.alunoNome || profile?.nome || 'Aluno APH',
    aluno_cpf: item.alunoCpf || '',
    data_aula: item.data || '',
    motivo: item.motivo || '',
    detalhes: item.detalhes || '',
    status: item.status || 'Em análise pela Secretaria',
    anexo_nome: item.anexo || '',
    anexo_url: item.anexoUrl || '',
    anexo_storage_path: item.anexoStoragePath || '',
    anexo_tipo: item.anexoTipo || '',
    anexo_file_id: item.anexoFileId || '',
    anexo_tamanho: item.anexoTamanho || '',
    enviado_em: item.enviadoEm || new Date().toLocaleDateString('pt-BR'),
  }));

  if (rows.length > 0) {
    await supabase.from('justificativas_falta').upsert(rows, { onConflict: 'id' });
  }

  if (isAdmin) {
    const { data: existing } = await supabase.from('justificativas_falta').select('id');
    if (Array.isArray(existing)) {
      const keep = new Set(rows.map((r) => r.id));
      const toDelete = existing.map((r) => r.id).filter((id) => !keep.has(id));
      if (toDelete.length > 0) {
        await supabase.from('justificativas_falta').delete().in('id', toDelete);
      }
    }
  }
}

async function syncCertRequestsRelational(list = [], profile) {
  if (!supabase || !Array.isArray(list)) return;
  const isAdmin = profile?.role === 'admin';
  const myAlunoId = profile?.aluno_id;

  const filtered = isAdmin
    ? list
    : list.filter((r) => (!r.studentId || r.studentId === myAlunoId) && r.status === 'pending');

  const rows = filtered.map((r) => ({
    id: r.id,
    aluno_id: isAdmin ? r.studentId || null : myAlunoId,
    student_name: r.studentName || profile?.nome || 'Aluno APH',
    student_cpf: r.studentCpf || '',
    turma: r.turma || 'Turma 13/02/2027 • 200h',
    modulos_concluidos: Number(r.modulosConcluidos || 0),
    frequencia_pct: Number(r.frequenciaPct || 0),
    nota_prova_pct: Number(r.notaProvaPct || 0),
    status: isAdmin ? r.status || 'pending' : 'pending',
    codigo_validacao: r.codigoValidacao || '',
    requested_at: r.requestedAt || new Date().toLocaleDateString('pt-BR'),
    approved_at: isAdmin ? r.approvedAt || '' : '',
    reviewed_at: isAdmin ? r.reviewedAt || '' : '',
    reviewer_note: isAdmin ? r.reviewerNote || '' : '',
  }));

  if (rows.length > 0) {
    await supabase.from('solicitacoes_certificado').upsert(rows, { onConflict: 'id' });
  }
}

async function syncCommentsRelational(commentsMap = {}, profile) {
  if (!supabase || !commentsMap || typeof commentsMap !== 'object') return;
  const isAdmin = profile?.role === 'admin';
  const myAlunoId = profile?.aluno_id;

  const rows = [];
  Object.entries(commentsMap).forEach(([aulaId, arr]) => {
    if (!Array.isArray(arr)) return;
    arr.forEach((c) => {
      if (!c?.id) return;
      if (!isAdmin && c.authorRole !== 'aluno') return;
      rows.push({
        id: c.id,
        aula_id: aulaId,
        modulo_numero: c.moduloNumero || '01',
        author_id: isAdmin ? c.authorId || 'admin-cleve' : myAlunoId,
        author_name: c.authorName || profile?.nome || 'Participante',
        author_role: isAdmin ? c.authorRole || 'professor' : 'aluno',
        text: c.text || '',
        parent_id: c.parentId || '',
        reply_to_name: c.replyToName || '',
        reply_to_role: c.replyToRole || '',
        reply_to_snippet: c.replyToSnippet || '',
        created_at_label: c.createdAt || new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      });
    });
  });

  if (rows.length > 0) {
    await supabase.from('comentarios_aulas').upsert(rows, { onConflict: 'id' });
  }
}

async function syncOnlineAttendanceRelational(map = {}, profile) {
  if (!supabase || !map || typeof map !== 'object') return;
  const isAdmin = profile?.role === 'admin';
  const targetStudentIds = isAdmin ? Object.keys(map) : [profile?.aluno_id].filter(Boolean);

  const rows = [];
  targetStudentIds.forEach((studentId) => {
    const lessons = map[studentId];
    if (!lessons || typeof lessons !== 'object') return;
    Object.entries(lessons).forEach(([aulaId, entry]) => {
      if (!entry) return;
      rows.push({
        aluno_id: studentId,
        aula_id: aulaId,
        pct: Number(entry.pct || 0),
        max_watched_sec: Number(entry.maxWatchedSec || 0),
        duration_sec: Math.max(60, Number(entry.durationSec || 60)),
        present: Boolean(entry.present),
        completed_at: entry.completedAt || '',
        updated_at: new Date().toISOString(),
      });
    });
  });

  if (rows.length > 0) {
    await supabase.from('presenca_online_aulas').upsert(rows, { onConflict: 'aluno_id,aula_id' });
  }
}

async function syncLivePresenceRelational(map = {}, profile) {
  if (!supabase || !map || typeof map !== 'object') return;
  const isAdmin = profile?.role === 'admin';
  const rows = [];

  if (isAdmin && map['admin-cleve']) {
    const e = map['admin-cleve'];
    rows.push({
      user_id: 'admin-cleve',
      role: 'admin',
      name: e.name || 'Cleverson Black',
      is_active_tab: Boolean(e.isActiveTab),
      last_seen_ms: Number(e.lastSeenMs || Date.now()),
      activity: e.activity || '',
      updated_at: new Date().toISOString(),
    });
  } else if (!isAdmin && profile?.aluno_id && map[profile.aluno_id]) {
    const e = map[profile.aluno_id];
    rows.push({
      user_id: `student:${profile.aluno_id}`,
      role: 'student',
      name: e.name || profile.nome || 'Aluno APH',
      is_active_tab: Boolean(e.isActiveTab),
      last_seen_ms: Number(e.lastSeenMs || Date.now()),
      activity: e.activity || '',
      updated_at: new Date().toISOString(),
    });
  }

  if (rows.length > 0) {
    await supabase.from('presenca_ao_vivo').upsert(rows, { onConflict: 'user_id' });
  }
}

/* ============================================================================
   PUSH DE CHAVES (PROTEGIDO PELO PERFIL ATIVO DO USUÁRIO)
============================================================================ */
export function queueSupabaseKeyPush(key, value) {
  if (!isSupabaseReady() || !supabase || key === 'black_aph_student_passwords_v1') return;

  const profile = getCachedAuthProfile();
  if (!profile?.authenticated || !profile?.enrolled) return;

  const isAdmin = profile.role === 'admin';
  const myAlunoId = profile.aluno_id || '';

  const prevTimer = pendingPushTimers.get(key);
  if (prevTimer) window.clearTimeout(prevTimer);

  const delayMs = key === 'black_aph_live_presence_v1' ? 1200 : 350;
  const timer = window.setTimeout(async () => {
    pendingPushTimers.delete(key);
    try {
      // 1. Admin sincroniza chaves KV autorizadas + tabelas relacionais espelho
      if (isAdmin && isAdminKvKey(key)) {
        await supabase.from(SYNC_KV_TABLE).upsert(
          { key, payload: value ?? null, updated_at: new Date().toISOString() },
          { onConflict: 'key' }
        );
      } else if (!isAdmin && isStudentWritableKvKey(key, myAlunoId)) {
        await supabase.from(SYNC_KV_TABLE).upsert(
          { key, payload: value ?? null, updated_at: new Date().toISOString() },
          { onConflict: 'key' }
        );
      }

      // 2. Espelhamento relacional seguro conforme papel
      if (isAdmin && key === 'black_aph_admin_students_200h_v1') {
        await syncAlunosAdmin(value);
      } else if (isAdmin && resolveInstallmentStudentIdFromKey(key)) {
        await syncInstallmentsAdmin(resolveInstallmentStudentIdFromKey(key), value);
      } else if (isAdmin && key === 'black_aph_admin_attendance_v1') {
        await syncAttendanceAdmin(value);
      } else if (key === 'black_aph_student_justifications_v1') {
        await syncJustificationsRelational(value, profile);
      } else if (key === 'black_aph_certificate_requests_v1') {
        await syncCertRequestsRelational(value, profile);
      } else if (key === 'black_aph_lesson_comments_v1') {
        await syncCommentsRelational(value, profile);
      } else if (key === 'black_aph_online_attendance_v1') {
        await syncOnlineAttendanceRelational(value, profile);
      } else if (key === 'black_aph_live_presence_v1') {
        await syncLivePresenceRelational(value, profile);
      }
    } catch {
      // Silencioso para não travar a UI em offline/queda momentânea
    }
  }, delayMs);

  pendingPushTimers.set(key, timer);
}

/* ============================================================================
   HIDRATAÇÃO + REALTIME POR USUÁRIO (CHAMADA QUANDO SESSÃO É VALIDADA)
============================================================================ */
async function hydrateFromRelationalTables(profile) {
  if (!supabase || !profile?.authenticated || !profile?.enrolled) return false;
  let changed = false;

  try {
    // 1. Justificativas & Atestados (RLS filtra por aluno automaticamente)
    const { data: justRows } = await supabase
      .from('justificativas_falta')
      .select(
        'id, aluno_id, aluno_nome, aluno_cpf, data_aula, motivo, detalhes, status, anexo_nome, anexo_url, anexo_storage_path, anexo_tipo, anexo_file_id, anexo_tamanho, enviado_em, created_at'
      )
      .order('created_at', { ascending: false });

    if (Array.isArray(justRows) && justRows.length > 0) {
      const mapped = justRows.map((r) => ({
        id: r.id,
        alunoId: r.aluno_id || '',
        alunoNome: r.aluno_nome,
        alunoCpf: r.aluno_cpf || '',
        data: r.data_aula,
        motivo: r.motivo,
        detalhes: r.detalhes || '',
        status: r.status,
        anexo: r.anexo_nome || '',
        anexoUrl: r.anexo_url || '',
        anexoStoragePath: r.anexo_storage_path || '',
        anexoTipo: r.anexo_tipo || '',
        anexoFileId: r.anexo_file_id || '',
        anexoTamanho: r.anexo_tamanho || '',
        enviadoEm: r.enviado_em || '',
      }));
      if (writeLocalQuietly('black_aph_student_justifications_v1', mapped)) changed = true;
    }

    // 2. Solicitações de Certificado
    const { data: certRows } = await supabase
      .from('solicitacoes_certificado')
      .select(
        'id, aluno_id, student_name, student_cpf, turma, modulos_concluidos, frequencia_pct, nota_prova_pct, status, codigo_validacao, requested_at, approved_at, reviewed_at, reviewer_note'
      );

    if (Array.isArray(certRows) && certRows.length > 0) {
      const mapped = certRows.map((r) => ({
        id: r.id,
        studentId: r.aluno_id || '',
        studentName: r.student_name,
        studentCpf: r.student_cpf,
        turma: r.turma || 'Turma 13/02/2027 • 200h',
        modulosConcluidos: r.modulos_concluidos,
        frequenciaPct: r.frequencia_pct,
        notaProvaPct: r.nota_prova_pct,
        status: r.status,
        codigoValidacao: r.codigo_validacao || '',
        requestedAt: r.requested_at,
        approvedAt: r.approved_at || '',
        reviewedAt: r.reviewed_at || '',
        reviewerNote: r.reviewer_note || '',
      }));
      if (writeLocalQuietly('black_aph_certificate_requests_v1', mapped)) changed = true;
    }

    // 3. Dúvidas & Comentários das Aulas
    const { data: commentRows } = await supabase
      .from('comentarios_aulas')
      .select('*')
      .order('created_at', { ascending: true });

    if (Array.isArray(commentRows) && commentRows.length > 0) {
      const grouped = {};
      commentRows.forEach((r) => {
        if (!grouped[r.aula_id]) grouped[r.aula_id] = [];
        grouped[r.aula_id].push({
          id: r.id,
          aulaId: r.aula_id,
          moduloNumero: r.modulo_numero || '01',
          authorId: r.author_id || '',
          authorName: r.author_name,
          authorRole: r.author_role,
          text: r.text,
          parentId: r.parent_id || '',
          replyToName: r.reply_to_name || '',
          replyToRole: r.reply_to_role || '',
          replyToSnippet: r.reply_to_snippet || '',
          createdAt: r.created_at_label,
        });
      });
      if (writeLocalQuietly('black_aph_lesson_comments_v1', grouped)) changed = true;
    }

    // 4. Presença Online Automática (90%)
    const { data: onlineRows } = await supabase.from('presenca_online_aulas').select('*');
    if (Array.isArray(onlineRows) && onlineRows.length > 0) {
      let base = {};
      try {
        const raw = localStorage.getItem('black_aph_online_attendance_v1');
        base = raw ? JSON.parse(raw) : {};
      } catch {
        base = {};
      }
      const next = { ...base };
      onlineRows.forEach((r) => {
        if (!next[r.aluno_id]) next[r.aluno_id] = {};
        next[r.aluno_id][r.aula_id] = {
          pct: r.pct,
          maxWatchedSec: r.max_watched_sec,
          durationSec: r.duration_sec,
          present: r.present,
          completedAt: r.completed_at || undefined,
          updatedAt: r.updated_at || '',
        };
      });
      if (writeLocalQuietly('black_aph_online_attendance_v1', next)) changed = true;
    }

    // 5. Presença ao Vivo (Online / Visto por último)
    const { data: presenceRows } = await supabase.from('presenca_ao_vivo').select('*');
    if (Array.isArray(presenceRows) && presenceRows.length > 0) {
      let base = {};
      try {
        const raw = localStorage.getItem('black_aph_live_presence_v1');
        base = raw ? JSON.parse(raw) : {};
      } catch {
        base = {};
      }
      const next = { ...base };
      presenceRows.forEach((r) => {
        const key = r.user_id?.startsWith('student:')
          ? r.user_id.slice('student:'.length)
          : r.user_id;
        if (!key) return;
        next[key] = {
          userId: key,
          role: r.role,
          name: r.name,
          isActiveTab: r.is_active_tab,
          lastSeenMs: Number(r.last_seen_ms || 0),
          activity: r.activity || '',
        };
      });
      if (writeLocalQuietly('black_aph_live_presence_v1', next)) changed = true;
    }

    // 6. Parcelas do próprio aluno (quando estudante logado)
    if (profile.role === 'student' && profile.aluno_id) {
      const { data: instRows } = await supabase
        .from('parcelas_aluno')
        .select('*')
        .order('numero', { ascending: true });
      if (Array.isArray(instRows) && instRows.length > 0) {
        const mappedInst = instRows.map((p) => ({
          numero: p.numero,
          valor: p.valor,
          valorCentavos: p.valor_centavos,
          vencimento: p.vencimento,
          status: p.status,
          metodo: p.metodo || '',
          pagoEm: p.pago_em || '',
          recebidoPor: p.recebido_por || '',
          observacaoPagamento: p.observacao_pagamento || '',
          boletoDataUrl: p.boleto_url || '',
          boletoStoragePath: p.boleto_storage_path || '',
          boletoFileId: p.boleto_file_id || '',
          boletoNome: p.boleto_nome || '',
          boletoTamanho: p.boleto_tamanho || '',
          boletoTipo: p.boleto_tipo || '',
        }));
        const key =
          profile.aluno_id === 'demo-student-001'
            ? 'black_aph_student_installments_v1'
            : `black_aph_student_installments_v1_${profile.aluno_id}`;
        if (writeLocalQuietly(key, mappedInst)) changed = true;
      }
    }

    // 7. Se for Admin no primeiro acesso e `public.alunos` ainda estiver vazia, semeia automaticamente
    if (profile.role === 'admin') {
      const { data: existingAlunos } = await supabase.from('alunos').select('id').limit(1);
      if (Array.isArray(existingAlunos) && existingAlunos.length === 0) {
        const localStudents = readLocalStudentsList();
        if (localStudents.length > 0) {
          await syncAlunosAdmin(localStudents);
        }
      }
    }
  } catch {
    // silencioso
  }

  return changed;
}

export function startSupabaseCloudSync() {
  if (!isSupabaseReady() || !supabase) return () => {};

  let active = true;
  let activeChannels = [];

  const cleanupChannels = () => {
    activeChannels.forEach((ch) => {
      try {
        supabase.removeChannel(ch);
      } catch {
        // ignora
      }
    });
    activeChannels = [];
  };

  const runScopedSync = async (profile) => {
    cleanupChannels();
    if (!active || !profile?.authenticated || !profile?.enrolled) return;

    let changed = false;
    try {
      const { data, error } = await supabase.from(SYNC_KV_TABLE).select('key, payload');
      if (!active) return;
      if (!error && Array.isArray(data)) {
        data.forEach((row) => {
          if (!row?.key || row.key === 'black_aph_student_passwords_v1') return;
          if (writeLocalQuietly(row.key, row.payload)) changed = true;
        });
      }
    } catch {
      // ignora
    }

    const relChanged = await hydrateFromRelationalTables(profile);
    if (relChanged) changed = true;

    if (changed && active) {
      window.dispatchEvent(new Event('storage'));
    }

    // Realtime para KV + tabelas relacionais autorizadas pelo RLS
    const kvChannel = supabase
      .channel(`black-aph-kv-${profile.user_id || 'anon'}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: SYNC_KV_TABLE },
        (payload) => {
          if (!active) return;
          const row = payload?.new;
          if (!row?.key || row.key === 'black_aph_student_passwords_v1') return;
          if (writeLocalQuietly(row.key, row.payload)) {
            window.dispatchEvent(new Event('storage'));
          }
        }
      )
      .subscribe();

    const relChannel = supabase
      .channel(`black-aph-rel-${profile.user_id || 'anon'}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'justificativas_falta' },
        async () => {
          if (active && (await hydrateFromRelationalTables(profile))) {
            window.dispatchEvent(new Event('storage'));
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'solicitacoes_certificado' },
        async () => {
          if (active && (await hydrateFromRelationalTables(profile))) {
            window.dispatchEvent(new Event('storage'));
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'comentarios_aulas' },
        async () => {
          if (active && (await hydrateFromRelationalTables(profile))) {
            window.dispatchEvent(new Event('storage'));
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'presenca_ao_vivo' },
        async () => {
          if (active && (await hydrateFromRelationalTables(profile))) {
            window.dispatchEvent(new Event('storage'));
          }
        }
      )
      .subscribe();

    activeChannels = [kvChannel, relChannel];
  };

  refreshAuthProfile().then((prof) => {
    if (active && prof?.authenticated && prof?.enrolled) {
      runScopedSync(prof);
    }
  });

  const unsubProfile = subscribeAuthProfile((prof) => {
    if (!active) return;
    if (prof?.authenticated && prof?.enrolled) {
      runScopedSync(prof);
    } else {
      cleanupChannels();
    }
  });

  return () => {
    active = false;
    unsubProfile();
    cleanupChannels();
  };
}
