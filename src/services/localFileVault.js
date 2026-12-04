/**
 * ============================================================================
 * COFRE HÍBRIDO DE ARQUIVOS — SUPABASE STORAGE (PRIVADO/RLS) + INDEXEDDB
 * ============================================================================
 * - Bucket `black-arquivos` opera em modo privado (`public = false`) com RLS:
 *   • `apostilas/*` e `documentos/*`: leitura para alunos matriculados + Admin; escrita só Admin.
 *   • `atestados/<studentId>/*`: leitura/escrita apenas pelo próprio aluno e Admin.
 *   • `boletos/<studentId>/*`: leitura apenas pelo próprio aluno e Admin; escrita só Admin.
 * - Gera Signed URLs temporárias (`createSignedUrl`) sob demanda via JWT autenticado.
 * - Mantém cache local no IndexedDB como fallback instantâneo offline.
 */
import { supabase, isSupabaseReady, SUPABASE_STORAGE_BUCKET } from './supabaseClient';
import { queueSupabaseKeyPush } from './supabaseSyncService';

const DB_NAME = 'black_aph_file_vault_v1';
const STORE_NAME = 'files';
const STORAGE_URL_MAP_KEY = 'black_aph_supabase_file_urls_v1';
const STUDENT_SESSION_KEY = 'black_aph_student_session_v1';
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

function readRemoteUrlMap() {
  try {
    const raw = localStorage.getItem(STORAGE_URL_MAP_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeRemoteUrlRecord(fileId, meta) {
  try {
    const map = readRemoteUrlMap();
    map[fileId] = meta;
    localStorage.setItem(STORAGE_URL_MAP_KEY, JSON.stringify(map));
    queueSupabaseKeyPush(STORAGE_URL_MAP_KEY, map);
  } catch {
    // ignora
  }
}

function removeRemoteUrlRecord(fileId) {
  try {
    const map = readRemoteUrlMap();
    delete map[fileId];
    localStorage.setItem(STORAGE_URL_MAP_KEY, JSON.stringify(map));
    queueSupabaseKeyPush(STORAGE_URL_MAP_KEY, map);
  } catch {
    // ignora
  }
}

function resolveActiveStudentId(explicitStudentId = '') {
  if (explicitStudentId) return String(explicitStudentId).trim();
  try {
    const raw =
      sessionStorage.getItem(STUDENT_SESSION_KEY) || localStorage.getItem(STUDENT_SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed?.id) return String(parsed.id).trim();
  } catch {
    // ignora
  }
  return 'geral';
}

function detectMimeFromMagicBytes(buffer) {
  const bytes = new Uint8Array(buffer.slice(0, 12));
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return 'application/pdf';
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return '';
}

function openVaultDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function inferMimeType(name = '', rawType = '') {
  if (rawType) return rawType;
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

function resolveStorageFolder(fileId = '', studentId = '') {
  if (fileId.startsWith('mat-')) return 'apostilas';
  if (fileId.startsWith('just-')) return `atestados/${resolveActiveStudentId(studentId)}`;
  if (fileId.startsWith('bol')) return `boletos/${resolveActiveStudentId(studentId)}`;
  return 'documentos';
}

function sanitizeFileName(name = 'arquivo.pdf') {
  return String(name || 'arquivo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Salva os bytes no IndexedDB local e, quando o Supabase estiver conectado,
 * envia para o caminho autorizado no bucket privado `black-arquivos`.
 */
export async function saveFileToVault(fileId, file, opts = {}) {
  if (!file || file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Arquivo excede o limite seguro de 25 MB.');
  }
  const buffer = await file.arrayBuffer();
  const detectedMime = detectMimeFromMagicBytes(buffer);
  const declaredMime = inferMimeType(file.name, file.type);
  const mimeType = detectedMime || declaredMime;
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error('Formato não permitido. Envie apenas PDF, PNG, JPG ou WEBP.');
  }

  // 1. Upload para Supabase Storage quando conectado e autenticado (revalidado via getUser)
  if (isSupabaseReady() && supabase) {
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (!userErr && userData?.user) {
      const folder = resolveStorageFolder(fileId, opts?.studentId);
      const storagePath = `${folder}/${fileId}_${sanitizeFileName(file.name)}`;
      const { error } = await supabase.storage
        .from(SUPABASE_STORAGE_BUCKET)
        .upload(storagePath, buffer, {
          contentType: mimeType,
          upsert: true,
        });

      if (error) {
        throw new Error(`Não foi possível enviar "${file.name}" para o armazenamento seguro.`);
      }

      writeRemoteUrlRecord(fileId, {
        storagePath,
        name: file.name || 'arquivo',
        type: mimeType,
      });
    }
  }

  // 2. Grava cache local IndexedDB (garante funcionamento imediato e offline)
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(
      {
        buffer,
        name: file.name || 'arquivo',
        type: mimeType,
        size: file.size || buffer.byteLength || 0,
        savedAt: Date.now(),
      },
      fileId
    );
    tx.oncomplete = () => resolve(fileId);
    tx.onerror = () => reject(tx.error);
  });
}

export function getUploadedFileStoragePath(fileId) {
  if (!fileId) return '';
  return readRemoteUrlMap()?.[fileId]?.storagePath || '';
}

export function getUploadedFileRemoteUrl(fileId) {
  if (!fileId) return '';
  return readRemoteUrlMap()?.[fileId]?.url || '';
}

/**
 * Gera uma Signed URL temporária (1 hora) no Supabase Storage privado (via RLS JWT)
 * ou recria Blob URL via IndexedDB local.
 */
export async function loadFileUrlFromVault(fileId, opts = {}) {
  const remoteMeta = fileId ? readRemoteUrlMap()?.[fileId] : null;
  const storagePath = opts?.storagePath || remoteMeta?.storagePath || '';

  if (storagePath && isSupabaseReady() && supabase) {
    try {
      const { data, error } = await supabase.storage
        .from(SUPABASE_STORAGE_BUCKET)
        .createSignedUrl(storagePath, 3600);
      if (!error && data?.signedUrl) {
        return {
          url: data.signedUrl,
          name: opts?.name || remoteMeta?.name || 'arquivo',
          type: opts?.type || remoteMeta?.type || 'application/pdf',
          isSignedUrl: true,
        };
      }
    } catch {
      // fallback para IndexedDB ou URL antiga
    }
  }

  if (remoteMeta?.url && /^https?:\/\//i.test(remoteMeta.url)) {
    return {
      url: remoteMeta.url,
      name: remoteMeta.name || 'arquivo',
      type: remoteMeta.type || 'application/pdf',
    };
  }

  if (!fileId) return null;

  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(fileId);
    req.onsuccess = () => {
      const record = req.result;
      if (!record) {
        resolve(null);
        return;
      }
      const mimeType = inferMimeType(record.name, record.type || record.blob?.type);
      const blob = record.buffer
        ? new Blob([record.buffer], { type: mimeType })
        : record.blob
        ? new Blob([record.blob], { type: mimeType })
        : null;
      if (!blob) {
        resolve(null);
        return;
      }
      const objectUrl = URL.createObjectURL(blob);
      resolve({
        url: objectUrl,
        name: record.name,
        type: mimeType,
      });
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteFileFromVault(fileId, opts = {}) {
  if (!fileId && !opts?.storagePath) return;
  try {
    const remoteMeta = fileId ? readRemoteUrlMap()?.[fileId] : null;
    const storagePath = opts?.storagePath || remoteMeta?.storagePath;
    if (storagePath && isSupabaseReady() && supabase) {
      await supabase.storage.from(SUPABASE_STORAGE_BUCKET).remove([storagePath]);
    }
    if (fileId) removeRemoteUrlRecord(fileId);

    if (fileId) {
      const db = await openVaultDB();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(fileId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch {
    // ignora
  }
}
