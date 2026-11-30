-- ============================================================================
-- BLACK TREINAMENTOS RESGATE & APH — SCHEMA OFICIAL SUPABASE (PostgreSQL + Storage)
-- Cobre os 3 Projetos (Landing Page, Portal do Aluno LMS, Painel Administrativo)
-- Inclui: 11 Módulos (200h), Aulas, Apostilas PDF, Presença Presencial + Online (90%),
-- Status Online/Visto por Último, Parcelas 10x, Despesas, Dúvidas e Certificados.
-- ============================================================================

create extension if not exists "uuid-ossp";

-- 1. CURSOS
create table if not exists public.cursos (
  id text primary key,
  slug text unique not null,
  titulo text not null,
  titulo_completo text not null,
  subtitulo text,
  turma text not null,
  data_inicio date not null,
  data_fim date not null,
  local text not null,
  carga_horaria_total integer not null default 200,
  frequencia_minima_pct integer not null default 75,
  nota_minima_aprovacao_pct integer not null default 70,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

-- 2. MÓDULOS OFICIAIS (11 MÓDULOS • 200H)
create table if not exists public.curso_modulos (
  id text primary key,
  curso_id text not null default 'socorrista-aph-200h' references public.cursos(id) on delete cascade,
  modulo text not null,
  titulo text not null,
  carga_horaria text not null,
  carga_horaria_horas integer not null,
  resumo text,
  liberado_professor boolean not null default false,
  checklist_pratico jsonb not null default '[]'::jsonb,
  ordem integer not null default 1,
  updated_at timestamptz not null default now()
);

-- 3. AULAS (VÍDEOS, LEITURAS, PRÁTICAS)
create table if not exists public.aulas (
  id text primary key,
  modulo_id text not null references public.curso_modulos(id) on delete cascade,
  ordem integer not null default 1,
  titulo text not null,
  tipo text not null default 'VIDEO' check (tipo in ('VIDEO', 'LEITURA', 'PRATICA', 'SLIDES', 'IMAGEM')),
  duracao_min integer not null default 40,
  video_url text not null default '',
  descricao text default '',
  is_demo_placeholder boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. MATERIAIS DE APOIO (APOSTILAS PDF, PROTOCOLOS E CHECKLISTS)
create table if not exists public.materiais_apoio (
  id text primary key,
  modulo_id text not null references public.curso_modulos(id) on delete cascade,
  titulo text not null,
  tipo text not null default 'APOSTILA PDF',
  tamanho text default '',
  arquivo_url text not null default '',
  storage_path text default '',
  arquivo_nome text default '',
  arquivo_tipo text default 'application/pdf',
  created_at timestamptz not null default now()
);

-- 5. ALUNOS & MATRÍCULAS (200H)
create table if not exists public.alunos (
  id text primary key,
  nome text not null,
  cpf text unique not null,
  email text not null,
  telefone text not null,
  turma text not null default 'Turma 13/02/2027',
  status_financeiro text not null default 'Em dia',
  parcelas_pagas integer not null default 0,
  parcelas_total integer not null default 10,
  progresso_pct integer not null default 0,
  frequencia_pct integer not null default 100,
  modulos_concluidos integer not null default 0,
  data_matricula text not null default '13/02/2027',
  avatar_url text default '',
  senha_customizada text default '',
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. PARCELAS 10X & BOLETOS / COMPROVANTES
create table if not exists public.parcelas_aluno (
  id text primary key,
  aluno_id text not null references public.alunos(id) on delete cascade,
  numero integer not null check (numero between 1 and 12),
  valor text not null default 'R$ 200,00',
  valor_centavos integer not null default 20000,
  vencimento text not null,
  status text not null default 'futura' check (status in ('paga', 'aberta', 'atrasada', 'futura')),
  metodo text default '',
  pago_em text default '',
  recebido_por text default '',
  observacao_pagamento text default '',
  boleto_url text default '',
  boleto_storage_path text default '',
  boleto_nome text default '',
  boleto_tamanho text default '',
  boleto_tipo text default '',
  updated_at timestamptz not null default now(),
  unique (aluno_id, numero)
);

-- 7. DESPESAS DO CURSO
create table if not exists public.despesas_curso (
  id text primary key,
  descricao text not null,
  categoria text not null,
  valor numeric(12,2) not null default 0,
  data text not null,
  created_at timestamptz not null default now()
);

-- 8. CHAMADA PRESENCIAL DOS 11 SÁBADOS (UNICESUMAR)
create table if not exists public.chamada_sabados (
  data_iso text not null,
  aluno_id text not null references public.alunos(id) on delete cascade,
  status text not null default 'presente' check (status in ('presente', 'justificada', 'falta')),
  confirmado_em text default '',
  primary key (data_iso, aluno_id)
);

-- 9. PRESENÇA ONLINE AUTOMÁTICA (REGRA DE 90% DA AULA ASSISTIDA)
create table if not exists public.presenca_online_aulas (
  aluno_id text not null references public.alunos(id) on delete cascade,
  aula_id text not null,
  pct integer not null default 0 check (pct between 0 and 100),
  max_watched_sec integer not null default 0,
  duration_sec integer not null default 60,
  present boolean not null default false,
  completed_at text default '',
  updated_at timestamptz not null default now(),
  primary key (aluno_id, aula_id)
);

-- 10. JUSTIFICATIVAS DE FALTA & ATESTADOS RECEBIDOS
create table if not exists public.justificativas_falta (
  id text primary key,
  aluno_id text references public.alunos(id) on delete set null,
  aluno_nome text not null,
  aluno_cpf text default '',
  data_aula text not null,
  motivo text not null,
  detalhes text default '',
  status text not null default 'Em análise pela Secretaria',
  anexo_nome text default '',
  anexo_url text default '',
  anexo_storage_path text default '',
  anexo_tipo text default '',
  created_at timestamptz not null default now()
);

-- 11. DÚVIDAS & CHAT DAS AULAS
create table if not exists public.comentarios_aulas (
  id text primary key,
  aula_id text not null,
  modulo_numero text default '01',
  author_id text default '',
  author_name text not null,
  author_role text not null check (author_role in ('aluno', 'professor')),
  text text not null,
  parent_id text default '',
  reply_to_name text default '',
  reply_to_role text default '',
  reply_to_snippet text default '',
  created_at_label text not null,
  created_at timestamptz not null default now()
);

-- 12. STATUS ONLINE / OFFLINE & "VISTO POR ÚLTIMO" EM TEMPO REAL
create table if not exists public.presenca_ao_vivo (
  user_id text primary key,
  role text not null check (role in ('admin', 'student')),
  name text not null,
  is_active_tab boolean not null default true,
  last_seen_ms bigint not null,
  activity text default '',
  updated_at timestamptz not null default now()
);

-- 13. COMUNICADOS OFICIAIS
create table if not exists public.comunicados (
  id text primary key,
  titulo text not null,
  mensagem text not null,
  categoria text not null default 'Turma 2027 • Diretoria',
  autor text not null,
  data text not null,
  target_type text not null default 'all',
  target_student_ids jsonb not null default '[]'::jsonb,
  target_labels jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 14. SOLICITAÇÕES & AUTORIZAÇÕES DE CERTIFICADO (200H)
create table if not exists public.solicitacoes_certificado (
  id text primary key,
  aluno_id text references public.alunos(id) on delete set null,
  student_name text not null,
  student_cpf text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  modulos_concluidos integer not null default 11,
  frequencia_pct integer not null default 100,
  nota_prova_pct integer not null default 100,
  codigo_validacao text default '',
  requested_at text not null,
  approved_at text default '',
  created_at timestamptz not null default now()
);

-- 15. TABELA DE SINCRONIZAÇÃO DE ESTADO REATIVO (BRIDGE COMPATÍVEL COM O PORTAL & ADMIN)
create table if not exists public.black_sync_kv (
  key text primary key,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- STORAGE BUCKET PARA PDFs (APOSTILAS), ATESTADOS, BOLETOS E AVATARES
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'black-arquivos',
  'black-arquivos',
  true,
  26214400, -- 25 MB por arquivo
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Políticas de acesso inicial (abertas para prototipação/homologação; restringir com Auth na etapa final)
drop policy if exists "Public Read black-arquivos" on storage.objects;
create policy "Public Read black-arquivos"
  on storage.objects for select
  using (bucket_id = 'black-arquivos');

drop policy if exists "Public Upload black-arquivos" on storage.objects;
create policy "Public Upload black-arquivos"
  on storage.objects for insert
  with check (bucket_id = 'black-arquivos');

drop policy if exists "Public Update black-arquivos" on storage.objects;
create policy "Public Update black-arquivos"
  on storage.objects for update
  using (bucket_id = 'black-arquivos');

drop policy if exists "Public Delete black-arquivos" on storage.objects;
create policy "Public Delete black-arquivos"
  on storage.objects for delete
  using (bucket_id = 'black-arquivos');

-- ============================================================================
-- REALTIME + RLS + PERMISSÕES DA TABELA DE SINCRONIZAÇÃO (`black_sync_kv`)
-- ============================================================================
grant select, insert, update, delete on table public.black_sync_kv to anon, authenticated;

alter table public.black_sync_kv enable row level security;

drop policy if exists "Public Sync Read black_sync_kv" on public.black_sync_kv;
create policy "Public Sync Read black_sync_kv"
  on public.black_sync_kv for select
  using (true);

drop policy if exists "Public Sync Insert black_sync_kv" on public.black_sync_kv;
create policy "Public Sync Insert black_sync_kv"
  on public.black_sync_kv for insert
  with check (true);

drop policy if exists "Public Sync Update black_sync_kv" on public.black_sync_kv;
create policy "Public Sync Update black_sync_kv"
  on public.black_sync_kv for update
  using (true)
  with check (true);

drop policy if exists "Public Sync Delete black_sync_kv" on public.black_sync_kv;
create policy "Public Sync Delete black_sync_kv"
  on public.black_sync_kv for delete
  using (true);

do $$
begin
  alter publication supabase_realtime add table public.black_sync_kv;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
