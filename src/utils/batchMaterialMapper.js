/**
 * Mapeia arquivos da pasta `aulas black` (ou futuros lotes de PDFs/imagens)
 * para os 11 módulos oficiais do Curso de Socorrista APH (200h).
 */

const EXACT_FILE_RULES = [
  {
    match: 'introducao_aph_socorrista',
    modulo: '01',
    titulo: 'Apostila Completa — Introdução ao APH e Papel do Socorrista',
    tipo: 'APOSTILA PDF',
  },
  {
    match: 'historico_origem_aph',
    modulo: '01',
    titulo: 'Guia Ilustrado — Histórico e Origem do APH',
    tipo: 'GUIA ILUSTRADO',
  },
  {
    match: 'catalogo_ilustrado_materiais_aph',
    modulo: '01',
    titulo: 'Catálogo Ilustrado de Materiais e Equipamentos de APH',
    tipo: 'CATÁLOGO ILUSTRADO',
  },
  {
    match: 'apostila_anatomia_humana_aplicada_aph_completa',
    modulo: '02',
    titulo: 'Apostila Didática Completa — Anatomia Humana Aplicada ao APH (20 Capítulos)',
    tipo: 'APOSTILA PDF',
  },
  {
    match: 'apostila_anatomia_humana_ilustrada_atlas_aph',
    modulo: '02',
    titulo: 'Apostila Ilustrada & Atlas Visual — Anatomia Humana Aplicada ao APH',
    tipo: 'GUIA ILUSTRADO',
  },
  {
    match: 'xabcde_trauma',
    modulo: '03',
    titulo: 'Apostila Detalhada — Protocolo XABCDE no Trauma',
    tipo: 'APOSTILA PDF',
  },
  {
    match: 'avaliacao_secundaria_socorrista',
    modulo: '03',
    titulo: 'Apostila Detalhada — Avaliação Secundária do Socorrista (SAMPLE)',
    tipo: 'APOSTILA PDF',
  },
  {
    match: 'uso_torniquete',
    modulo: '06',
    titulo: 'Guia Detalhado — Uso Técnico do Torniquete',
    tipo: 'MANUAL PRÁTICO',
  },
  {
    match: 'curativo_compressivo',
    modulo: '06',
    titulo: 'Guia Ilustrado — Curativo Compressivo (Cabeça, Pescoço e Abdômen)',
    tipo: 'GUIA ILUSTRADO',
  },
  {
    match: 'curativo_tres_pontas',
    modulo: '06',
    titulo: 'Guia Ilustrado — Curativo de Três Pontas e Objeto Empalado',
    tipo: 'GUIA ILUSTRADO',
  },
  {
    match: 'fraturas_fechadas_e_abertas',
    modulo: '07',
    titulo: 'Guia Técnico — Fraturas Fechadas e Abertas no APH',
    tipo: 'APOSTILA PDF',
  },
  {
    match: 'imobilizacao_fratura_braco',
    modulo: '07',
    titulo: 'Guia Prático — Imobilização de Fratura de Braço',
    tipo: 'GUIA ILUSTRADO',
  },
  {
    match: 'imobilizacao_fratura_clavicula',
    modulo: '07',
    titulo: 'Guia Prático — Imobilização de Fratura de Clavícula',
    tipo: 'GUIA ILUSTRADO',
  },
  {
    match: 'fraturas_membros_inferiores',
    modulo: '07',
    titulo: 'Guia Aprofundado — Imobilização em Membros Inferiores (Fêmur, Tíbia e Fíbula)',
    tipo: 'MANUAL PRÁTICO',
  },
  {
    match: 'extra imagems',
    modulo: '07',
    titulo: 'Prancha Visual (12 Páginas) — Imobilização em Membros Inferiores',
    tipo: 'GUIA VISUAL',
  },
  {
    match: 'rolamento_fixacao_prancha',
    modulo: '07',
    titulo: 'Guia Prático — Técnicas de Rolamento e Fixação em Prancha Rígida',
    tipo: 'GUIA ILUSTRADO',
  },
  {
    match: 'crise_convulsiva',
    modulo: '08',
    titulo: 'Guia de Conduta — Crise Convulsiva no APH',
    tipo: 'PROTOCOLO',
  },
  {
    match: 'lei_lucas',
    modulo: '09',
    titulo: 'Lei Lucas (Lei 13.722/2018) — Primeiros Socorros Pediátricos e Escolares',
    tipo: 'GUIA ILUSTRADO',
  },
  {
    match: 'codigo_q_alfabeto_fonetico',
    modulo: '10',
    titulo: 'Guia Operacional — Código Q e Alfabeto Fonético (Rádio e Passagem de Caso)',
    tipo: 'PROTOCOLO',
  },
  {
    match: 'manual_completo_aluno_32h',
    modulo: '11',
    titulo: 'Manual Completo do Aluno: Brigada Orgânica (32h)',
    tipo: 'BRIGADA 32H (OCULTO)',
    skipStudentPublish: true,
  },
  {
    match: 'caderno_praticas_32h',
    modulo: '11',
    titulo: 'Caderno de Aulas Práticas: Brigada Orgânica (32h)',
    tipo: 'BRIGADA 32H (OCULTO)',
    skipStudentPublish: true,
  },
  {
    match: 'plano_instrutor_32h',
    modulo: '11',
    titulo: 'Plano do Instrutor e Controle (32h)',
    tipo: 'USO DO INSTRUTOR',
    skipStudentPublish: true,
  },
];

function normalizeName(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function prettifyFallbackTitle(filename = '') {
  const withoutExt = String(filename || '').replace(/\.[^/.]+$/, '');
  return withoutExt
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function inferModuleByKeywords(norm) {
  if (norm.includes('anatomia') || norm.includes('fisiologia')) return '02';
  if (norm.includes('xabcde') || norm.includes('sinais_vitais') || norm.includes('avaliacao')) return '03';
  if (norm.includes('rcp') || norm.includes('dea') || norm.includes('sbv') || norm.includes('ovace')) return '04';
  if (norm.includes('via_aerea') || norm.includes('ambu') || norm.includes('oxigeno') || norm.includes('guedel')) return '05';
  if (norm.includes('hemorrag') || norm.includes('torniquete') || norm.includes('curativo') || norm.includes('choque')) return '06';
  if (norm.includes('fratura') || norm.includes('imobiliz') || norm.includes('prancha') || norm.includes('trauma')) return '07';
  if (norm.includes('convuls') || norm.includes('avc') || norm.includes('iam') || norm.includes('clinica')) return '08';
  if (norm.includes('pediatr') || norm.includes('bebe') || norm.includes('lucas') || norm.includes('neonat')) return '09';
  if (norm.includes('resgate') || norm.includes('transporte') || norm.includes('rautek') || norm.includes('codigo_q')) return '10';
  if (norm.includes('simulado') || norm.includes('brigada')) return '11';
  if (norm.includes('introducao') || norm.includes('historico') || norm.includes('legislac')) return '01';
  return '';
}

export function resolveBatchMaterialTarget(file, fallbackModulo = '01') {
  const filename = file?.name || '';
  const norm = normalizeName(filename);

  const exact = EXACT_FILE_RULES.find((rule) => norm.includes(rule.match));
  if (exact) {
    return exact;
  }

  if (norm.includes('brigada')) {
    return {
      modulo: '11',
      titulo: prettifyFallbackTitle(filename),
      tipo: 'BRIGADA (OCULTO)',
      skipStudentPublish: true,
    };
  }

  const guessedModulo = inferModuleByKeywords(norm) || fallbackModulo;
  const isPdf = filename.toLowerCase().endsWith('.pdf');
  return {
    modulo: guessedModulo,
    titulo: prettifyFallbackTitle(filename),
    tipo: isPdf ? 'APOSTILA PDF' : 'GUIA VISUAL',
    skipStudentPublish: false,
  };
}
