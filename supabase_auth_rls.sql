-- ============================================================================
-- BLACK TREINAMENTOS RESGATE & APH — UPGRADE DE SEGURANÇA (SUPABASE AUTH + RLS)
-- ============================================================================
-- Como aplicar:
--   1. Abra o SQL Editor do seu projeto no Supabase Dashboard.
--   2. Cole todo este script e clique em RUN.
--   3. Ele é idempotente (pode ser executado com segurança mais de uma vez).
-- ============================================================================

-- 1. LISTA OFICIAL DE E-MAILS ADMINISTRADORES (CONTROLE NO BANCO, IMUNE A FRAUDE)
create table if not exists public.admin_emails (
  email text primary key,
  nome text not null default 'Administrador BLACK',
  created_at timestamptz not null default now()
);

-- Admin inicial solicitado: vitordematos2016@gmail.com
-- Depois você pode adicionar o e-mail do professor direto pelo Painel Admin ou aqui.
insert into public.admin_emails (email, nome)
values ('vitordematos2016@gmail.com', 'Vitor Matos (Admin Inicial)')
on conflict (email) do nothing;

-- 1B. COLUNAS EXTRAS PARA ESPELHAMENTO 1:1 COM PORTAL DO ALUNO E ADMIN
alter table public.justificativas_falta
  add column if not exists anexo_file_id text default '',
  add column if not exists anexo_tamanho text default '',
  add column if not exists enviado_em text default '';

alter table public.parcelas_aluno
  add column if not exists boleto_file_id text default '';

alter table public.solicitacoes_certificado
  add column if not exists turma text default '',
  add column if not exists reviewed_at text default '',
  add column if not exists reviewer_note text default '';

-- 2. PERFIS DE ACESSO VINCULADOS AO SUPABASE AUTH (`auth.users`)
create table if not exists public.perfis_acesso (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  role text not null check (role in ('admin', 'student')),
  aluno_id text references public.alunos(id) on delete set null,
  nome text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Remover chave antiga de senhas em JSON da tabela KV (senhas agora ficam só no Supabase Auth)
delete from public.black_sync_kv where key = 'black_aph_student_passwords_v1';

-- 3. FUNÇÕES AUXILIARES DE AUTORIZAÇÃO (EXECUTADAS NO SERVIDOR)
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select auth.uid() is not null and (
    exists (
      select 1 from public.admin_emails
      where lower(email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
    or exists (
      select 1 from public.perfis_acesso
      where user_id = auth.uid() and role = 'admin'
    )
  );
$$;

create or replace function public.my_aluno_id()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(
    (select p.aluno_id from public.perfis_acesso p where p.user_id = auth.uid() limit 1),
    (
      select a.id from public.alunos a
      where lower(a.email) = lower(coalesce(auth.jwt()->>'email', ''))
        and a.ativo = true
      limit 1
    )
  );
$$;

create or replace function public.is_enrolled_student()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select auth.uid() is not null
    and public.my_aluno_id() is not null
    and exists (
      select 1 from public.alunos a
      where a.id = public.my_aluno_id() and a.ativo = true
    );
$$;

create or replace function public.has_portal_access()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.is_admin() or public.is_enrolled_student();
$$;

-- Sincroniza automaticamente o perfil ao criar/atualizar usuário no Supabase Auth
create or replace function public.handle_auth_user_upsert()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := lower(trim(coalesce(new.email, '')));
  v_is_admin boolean := false;
  v_aluno_id text := null;
  v_nome text := coalesce(new.raw_user_meta_data->>'nome', '');
begin
  if v_email = '' then
    return new;
  end if;

  select exists(
    select 1 from public.admin_emails where lower(trim(email)) = v_email
  ) into v_is_admin;

  if not v_is_admin then
    select a.id, coalesce(nullif(v_nome, ''), a.nome)
      into v_aluno_id, v_nome
    from public.alunos a
    where lower(trim(a.email)) = v_email
      and a.ativo = true
    limit 1;
  end if;

  insert into public.perfis_acesso (user_id, email, role, aluno_id, nome, updated_at)
  values (
    new.id,
    v_email,
    case when v_is_admin then 'admin' else 'student' end,
    case when v_is_admin then null else v_aluno_id end,
    coalesce(v_nome, ''),
    now()
  )
  on conflict (user_id) do update set
    email = excluded.email,
    role = excluded.role,
    aluno_id = coalesce(excluded.aluno_id, public.perfis_acesso.aluno_id),
    nome = coalesce(nullif(excluded.nome, ''), public.perfis_acesso.nome),
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_upsert on auth.users;
create trigger on_auth_user_upsert
  after insert or update of email on auth.users
  for each row execute function public.handle_auth_user_upsert();

-- RPC segura para sincronizar/consultar o próprio perfil após login
create or replace function public.sync_my_profile()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(auth.jwt()->>'email', '')));
  v_is_admin boolean := false;
  v_aluno_id text := null;
  v_nome text := '';
  v_role text := 'student';
begin
  if v_uid is null or v_email = '' then
    return jsonb_build_object('authenticated', false);
  end if;

  select exists(
    select 1 from public.admin_emails where lower(trim(email)) = v_email
  ) into v_is_admin;

  if v_is_admin then
    v_role := 'admin';
    select coalesce(nome, 'Administrador BLACK')
      into v_nome
    from public.admin_emails
    where lower(trim(email)) = v_email
    limit 1;
  else
    v_role := 'student';
    select a.id, a.nome
      into v_aluno_id, v_nome
    from public.alunos a
    where lower(trim(a.email)) = v_email
      and a.ativo = true
    limit 1;
  end if;

  insert into public.perfis_acesso (user_id, email, role, aluno_id, nome, updated_at)
  values (v_uid, v_email, v_role, v_aluno_id, coalesce(v_nome, ''), now())
  on conflict (user_id) do update set
    email = excluded.email,
    role = excluded.role,
    aluno_id = coalesce(excluded.aluno_id, public.perfis_acesso.aluno_id),
    nome = coalesce(nullif(excluded.nome, ''), public.perfis_acesso.nome),
    updated_at = now();

  return jsonb_build_object(
    'authenticated', true,
    'user_id', v_uid,
    'email', v_email,
    'role', v_role,
    'aluno_id', v_aluno_id,
    'nome', coalesce(v_nome, ''),
    'enrolled', (v_role = 'admin' or v_aluno_id is not null)
  );
end;
$$;

revoke all on function public.sync_my_profile() from public;
grant execute on function public.sync_my_profile() to authenticated;

-- 3B. VALIDAÇÃO SERVER-SIDE (CPF MÓDULO 11, E-MAIL, KV SIZE) & RATE LIMIT DE CONSULTA
create or replace function public.is_valid_cpf(p_cpf text)
returns boolean
language plpgsql
immutable
as $$
declare
  v_digits text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_sum integer;
  v_rem integer;
  v_d1 integer;
  v_d2 integer;
  i integer;
begin
  if length(v_digits) <> 11 then
    return false;
  end if;
  if v_digits ~ '^(\d)\1{10}$' then
    return false;
  end if;

  v_sum := 0;
  for i in 1..9 loop
    v_sum := v_sum + substr(v_digits, i, 1)::integer * (11 - i);
  end loop;
  v_rem := (v_sum * 10) % 11;
  v_d1 := case when v_rem = 10 then 0 else v_rem end;
  if v_d1 <> substr(v_digits, 10, 1)::integer then
    return false;
  end if;

  v_sum := 0;
  for i in 1..10 loop
    v_sum := v_sum + substr(v_digits, i, 1)::integer * (12 - i);
  end loop;
  v_rem := (v_sum * 10) % 11;
  v_d2 := case when v_rem = 10 then 0 else v_rem end;
  return v_d2 = substr(v_digits, 11, 1)::integer;
end;
$$;

create or replace function public.validate_aluno_row()
returns trigger
language plpgsql
as $$
begin
  if not public.is_valid_cpf(new.cpf) then
    raise exception 'CPF inválido para cadastro de aluno.' using errcode = '22023';
  end if;
  if position('@' in trim(coalesce(new.email, ''))) <= 1 then
    raise exception 'E-mail inválido para cadastro de aluno.' using errcode = '22023';
  end if;
  new.email := lower(trim(new.email));
  return new;
end;
$$;

drop trigger if exists trg_validate_aluno_row on public.alunos;
create trigger trg_validate_aluno_row
  before insert or update on public.alunos
  for each row execute function public.validate_aluno_row();

do $$
begin
  alter table public.black_sync_kv
    drop constraint if exists kv_payload_max_size,
    add constraint kv_payload_max_size check (octet_length(payload::text) <= 524288);
  alter table public.black_sync_kv
    drop constraint if exists kv_key_valid,
    add constraint kv_key_valid check (length(trim(key)) between 3 and 160);
exception
  when others then null;
end $$;

create table if not exists public.auth_lookup_rate_limit (
  client_key text primary key,
  attempts integer not null default 1,
  window_start timestamptz not null default now()
);
revoke all on table public.auth_lookup_rate_limit from public, anon, authenticated;
alter table public.auth_lookup_rate_limit enable row level security;

-- RPC segura para permitir login/primeiro acesso de aluno por CPF ou E-mail sem expor lista/nomes
create or replace function public.check_student_enrollment(p_identifier text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean text := trim(coalesce(p_identifier, ''));
  v_digits text := regexp_replace(v_clean, '\D', '', 'g');
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_ip text := coalesce(
    nullif(split_part(coalesce(v_headers->>'cf-connecting-ip', v_headers->>'x-forwarded-for', ''), ',', 1), ''),
    'global'
  );
  v_rate record;
  v_aluno record;
  v_masked text;
begin
  -- Rate limiting anti-enumeração (máximo 10 consultas por 60s por IP)
  select attempts, window_start into v_rate
  from public.auth_lookup_rate_limit
  where client_key = v_ip;

  if v_rate.window_start is not null and v_rate.window_start > now() - interval '60 seconds' then
    if v_rate.attempts >= 10 then
      raise exception 'Muitas tentativas em sequência. Aguarde 1 minuto e tente novamente.' using errcode = '42901';
    end if;
    update public.auth_lookup_rate_limit
      set attempts = attempts + 1
    where client_key = v_ip;
  else
    insert into public.auth_lookup_rate_limit (client_key, attempts, window_start)
    values (v_ip, 1, now())
    on conflict (client_key) do update set
      attempts = 1,
      window_start = now();
  end if;

  if v_clean = '' then
    return jsonb_build_object('enrolled', false);
  end if;

  if position('@' in v_clean) > 0 then
    select id, email into v_aluno
    from public.alunos
    where lower(trim(email)) = lower(v_clean)
      and ativo = true
    limit 1;
  elsif public.is_valid_cpf(v_digits) then
    select id, email into v_aluno
    from public.alunos
    where regexp_replace(cpf, '\D', '', 'g') = v_digits
      and ativo = true
    limit 1;
  else
    return jsonb_build_object('enrolled', false);
  end if;

  if v_aluno.id is null then
    return jsonb_build_object('enrolled', false);
  end if;

  v_masked := regexp_replace(lower(trim(v_aluno.email)), '(^.{2})[^@]*(@.*$)', '\1***\2');

  return jsonb_build_object(
    'enrolled', true,
    'email', lower(trim(v_aluno.email)),
    'masked_email', v_masked
  );
end;
$$;

revoke all on function public.check_student_enrollment(text) from public;
grant execute on function public.check_student_enrollment(text) to anon, authenticated;

-- ============================================================================
-- 4. HABILITAR RLS + PERMISSÕES EM TODAS AS TABELAS DO SISTEMA
-- ============================================================================
grant select, insert, update, delete on table
  public.admin_emails,
  public.perfis_acesso,
  public.cursos,
  public.curso_modulos,
  public.aulas,
  public.materiais_apoio,
  public.alunos,
  public.parcelas_aluno,
  public.despesas_curso,
  public.chamada_sabados,
  public.presenca_online_aulas,
  public.justificativas_falta,
  public.comentarios_aulas,
  public.presenca_ao_vivo,
  public.comunicados,
  public.solicitacoes_certificado,
  public.black_sync_kv
to authenticated;

grant select on table public.cursos to anon;

alter table public.admin_emails enable row level security;
alter table public.perfis_acesso enable row level security;
alter table public.cursos enable row level security;
alter table public.curso_modulos enable row level security;
alter table public.aulas enable row level security;
alter table public.materiais_apoio enable row level security;
alter table public.alunos enable row level security;
alter table public.parcelas_aluno enable row level security;
alter table public.despesas_curso enable row level security;
alter table public.chamada_sabados enable row level security;
alter table public.presenca_online_aulas enable row level security;
alter table public.justificativas_falta enable row level security;
alter table public.comentarios_aulas enable row level security;
alter table public.presenca_ao_vivo enable row level security;
alter table public.comunicados enable row level security;
alter table public.solicitacoes_certificado enable row level security;
alter table public.black_sync_kv enable row level security;

-- admin_emails
drop policy if exists "Admin Emails Read" on public.admin_emails;
create policy "Admin Emails Read" on public.admin_emails for select using (public.is_admin());
drop policy if exists "Admin Emails Write" on public.admin_emails;
create policy "Admin Emails Write" on public.admin_emails for all using (public.is_admin()) with check (public.is_admin());

-- perfis_acesso
drop policy if exists "Perfis Select Own Or Admin" on public.perfis_acesso;
create policy "Perfis Select Own Or Admin" on public.perfis_acesso for select
  using (auth.uid() = user_id or public.is_admin());

-- cursos (catálogo público de apresentação + edição só Admin)
drop policy if exists "Cursos Public Read" on public.cursos;
create policy "Cursos Public Read" on public.cursos for select using (true);
drop policy if exists "Cursos Admin Write" on public.cursos;
create policy "Cursos Admin Write" on public.cursos for all using (public.is_admin()) with check (public.is_admin());

-- curso_modulos, aulas, materiais_apoio (somente matriculados ou Admin leem; só Admin edita)
drop policy if exists "Modulos Portal Read" on public.curso_modulos;
create policy "Modulos Portal Read" on public.curso_modulos for select using (public.has_portal_access());
drop policy if exists "Modulos Admin Write" on public.curso_modulos;
create policy "Modulos Admin Write" on public.curso_modulos for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Aulas Portal Read" on public.aulas;
create policy "Aulas Portal Read" on public.aulas for select using (public.has_portal_access());
drop policy if exists "Aulas Admin Write" on public.aulas;
create policy "Aulas Admin Write" on public.aulas for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Materiais Portal Read" on public.materiais_apoio;
create policy "Materiais Portal Read" on public.materiais_apoio for select using (public.has_portal_access());
drop policy if exists "Materiais Admin Write" on public.materiais_apoio;
create policy "Materiais Admin Write" on public.materiais_apoio for all using (public.is_admin()) with check (public.is_admin());

-- alunos (cada aluno vê APENAS sua própria ficha; Admin vê/gerencia tudo)
drop policy if exists "Alunos Select Own Or Admin" on public.alunos;
create policy "Alunos Select Own Or Admin" on public.alunos for select
  using (
    public.is_admin()
    or id = public.my_aluno_id()
    or lower(trim(email)) = lower(trim(coalesce(auth.jwt()->>'email', '')))
  );
drop policy if exists "Alunos Admin Write" on public.alunos;
create policy "Alunos Admin Write" on public.alunos for all
  using (public.is_admin()) with check (public.is_admin());

-- parcelas_aluno (aluno só vê suas próprias parcelas; só Admin altera/da baixa)
drop policy if exists "Parcelas Select Own Or Admin" on public.parcelas_aluno;
create policy "Parcelas Select Own Or Admin" on public.parcelas_aluno for select
  using (public.is_admin() or aluno_id = public.my_aluno_id());
drop policy if exists "Parcelas Admin Write" on public.parcelas_aluno;
create policy "Parcelas Admin Write" on public.parcelas_aluno for all
  using (public.is_admin()) with check (public.is_admin());

-- despesas_curso (100% restrito ao Admin)
drop policy if exists "Despesas Admin Only" on public.despesas_curso;
create policy "Despesas Admin Only" on public.despesas_curso for all
  using (public.is_admin()) with check (public.is_admin());

-- chamada_sabados (aluno só lê suas presenças; só Admin lança chamada)
drop policy if exists "Chamada Select Own Or Admin" on public.chamada_sabados;
create policy "Chamada Select Own Or Admin" on public.chamada_sabados for select
  using (public.is_admin() or aluno_id = public.my_aluno_id());
drop policy if exists "Chamada Admin Write" on public.chamada_sabados;
create policy "Chamada Admin Write" on public.chamada_sabados for all
  using (public.is_admin()) with check (public.is_admin());

-- presenca_online_aulas (aluno lê e registra apenas o próprio progresso 90%)
drop policy if exists "Online Attendance Own Read" on public.presenca_online_aulas;
create policy "Online Attendance Own Read" on public.presenca_online_aulas for select
  using (public.is_admin() or aluno_id = public.my_aluno_id());
drop policy if exists "Online Attendance Own Insert" on public.presenca_online_aulas;
create policy "Online Attendance Own Insert" on public.presenca_online_aulas for insert
  with check (public.is_admin() or (public.is_enrolled_student() and aluno_id = public.my_aluno_id()));
drop policy if exists "Online Attendance Own Update" on public.presenca_online_aulas;
create policy "Online Attendance Own Update" on public.presenca_online_aulas for update
  using (public.is_admin() or (public.is_enrolled_student() and aluno_id = public.my_aluno_id()))
  with check (public.is_admin() or (public.is_enrolled_student() and aluno_id = public.my_aluno_id()));
drop policy if exists "Online Attendance Admin Delete" on public.presenca_online_aulas;
create policy "Online Attendance Admin Delete" on public.presenca_online_aulas for delete
  using (public.is_admin());

-- justificativas_falta (atestados médicos — sigilo estrito por aluno + Admin)
drop policy if exists "Justificativas Own Read" on public.justificativas_falta;
create policy "Justificativas Own Read" on public.justificativas_falta for select
  using (public.is_admin() or aluno_id = public.my_aluno_id());
drop policy if exists "Justificativas Own Insert" on public.justificativas_falta;
create policy "Justificativas Own Insert" on public.justificativas_falta for insert
  with check (public.is_admin() or (public.is_enrolled_student() and aluno_id = public.my_aluno_id()));
drop policy if exists "Justificativas Admin Update" on public.justificativas_falta;
create policy "Justificativas Admin Update" on public.justificativas_falta for update
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Justificativas Admin Delete" on public.justificativas_falta;
create policy "Justificativas Admin Delete" on public.justificativas_falta for delete
  using (public.is_admin());

-- comentarios_aulas (dúvidas da turma; cada aluno envia só com próprio id/role)
drop policy if exists "Comentarios Portal Read" on public.comentarios_aulas;
create policy "Comentarios Portal Read" on public.comentarios_aulas for select
  using (public.has_portal_access());
drop policy if exists "Comentarios Insert Auth" on public.comentarios_aulas;
create policy "Comentarios Insert Auth" on public.comentarios_aulas for insert
  with check (
    public.is_admin()
    or (public.is_enrolled_student() and author_role = 'aluno' and author_id = public.my_aluno_id())
  );
drop policy if exists "Comentarios Modify Own Or Admin" on public.comentarios_aulas;
create policy "Comentarios Modify Own Or Admin" on public.comentarios_aulas for update
  using (public.is_admin() or author_id = public.my_aluno_id())
  with check (
    public.is_admin()
    or (public.is_enrolled_student() and author_role = 'aluno' and author_id = public.my_aluno_id())
  );
drop policy if exists "Comentarios Delete Own Or Admin" on public.comentarios_aulas;
create policy "Comentarios Delete Own Or Admin" on public.comentarios_aulas for delete
  using (public.is_admin() or author_id = public.my_aluno_id());

-- presenca_ao_vivo (aluno vê status do professor e o próprio; Admin vê todos)
drop policy if exists "Live Presence Select" on public.presenca_ao_vivo;
create policy "Live Presence Select" on public.presenca_ao_vivo for select
  using (
    public.is_admin()
    or (
      public.is_enrolled_student()
      and (role = 'admin' or user_id = 'student:' || public.my_aluno_id())
    )
  );
drop policy if exists "Live Presence Upsert" on public.presenca_ao_vivo;
create policy "Live Presence Upsert" on public.presenca_ao_vivo for insert
  with check (
    public.is_admin()
    or (public.is_enrolled_student() and role = 'student' and user_id = 'student:' || public.my_aluno_id())
  );
drop policy if exists "Live Presence Update" on public.presenca_ao_vivo;
create policy "Live Presence Update" on public.presenca_ao_vivo for update
  using (
    public.is_admin()
    or (public.is_enrolled_student() and role = 'student' and user_id = 'student:' || public.my_aluno_id())
  )
  with check (
    public.is_admin()
    or (public.is_enrolled_student() and role = 'student' and user_id = 'student:' || public.my_aluno_id())
  );

-- comunicados (aluno vê avisos gerais ou direcionados a ele; só Admin publica)
drop policy if exists "Comunicados Portal Read" on public.comunicados;
create policy "Comunicados Portal Read" on public.comunicados for select
  using (
    public.is_admin()
    or (
      public.is_enrolled_student()
      and (target_type = 'all' or target_student_ids ? coalesce(public.my_aluno_id(), '__none__'))
    )
  );
drop policy if exists "Comunicados Admin Write" on public.comunicados;
create policy "Comunicados Admin Write" on public.comunicados for all
  using (public.is_admin()) with check (public.is_admin());

-- solicitacoes_certificado (aluno vê/solicita apenas o próprio como pendente; só Admin aprova)
drop policy if exists "Certificados Own Read" on public.solicitacoes_certificado;
create policy "Certificados Own Read" on public.solicitacoes_certificado for select
  using (public.is_admin() or aluno_id = public.my_aluno_id());
drop policy if exists "Certificados Own Request" on public.solicitacoes_certificado;
create policy "Certificados Own Request" on public.solicitacoes_certificado for insert
  with check (
    public.is_admin()
    or (public.is_enrolled_student() and aluno_id = public.my_aluno_id() and status = 'pending')
  );
drop policy if exists "Certificados Admin Write" on public.solicitacoes_certificado;
create policy "Certificados Admin Write" on public.solicitacoes_certificado for update
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Certificados Admin Delete" on public.solicitacoes_certificado;
create policy "Certificados Admin Delete" on public.solicitacoes_certificado for delete
  using (public.is_admin());

-- ============================================================================
-- 5. RLS ESTRITA POR PERFIL NA TABELA `black_sync_kv` (SUBSTITUI POLÍTICA ABERTA)
-- ============================================================================
drop policy if exists "Public Sync Read black_sync_kv" on public.black_sync_kv;
drop policy if exists "Public Sync Insert black_sync_kv" on public.black_sync_kv;
drop policy if exists "Public Sync Update black_sync_kv" on public.black_sync_kv;
drop policy if exists "Public Sync Delete black_sync_kv" on public.black_sync_kv;

drop policy if exists "KV Scoped Select" on public.black_sync_kv;
create policy "KV Scoped Select" on public.black_sync_kv for select
  using (
    public.is_admin()
    or (
      public.is_enrolled_student() and (
        key in (
          'black_aph_course_modules_200h_v1',
          'black_aph_announcements_v1',
          'black_aph_admin_profile_v1',
          'black_aph_confirmed_days_v1',
          'black_aph_lesson_comments_v1'
        )
        or (
          public.my_aluno_id() is not null and (
            key = 'black_aph_student_installments_v1_' || public.my_aluno_id()
            or (key = 'black_aph_student_installments_v1' and public.my_aluno_id() = 'demo-student-001')
            or key = 'black_aph_online_attendance_v1_' || public.my_aluno_id()
            or key = 'black_aph_chat_notifications_v1_' || public.my_aluno_id()
            or key = 'black_aph_student_progress_v1_' || public.my_aluno_id()
            or key = 'black_aph_student_notes_v1_' || public.my_aluno_id()
            or key = 'black_aph_student_read_notices_v1_' || public.my_aluno_id()
          )
        )
      )
    )
  );

drop policy if exists "KV Scoped Insert" on public.black_sync_kv;
create policy "KV Scoped Insert" on public.black_sync_kv for insert
  with check (
    public.is_admin()
    or (
      public.is_enrolled_student() and public.my_aluno_id() is not null and (
        key in (
          'black_aph_online_attendance_v1_' || public.my_aluno_id(),
          'black_aph_chat_notifications_v1_' || public.my_aluno_id(),
          'black_aph_student_progress_v1_' || public.my_aluno_id(),
          'black_aph_student_notes_v1_' || public.my_aluno_id(),
          'black_aph_student_read_notices_v1_' || public.my_aluno_id()
        )
      )
    )
  );

drop policy if exists "KV Scoped Update" on public.black_sync_kv;
create policy "KV Scoped Update" on public.black_sync_kv for update
  using (
    public.is_admin()
    or (
      public.is_enrolled_student() and public.my_aluno_id() is not null and (
        key in (
          'black_aph_online_attendance_v1_' || public.my_aluno_id(),
          'black_aph_chat_notifications_v1_' || public.my_aluno_id(),
          'black_aph_student_progress_v1_' || public.my_aluno_id(),
          'black_aph_student_notes_v1_' || public.my_aluno_id(),
          'black_aph_student_read_notices_v1_' || public.my_aluno_id()
        )
      )
    )
  )
  with check (
    public.is_admin()
    or (
      public.is_enrolled_student() and public.my_aluno_id() is not null and (
        key in (
          'black_aph_online_attendance_v1_' || public.my_aluno_id(),
          'black_aph_chat_notifications_v1_' || public.my_aluno_id(),
          'black_aph_student_progress_v1_' || public.my_aluno_id(),
          'black_aph_student_notes_v1_' || public.my_aluno_id(),
          'black_aph_student_read_notices_v1_' || public.my_aluno_id()
        )
      )
    )
  );

drop policy if exists "KV Admin Delete" on public.black_sync_kv;
create policy "KV Admin Delete" on public.black_sync_kv for delete
  using (public.is_admin());

-- ============================================================================
-- 6. TORNAR O BUCKET `black-arquivos` PRIVADO E APLICAR RLS POR PASTA/ALUNO
-- ============================================================================
update storage.buckets
set public = false
where id = 'black-arquivos';

drop policy if exists "Public Read black-arquivos" on storage.objects;
drop policy if exists "Public Upload black-arquivos" on storage.objects;
drop policy if exists "Public Update black-arquivos" on storage.objects;
drop policy if exists "Public Delete black-arquivos" on storage.objects;

drop policy if exists "Scoped Read black-arquivos" on storage.objects;
create policy "Scoped Read black-arquivos" on storage.objects for select
  using (
    bucket_id = 'black-arquivos' and (
      public.is_admin()
      or (
        public.is_enrolled_student() and (
          name like 'apostilas/%'
          or name like 'documentos/%'
          or (public.my_aluno_id() is not null and name like 'atestados/' || public.my_aluno_id() || '/%')
          or (public.my_aluno_id() is not null and name like 'boletos/' || public.my_aluno_id() || '/%')
        )
      )
    )
  );

drop policy if exists "Scoped Insert black-arquivos" on storage.objects;
create policy "Scoped Insert black-arquivos" on storage.objects for insert
  with check (
    bucket_id = 'black-arquivos'
    and lower(name) ~ '\.(pdf|png|jpe?g|webp)$'
    and (
      public.is_admin()
      or (
        public.is_enrolled_student()
        and public.my_aluno_id() is not null
        and name like 'atestados/' || public.my_aluno_id() || '/%'
      )
    )
  );

drop policy if exists "Scoped Update black-arquivos" on storage.objects;
create policy "Scoped Update black-arquivos" on storage.objects for update
  using (
    bucket_id = 'black-arquivos' and (
      public.is_admin()
      or (
        public.is_enrolled_student()
        and public.my_aluno_id() is not null
        and name like 'atestados/' || public.my_aluno_id() || '/%'
      )
    )
  )
  with check (
    bucket_id = 'black-arquivos'
    and lower(name) ~ '\.(pdf|png|jpe?g|webp)$'
    and (
      public.is_admin()
      or (
        public.is_enrolled_student()
        and public.my_aluno_id() is not null
        and name like 'atestados/' || public.my_aluno_id() || '/%'
      )
    )
  );

drop policy if exists "Scoped Delete black-arquivos" on storage.objects;
create policy "Scoped Delete black-arquivos" on storage.objects for delete
  using (
    bucket_id = 'black-arquivos' and (
      public.is_admin()
      or (
        public.is_enrolled_student()
        and public.my_aluno_id() is not null
        and name like 'atestados/' || public.my_aluno_id() || '/%'
      )
    )
  );

-- ============================================================================
-- 7. PUBLICAR TABELAS RELACIONAIS NO SUPABASE REALTIME
-- ============================================================================
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'black_sync_kv',
    'alunos',
    'parcelas_aluno',
    'chamada_sabados',
    'justificativas_falta',
    'solicitacoes_certificado',
    'comentarios_aulas',
    'presenca_ao_vivo'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    exception
      when duplicate_object then null;
      when undefined_object then null;
    end;
  end loop;
end $$;
