/**
 * ============================================================================
 * SINCRONIZAÇÃO EM TEMPO REAL COM SUPABASE (PostgreSQL + Realtime)
 * ============================================================================
 * - Mantém todas as chaves compartilhadas entre Landing Page, Portal do Aluno
 *   e Painel Administrativo sincronizadas na nuvem (`public.black_sync_kv`).
 * - Quando `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` não estão no `.env`,
 *   opera em modo silencioso no-op (fallback localStore).
 */
import { supabase, isSupabaseReady } from './supabaseClient';

const SYNC_KV_TABLE = 'black_sync_kv';

const SYNCED_PREFIXES = [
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
  'black_aph_student_passwords_v1',
  'black_aph_student_installments_v1',
  'black_aph_supabase_file_urls_v1',
];

const pendingPushTimers = new Map();

function isSyncableKey(key = '') {
  return SYNCED_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}_`));
}

export function queueSupabaseKeyPush(key, value) {
  if (!isSupabaseReady() || !supabase || !isSyncableKey(key)) return;

  const prevTimer = pendingPushTimers.get(key);
  if (prevTimer) window.clearTimeout(prevTimer);

  const delayMs = key === 'black_aph_live_presence_v1' ? 1200 : 350;
  const timer = window.setTimeout(async () => {
    pendingPushTimers.delete(key);
    try {
      await supabase.from(SYNC_KV_TABLE).upsert(
        {
          key,
          payload: value ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    } catch {
      // Silencioso para nunca travar a UI se a tabela ainda não tiver sido criada
    }
  }, delayMs);

  pendingPushTimers.set(key, timer);
}

/**
 * Hidrata o cache local com os registros atuais do Supabase e escuta alterações
 * em tempo real de qualquer outro dispositivo (Aluno <-> Admin).
 */
export function startSupabaseCloudSync() {
  if (!isSupabaseReady() || !supabase) return () => {};

  let active = true;

  (async () => {
    try {
      const { data, error } = await supabase.from(SYNC_KV_TABLE).select('key, payload');
      if (!active || error || !Array.isArray(data)) return;

      let changed = false;
      data.forEach((row) => {
        if (!row?.key || !isSyncableKey(row.key)) return;
        try {
          const incomingStr = JSON.stringify(row.payload);
          const currentStr = localStorage.getItem(row.key);
          if (incomingStr && incomingStr !== currentStr) {
            localStorage.setItem(row.key, incomingStr);
            changed = true;
          }
        } catch {
          // ignora erro de JSON/quota
        }
      });

      if (changed && active) {
        window.dispatchEvent(new Event('storage'));
      }
    } catch {
      // tabela ainda não provisionada no SQL Editor
    }
  })();

  const channel = supabase
    .channel('black-aph-realtime-kv')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: SYNC_KV_TABLE },
      (payload) => {
        if (!active) return;
        const row = payload?.new;
        if (!row?.key || !isSyncableKey(row.key)) return;
        try {
          const nextStr = JSON.stringify(row.payload);
          if (localStorage.getItem(row.key) !== nextStr) {
            localStorage.setItem(row.key, nextStr);
            window.dispatchEvent(new Event('storage'));
          }
        } catch {
          // ignora
        }
      }
    )
    .subscribe();

  return () => {
    active = false;
    try {
      supabase.removeChannel(channel);
    } catch {
      // ignora
    }
  };
}
