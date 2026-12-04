/**
 * ============================================================================
 * SERVIÇO OFICIAL DE AUTENTICAÇÃO — SUPABASE AUTH + PERFIS RLS
 * ============================================================================
 * - Autentica Administradores (`admin_emails`) e Alunos matriculados (`alunos`).
 * - Sincroniza o crachá JWT do usuário com `public.sync_my_profile()`.
 * - Nenhuma senha fica salva em texto no navegador ou tabela pública.
 */
import { supabase, isSupabaseReady } from './supabaseClient';

let cachedProfile = null;
const profileListeners = new Set();

function notifyProfileListeners(profile) {
  cachedProfile = profile || null;
  profileListeners.forEach((cb) => {
    try {
      cb(cachedProfile);
    } catch {
      // ignora erro em listener isolado
    }
  });
}

export function getCachedAuthProfile() {
  return cachedProfile;
}

export function subscribeAuthProfile(callback) {
  if (typeof callback !== 'function') return () => {};
  profileListeners.add(callback);
  return () => {
    profileListeners.delete(callback);
  };
}

function maskEmailAddress(email = '') {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 1) return clean;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***${domain}`;
}

function sanitizeSupabaseError(rawMessage = '', fallback = 'Não foi possível concluir a operação no servidor.') {
  const msg = String(rawMessage || '').toLowerCase();
  if (!msg) return fallback;
  if (msg.includes('rate limit') || msg.includes('too many requests') || msg.includes('muitas tentativas')) {
    return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
  }
  if (msg.includes('network') || msg.includes('fetch')) {
    return 'Falha de conexão com o servidor. Verifique sua internet e tente novamente.';
  }
  if (msg.includes('row-level security') || msg.includes('permission denied') || msg.includes('not authorized')) {
    return 'Acesso não autorizado para esta operação.';
  }
  if (msg.includes('duplicate key') || msg.includes('unique constraint')) {
    return 'Já existe um registro cadastrado com estes dados.';
  }
  return fallback;
}

function translateAuthError(rawMessage = '') {
  const msg = String(rawMessage || '').toLowerCase();
  if (msg.includes('invalid login credentials')) {
    return 'E-mail ou senha incorretos. Confira seus dados ou use "Esqueci minha senha".';
  }
  if (msg.includes('email not confirmed')) {
    return 'Seu e-mail ainda não foi confirmado. Abra sua caixa de entrada e clique no link de confirmação.';
  }
  if (msg.includes('user already registered')) {
    return 'Este e-mail já possui senha cadastrada. Use a aba "Já tenho acesso" ou "Esqueci minha senha".';
  }
  if (msg.includes('password should be at least')) {
    return 'A senha deve ter pelo menos 6 caracteres.';
  }
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Muitas tentativas seguidas. Aguarde alguns instantes antes de tentar novamente.';
  }
  if (msg.includes('network') || msg.includes('fetch')) {
    return 'Falha de conexão com o servidor. Verifique sua internet e tente novamente.';
  }
  return 'Não foi possível concluir a autenticação. Tente novamente.';
}

export async function refreshAuthProfile() {
  if (!isSupabaseReady() || !supabase) {
    notifyProfileListeners(null);
    return null;
  }
  try {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData?.user) {
      notifyProfileListeners(null);
      return null;
    }

    const { data, error } = await supabase.rpc('sync_my_profile');
    if (error || !data?.authenticated) {
      const schemaMissing = Boolean(error);
      notifyProfileListeners(null);
      return schemaMissing ? { authenticated: false, needsSchemaUpgrade: true } : null;
    }

    notifyProfileListeners(data);
    return data;
  } catch {
    notifyProfileListeners(null);
    return null;
  }
}

export async function signInAdminWithSupabase({ email, password }) {
  if (!isSupabaseReady() || !supabase) {
    return { ok: false, error: 'Supabase não está configurado neste ambiente.' };
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password) {
    return { ok: false, error: 'Informe seu e-mail e senha de administrador.' };
  }

  const { error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });

  if (error) {
    return { ok: false, error: translateAuthError(error.message) };
  }

  const profile = await refreshAuthProfile();
  if (profile?.needsSchemaUpgrade) {
    await supabase.auth.signOut();
    notifyProfileListeners(null);
    return {
      ok: false,
      error:
        'A tabela de permissões (RLS) ainda não foi aplicada no Supabase. Execute o arquivo supabase_auth_rls.sql no SQL Editor.',
    };
  }

  if (profile?.role !== 'admin') {
    await supabase.auth.signOut();
    notifyProfileListeners(null);
    return {
      ok: false,
      error:
        'Este e-mail não está cadastrado como Administrador autorizado (`admin_emails`).',
    };
  }

  return { ok: true, profile };
}

export async function signUpAdminWithSupabase({ email, password, nome = '' }) {
  if (!isSupabaseReady() || !supabase) {
    return { ok: false, error: 'Supabase não está configurado neste ambiente.' };
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password) {
    return { ok: false, error: 'Informe e-mail e senha.' };
  }

  const redirectUrl = `${window.location.origin}/?view=admin`;
  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: { nome: nome.trim() || 'Administrador BLACK' },
      emailRedirectTo: redirectUrl,
    },
  });

  if (error) {
    return { ok: false, error: translateAuthError(error.message) };
  }

  if (data?.session) {
    const profile = await refreshAuthProfile();
    if (profile?.role !== 'admin') {
      await supabase.auth.signOut();
      notifyProfileListeners(null);
      return {
        ok: false,
        error:
          'Conta criada, mas este e-mail ainda não foi liberado em `admin_emails` no Supabase.',
      };
    }
    return { ok: true, needsEmailConfirmation: false, profile };
  }

  return {
    ok: true,
    needsEmailConfirmation: true,
    message:
      'Cadastro iniciado! Enviamos um link de confirmação para o seu e-mail. Confirme lá e depois volte aqui em "Já tenho acesso".',
  };
}

export async function checkStudentEnrollmentRemote(identifier) {
  if (!isSupabaseReady() || !supabase) {
    return { enrolled: false, unavailable: true };
  }
  try {
    const { data, error } = await supabase.rpc('check_student_enrollment', {
      p_identifier: String(identifier || '').trim(),
    });
    if (error) {
      return {
        enrolled: false,
        error: sanitizeSupabaseError(error.message, 'Não foi possível verificar a matrícula no momento.'),
      };
    }
    return data || { enrolled: false };
  } catch {
    return { enrolled: false, error: 'Erro de conexão ao verificar matrícula.' };
  }
}

export async function fetchMyStudentRow(preferredEmail = '') {
  if (!isSupabaseReady() || !supabase) return null;
  try {
    const cleanEmail = String(preferredEmail || '').trim().toLowerCase();
    let query = supabase
      .from('alunos')
      .select(
        'id, nome, cpf, email, telefone, turma, status_financeiro, parcelas_pagas, parcelas_total, progresso_pct, frequencia_pct, modulos_concluidos, data_matricula, avatar_url, ativo'
      );
    if (cleanEmail) {
      query = query.ilike('email', cleanEmail);
    }
    const { data, error } = await query.limit(1).maybeSingle();
    if (error || !data) return null;
    return {
      id: data.id,
      nome: data.nome,
      cpf: data.cpf,
      email: data.email,
      telefone: data.telefone,
      turma: data.turma,
      statusFinanceiro: data.status_financeiro,
      parcelasPagas: data.parcelas_pagas,
      parcelasTotal: data.parcelas_total,
      progressoPct: data.progresso_pct,
      frequenciaPct: data.frequencia_pct,
      modulosConcluidos: data.modulos_concluidos,
      dataMatricula: data.data_matricula,
      avatarUrl: data.avatar_url || '',
    };
  } catch {
    return null;
  }
}

export async function signInStudentWithSupabase({ identifier, password }) {
  if (!isSupabaseReady() || !supabase) {
    return { ok: false, error: 'Supabase não está configurado.' };
  }
  const clean = String(identifier || '').trim();
  if (!clean || !password) {
    return { ok: false, error: 'Informe seu CPF ou e-mail e sua senha.' };
  }

  let loginEmail = clean.includes('@') ? clean.toLowerCase() : '';
  if (!loginEmail) {
    const check = await checkStudentEnrollmentRemote(clean);
    if (!check?.enrolled || !check?.email) {
      return {
        ok: false,
        error:
          'CPF não encontrado nas matrículas ativas. Confira os números ou entre com seu e-mail.',
      };
    }
    loginEmail = check.email;
  }

  const { error } = await supabase.auth.signInWithPassword({
    email: loginEmail,
    password,
  });

  if (error) {
    const msgLower = String(error.message || '').toLowerCase();
    if (msgLower.includes('invalid login credentials')) {
      return {
        ok: false,
        error:
          'CPF/e-mail ou senha incorretos. Se você acabou de ser matriculado e ainda não criou sua senha, clique na aba "Primeiro Acesso" acima para ativar sua conta.',
      };
    }
    return { ok: false, error: translateAuthError(error.message) };
  }

  const profile = await refreshAuthProfile();
  if (!profile?.enrolled) {
    await supabase.auth.signOut();
    notifyProfileListeners(null);
    return {
      ok: false,
      error:
        'Não encontramos matrícula ativa vinculada a este e-mail. Fale com a coordenação.',
    };
  }

  const studentRow = await fetchMyStudentRow(loginEmail);
  return { ok: true, profile, studentRow };
}

export async function signUpStudentWithSupabase({ identifier, password, nome = '' }) {
  if (!isSupabaseReady() || !supabase) {
    return { ok: false, error: 'Supabase não está configurado.' };
  }
  const check = await checkStudentEnrollmentRemote(identifier);
  if (!check?.enrolled || !check?.email) {
    return {
      ok: false,
      error:
        'Não encontramos matrícula ativa para este CPF/e-mail. Solicite à coordenação o cadastro do seu e-mail antes do Primeiro Acesso.',
    };
  }

  const redirectUrl = `${window.location.origin}/?view=aluno`;
  const { data, error } = await supabase.auth.signUp({
    email: check.email,
    password,
    options: {
      data: { nome: nome.trim() || check.nome || 'Aluno APH' },
      emailRedirectTo: redirectUrl,
    },
  });

  if (error) {
    return { ok: false, error: translateAuthError(error.message) };
  }

  if (data?.session) {
    const profile = await refreshAuthProfile();
    const studentRow = await fetchMyStudentRow(check.email);
    return { ok: true, needsEmailConfirmation: false, profile, studentRow };
  }

  const masked = check.masked_email || maskEmailAddress(check.email);
  return {
    ok: true,
    needsEmailConfirmation: true,
    email: masked,
    message: `Cadastro ativado para ${masked}! Confirme o link enviado ao seu e-mail e volte para entrar.`,
  };
}

export async function requestSupabasePasswordReset({ email, view = 'aluno' }) {
  if (!isSupabaseReady() || !supabase) {
    return { ok: false, error: 'Supabase não está configurado.' };
  }
  const clean = String(email || '').trim();
  const typedEmail = clean.includes('@');
  let targetEmail = typedEmail ? clean.toLowerCase() : '';
  let maskedTarget = typedEmail ? targetEmail : '';
  if (!targetEmail && view === 'aluno') {
    const check = await checkStudentEnrollmentRemote(clean);
    if (check?.error) {
      return { ok: false, error: check.error };
    }
    targetEmail = check?.email || '';
    maskedTarget = check?.masked_email || maskEmailAddress(targetEmail);
  }
  if (!targetEmail) {
    return {
      ok: false,
      error: 'Informe um e-mail válido (ou CPF matriculado) para receber o link de redefinição.',
    };
  }

  const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
    redirectTo: `${window.location.origin}/?view=${view}`,
  });
  if (error) {
    return { ok: false, error: translateAuthError(error.message) };
  }
  return { ok: true, email: maskedTarget || maskEmailAddress(targetEmail) };
}

export async function updateSupabasePassword(newPassword) {
  if (!isSupabaseReady() || !supabase) {
    return { ok: false, error: 'Supabase não está configurado.' };
  }
  const { error } = await supabase.auth.updateUser({
    password: String(newPassword || '').trim(),
  });
  if (error) {
    return { ok: false, error: translateAuthError(error.message) };
  }
  return { ok: true };
}

export async function signOutSupabase() {
  if (!isSupabaseReady() || !supabase) {
    notifyProfileListeners(null);
    return;
  }
  try {
    await supabase.auth.signOut();
  } catch {
    // ignora
  }
  notifyProfileListeners(null);
}

export async function listAdminEmailsRemote() {
  if (!isSupabaseReady() || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from('admin_emails')
      .select('email, nome, created_at')
      .order('created_at', { ascending: true });
    if (error || !Array.isArray(data)) return [];
    return data;
  } catch {
    return [];
  }
}

export async function addAdminEmailRemote({ email, nome = 'Instrutor / Admin' }) {
  if (!isSupabaseReady() || !supabase) {
    return { ok: false, error: 'Supabase não configurado.' };
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { ok: false, error: 'Informe um e-mail válido.' };
  }
  const { error } = await supabase.from('admin_emails').upsert(
    {
      email: cleanEmail,
      nome: String(nome || '').trim() || 'Administrador BLACK',
    },
    { onConflict: 'email' }
  );
  if (error) {
    return { ok: false, error: sanitizeSupabaseError(error.message, 'Não foi possível salvar o e-mail de administrador.') };
  }
  return { ok: true };
}

export async function removeAdminEmailRemote(email) {
  if (!isSupabaseReady() || !supabase) {
    return { ok: false, error: 'Supabase não configurado.' };
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const { error } = await supabase.from('admin_emails').delete().eq('email', cleanEmail);
  if (error) {
    return { ok: false, error: sanitizeSupabaseError(error.message, 'Não foi possível remover o administrador.') };
  }
  return { ok: true };
}

export function subscribeSupabaseAuthChanges(onAuthUpdate) {
  if (!isSupabaseReady() || !supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange(async (event) => {
    if (event === 'PASSWORD_RECOVERY') {
      onAuthUpdate?.({ event: 'PASSWORD_RECOVERY', profile: cachedProfile });
      return;
    }
    if (event === 'SIGNED_OUT') {
      notifyProfileListeners(null);
      onAuthUpdate?.({ event, profile: null });
      return;
    }
    if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
      const profile = await refreshAuthProfile();
      onAuthUpdate?.({ event, profile });
    }
  });
  return () => {
    try {
      data?.subscription?.unsubscribe();
    } catch {
      // ignora
    }
  };
}
