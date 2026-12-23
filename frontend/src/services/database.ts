// src/services/database.ts
import axios from 'axios';
import { getSQLiteDB, runSQL, queryAll, queryOne, flushSQLite } from './sqlite';
import { stripCountryCode } from '../utils/phoneFormatter';
import { applyBilateralNetting } from '../utils/netting';
import { mergeReceiptUrls, parseReceiptUrls } from '../utils/receiptShare';
import type { Amigo, Corrida, Grupo, MembroSaldo, SyncStatus, Transferencia, UserProfile, AppNotification } from '../types';

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r =
      typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
        ? crypto.getRandomValues(new Uint8Array(1))[0] & 15
        : (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function normalizeApiUrl(raw: string): string {
  let cleaned = (raw || '').trim().replace(/\/+$/, '');
  if (!cleaned) {
    if (
      typeof window !== 'undefined' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      return `${window.location.origin}/api`;
    }
    return 'http://localhost:5000/api';
  }
  if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://') && !cleaned.startsWith('/')) {
    cleaned = `http://${cleaned}`;
  }
  return cleaned.endsWith('/api') ? cleaned : `${cleaned}/api`;
}

const CUSTOM_API_URL_KEY = 'rachapp_custom_api_url';
const PENDING_OFFLINE_AUTH_KEY = 'rachapp_pending_offline_auth';
export const OFFLINE_TOKEN = '__OFFLINE_PENDING_AUTH__';
export const OFFLINE_USER_ID = 'local-offline-user';

export interface PendingOfflineAuth {
  mode: 'register' | 'login' | 'guest';
  name?: string;
  email?: string;
  phone?: string;
  password?: string;
  pix_key?: string;
  createdAt: string;
}

export function isOfflineToken(token?: string | null): boolean {
  return Boolean(token && token.startsWith('__OFFLINE_'));
}

export function getPendingOfflineAuth(): PendingOfflineAuth | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(PENDING_OFFLINE_AUTH_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PendingOfflineAuth;
  } catch {
    return null;
  }
}

function setPendingOfflineAuth(data: PendingOfflineAuth | null) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!data) {
      window.localStorage.removeItem(PENDING_OFFLINE_AUTH_KEY);
    } else {
      window.localStorage.setItem(PENDING_OFFLINE_AUTH_KEY, JSON.stringify(data));
    }
  } catch {
    // ignore storage errors
  }
}

function loadInitialApiBaseUrl(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(CUSTOM_API_URL_KEY);
      if (saved && saved.trim()) {
        return normalizeApiUrl(saved);
      }
    }
  } catch {
    // ignore storage errors
  }
  return normalizeApiUrl(import.meta.env.VITE_API_URL || '');
}

let currentApiBaseUrl = loadInitialApiBaseUrl();

export function getApiBaseUrl(): string {
  return currentApiBaseUrl;
}

export function setCustomApiUrl(newUrl: string): string {
  const trimmed = (newUrl || '').trim();
  if (!trimmed) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(CUSTOM_API_URL_KEY);
      }
    } catch {
      // ignore
    }
    currentApiBaseUrl = normalizeApiUrl(import.meta.env.VITE_API_URL || '');
  } else {
    currentApiBaseUrl = normalizeApiUrl(trimmed);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(CUSTOM_API_URL_KEY, currentApiBaseUrl);
      }
    } catch {
      // ignore
    }
  }
  api.defaults.baseURL = currentApiBaseUrl;
  return currentApiBaseUrl;
}

export const api = axios.create({
  baseURL: currentApiBaseUrl,
  timeout: 20000,
});

let memoryToken: string | null = null;
let isSyncing = false;
let activeSyncPromise: Promise<boolean> | null = null;
let pendingResync = false;
let pendingPullAfterPush = false;
let localMutationSeq = 0;
let lastSyncedAt: string | null = null;
let syncListeners: Array<(status: SyncStatus) => void> = [];

const PUBLIC_AUTH_PATHS = ['/auth/login', '/auth/register', '/auth/verify', '/auth/reset-password'];

api.interceptors.request.use(async (config) => {
  const url = String(config.url || '');
  if (PUBLIC_AUTH_PATHS.some((p) => url === p || url.endsWith(p))) {
    return config;
  }
  if (!memoryToken) {
    try {
      const session = await queryOne<{ token: string }>('SELECT token FROM auth_session WHERE id = 1');
      if (session?.token) {
        memoryToken = session.token;
      }
    } catch {
      // ignore if not ready
    }
  }
  if (memoryToken && !isOfflineToken(memoryToken) && config.headers) {
    config.headers.Authorization = `Bearer ${memoryToken}`;
  }
  return config;
});

async function notifySyncListeners(stateOverride?: SyncStatus['state']) {
  try {
    const queueCountRow = await queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM sync_queue');
    const pendingCount = Number(queueCountRow?.cnt || 0);
    const state: SyncStatus['state'] =
      stateOverride || (isSyncing ? 'syncing' : pendingCount > 0 ? 'pending' : 'synced');
    const status: SyncStatus = { state, pendingCount, lastSyncedAt };
    syncListeners.forEach((cb) => cb(status));
  } catch {
    // ignore
  }
}

async function enqueueSync(entity: string, action: string, entityId: string, payload?: any) {
  localMutationSeq += 1;
  await runSQL(
    `INSERT INTO sync_queue (entity, action, entity_id, payload, created_at) VALUES (?, ?, ?, ?, ?)`,
    [entity, action, entityId, payload ? JSON.stringify(payload) : null, new Date().toISOString()]
  );
  await notifySyncListeners('pending');
}

function toIsoDateOnly(dateInput?: string | Date | null): string {
  if (!dateInput) {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  if (typeof dateInput === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) return dateInput;
    if (dateInput.includes('T')) return dateInput.split('T')[0];
  }
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

async function pruneExpiredReadNotifications(): Promise<void> {
  try {
    const cutoffMs = Date.now() - SEVEN_DAYS_MS;
    const readRows = await queryAll<{ id: string; read_at?: string | null; created_at?: string | null }>(
      `SELECT id, read_at, created_at FROM notifications WHERE read = 1`
    );
    const expiredIds = readRows
      .filter((r) => {
        const ref = r.read_at || r.created_at;
        if (!ref) return false;
        const ts = new Date(ref).getTime();
        return !isNaN(ts) && ts <= cutoffMs;
      })
      .map((r) => r.id);

    if (expiredIds.length > 0) {
      for (const id of expiredIds) {
        await runSQL('DELETE FROM notifications WHERE id = ?', [id], false);
      }
      await flushSQLite();
    }
  } catch (err) {
    console.warn('Aviso ao limpar notificações antigas já lidas:', err);
  }
}

const recentlyRealtimeUpsertedIds = new Map<string, number>();

function isRecentlyRealtimeUpserted(id: string): boolean {
  const ts = recentlyRealtimeUpsertedIds.get(id);
  if (!ts) return false;
  if (Date.now() - ts > 15000) {
    recentlyRealtimeUpsertedIds.delete(id);
    return false;
  }
  return true;
}

export async function applyRealtimeExpenseUpsert(payload: {
  expense?: any;
  friends?: any[];
}): Promise<void> {
  if (!payload?.expense?.id) return;
  try {
    const db = await getSQLiteDB();
    const session = await queryOne<any>('SELECT user_id FROM auth_session WHERE id = 1');
    const currentUserId = session?.user_id || '';
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    db.run('BEGIN TRANSACTION');
    try {
      if (Array.isArray(payload.friends)) {
        for (const f of payload.friends) {
          if (!f?.id) continue;
          recentlyRealtimeUpsertedIds.set(f.id, nowMs);
          db.run(
            `INSERT OR REPLACE INTO friends (id, user_id, name, phone, pix_key, color, avatar_url, is_favorite, has_account, auto_accept_rule, synced, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            [
              f.id,
              f.user_id || currentUserId,
              f.name || f.nome || 'Amigo',
              stripCountryCode(f.phone || f.telefone || ''),
              f.pix_key || f.pix || '',
              f.color || f.cor || 'bg-sky-500',
              f.avatar_url || null,
              f.is_favorite || f.favorito ? 1 : 0,
              f.has_account || f.is_registered ? 1 : 0,
              f.auto_accept_rule || 'DEFAULT',
              nowIso,
            ]
          );
        }
      }

      const e = payload.expense;
      const creatorName =
        e.owner?.name ||
        e.created_by_name ||
        (e.is_creator ? 'Você' : e.participants?.[0]?.friend?.name || e.paidByFriend?.name || '') ||
        '';
      recentlyRealtimeUpsertedIds.set(e.id, nowMs);
      db.run(
        `INSERT OR REPLACE INTO expenses (
          id, user_id, created_by_user_id, created_by_name, group_id, paid_by_friend_id, title, tag, total_amount, self_amount_owed, self_amount_paid, self_receipt_url, self_status, expense_date, synced
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          e.id,
          e.user_id || currentUserId,
          e.created_by_user_id || e.original_owner_id || (e.is_creator ? currentUserId : '') || '',
          creatorName,
          e.group_id || null,
          e.paid_by_friend_id || null,
          e.title || '',
          e.tag || 'Uber',
          Number(e.total_amount || 0),
          Number(e.self_amount_owed || 0),
          Number(e.self_amount_paid || 0),
          e.self_receipt_url || null,
          e.self_status || 'ACCEPTED',
          toIsoDateOnly(e.expense_date),
        ]
      );

      if (Array.isArray(e.participants)) {
        db.run('DELETE FROM expense_participants WHERE expense_id = ?', [e.id]);
        for (const p of e.participants) {
          db.run(
            `INSERT OR REPLACE INTO expense_participants (expense_id, friend_id, amount_owed, amount_paid, receipt_url, status)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
              e.id,
              p.friend_id,
              Number(p.amount_owed || 0),
              Number(p.amount_paid || 0),
              p.receipt_url || null,
              p.status || 'ACCEPTED',
            ]
          );
        }
      }

      db.run('COMMIT');
    } catch (txErr) {
      db.run('ROLLBACK');
      throw txErr;
    }

    lastSyncedAt = nowIso;
    await notifySyncListeners('synced');
    flushSQLite().catch(() => {});
  } catch (err) {
    console.warn('Aviso ao aplicar racha em tempo real:', err);
  }
}

export async function applyRealtimeExpenseDelete(expenseId: string): Promise<void> {
  if (!expenseId) return;
  try {
    recentlyRealtimeUpsertedIds.delete(expenseId);
    await runSQL('DELETE FROM expense_participants WHERE expense_id = ?', [expenseId], false);
    await runSQL('DELETE FROM expenses WHERE id = ?', [expenseId], true);
    lastSyncedAt = new Date().toISOString();
    await notifySyncListeners('synced');
  } catch (err) {
    console.warn('Aviso ao remover racha em tempo real:', err);
  }
}

export async function applyRealtimeNotificationUpsert(notif: AppNotification): Promise<void> {
  if (!notif?.id) return;
  try {
    const readAt = notif.read_at || (notif.read ? notif.created_at || new Date().toISOString() : null);
    await runSQL(
      `INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, data, read, read_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        notif.id,
        notif.user_id || '',
        notif.type || 'EXPENSE_ADDED',
        notif.title || '',
        notif.message || '',
        notif.data ? (typeof notif.data === 'string' ? notif.data : JSON.stringify(notif.data)) : null,
        notif.read ? 1 : 0,
        readAt,
        notif.created_at || new Date().toISOString(),
      ],
      true
    );
    lastSyncedAt = new Date().toISOString();
    await notifySyncListeners('synced');
  } catch (err) {
    console.warn('Aviso ao salvar notificação em tempo real:', err);
  }
}

async function saveRemoteSnapshotToSQLite(data: {
  token?: string;
  user?: any;
  friends?: any[];
  groups?: any[];
  expenses?: any[];
  notifications?: any[];
}) {
  const db = await getSQLiteDB();

  const pendingRows = await queryAll<{ entity_id: string }>('SELECT entity_id FROM sync_queue');
  const unsyncedFriendIds = await queryAll<{ id: string }>('SELECT id FROM friends WHERE synced = 0');
  const unsyncedGroupIds = await queryAll<{ id: string }>('SELECT id FROM groups_table WHERE synced = 0');
  const unsyncedExpIds = await queryAll<{ id: string }>('SELECT id FROM expenses WHERE synced = 0');
  const pendingIds = new Set([
    ...pendingRows.map((r) => r.entity_id),
    ...unsyncedFriendIds.map((r) => r.id),
    ...unsyncedGroupIds.map((r) => r.id),
    ...unsyncedExpIds.map((r) => r.id),
  ]);
  const localFriends = await queryAll<{ id: string; phone: string }>(
    'SELECT id, phone FROM friends WHERE synced = 1'
  );
  const localGroups = await queryAll<{ id: string }>(
    'SELECT id FROM groups_table WHERE synced = 1'
  );
  const localExps = await queryAll<{ id: string }>(
    'SELECT id FROM expenses WHERE synced = 1'
  );
  const currentSession = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');

  db.run('BEGIN TRANSACTION');
  try {
    if (data.token) {
      memoryToken = data.token;
      db.run('UPDATE auth_session SET token = ? WHERE id = 1', [data.token]);
    }

    if (data.user) {
      // Se o utilizador tiver acabado de editar o pix localmente (pendente na fila), preserva o local
      const hasPendingProfile = pendingIds.has('me') || pendingIds.has(data.user.id);
      if (!hasPendingProfile) {
        const preservedPix = data.user.pix_key || currentSession?.pix_key || '';
        const nextAvatar =
          data.user.avatar_url !== undefined
            ? data.user.avatar_url || null
            : currentSession?.avatar_url || null;
        const nextFriendCode = data.user.friend_code || currentSession?.friend_code || null;
        const nextAutoAccept =
          data.user.auto_accept_expenses !== undefined
            ? data.user.auto_accept_expenses
              ? 1
              : 0
            : currentSession?.auto_accept_expenses
            ? 1
            : 0;
        db.run(
          `UPDATE auth_session SET name = ?, email = ?, phone = ?, pix_key = ?, avatar_url = ?, friend_code = ?, auto_accept_expenses = ?, phone_verified = ?, updated_at = ? WHERE id = 1`,
          [
            data.user.name || currentSession?.name || '',
            data.user.email || currentSession?.email || '',
            stripCountryCode(data.user.phone || currentSession?.phone || ''),
            preservedPix,
            nextAvatar,
            nextFriendCode,
            nextAutoAccept,
            data.user.phone_verified ? 1 : 0,
            new Date().toISOString(),
          ]
        );
      }
    }

    if (Array.isArray(data.friends)) {
      const remoteFriendIds = new Set(data.friends.map((f) => f.id));
      const remoteByPhone = new Map<string, string>();
      for (const f of data.friends) {
        const normPh = stripCountryCode(f.phone || f.telefone || '');
        if (normPh) {
          remoteByPhone.set(normPh, f.id);
        }
      }

      for (const lf of localFriends) {
        if (!remoteFriendIds.has(lf.id) && !pendingIds.has(lf.id) && !isRecentlyRealtimeUpserted(lf.id)) {
          const normLocalPh = stripCountryCode(lf.phone || '');
          const replacementId = normLocalPh ? remoteByPhone.get(normLocalPh) : undefined;
          if (replacementId && replacementId !== lf.id) {
            db.run('UPDATE expense_participants SET friend_id = ? WHERE friend_id = ?', [
              replacementId,
              lf.id,
            ]);
            db.run('UPDATE expenses SET paid_by_friend_id = ? WHERE paid_by_friend_id = ?', [
              replacementId,
              lf.id,
            ]);
            db.run('UPDATE group_members SET friend_id = ? WHERE friend_id = ?', [
              replacementId,
              lf.id,
            ]);
          }
          db.run('DELETE FROM friends WHERE id = ?', [lf.id]);
        }
      }

      for (const f of data.friends) {
        if (pendingIds.has(f.id)) continue;
        db.run(
          `INSERT OR REPLACE INTO friends (id, user_id, name, phone, pix_key, color, avatar_url, is_favorite, has_account, auto_accept_rule, synced, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            f.id,
            f.user_id || data.user?.id || '',
            f.name || f.nome || '',
            stripCountryCode(f.phone || f.telefone || ''),
            f.pix_key || f.pix || '',
            f.color || f.cor || 'bg-sky-500',
            f.avatar_url || null,
            f.is_favorite || f.favorito ? 1 : 0,
            f.has_account || f.is_registered ? 1 : 0,
            f.auto_accept_rule || 'DEFAULT',
            new Date().toISOString(),
          ]
        );
      }
    }

    if (Array.isArray(data.groups)) {
      const remoteGroupIds = new Set(data.groups.map((g) => g.id));
      for (const lg of localGroups) {
        if (!remoteGroupIds.has(lg.id) && !pendingIds.has(lg.id)) {
          db.run('DELETE FROM groups_table WHERE id = ?', [lg.id]);
          db.run('DELETE FROM group_members WHERE group_id = ?', [lg.id]);
        }
      }

      for (const g of data.groups) {
        if (pendingIds.has(g.id)) continue;
        db.run(
          `INSERT OR REPLACE INTO groups_table (id, name, avatar_url, invite_code, created_by, created_at, synced)
           VALUES (?, ?, ?, ?, ?, ?, 1)`,
          [
            g.id,
            g.name,
            g.avatar_url || null,
            g.invite_code || null,
            g.created_by || data.user?.id || '',
            g.created_at || new Date().toISOString(),
          ]
        );

        if (Array.isArray(g.members)) {
          db.run('DELETE FROM group_members WHERE group_id = ?', [g.id]);
          for (const m of g.members) {
            const memberId = m.id || `${g.id}_${m.friend_id || m.user_id || Math.random()}`;
            db.run(
              `INSERT OR REPLACE INTO group_members (id, group_id, user_id, friend_id, synced)
               VALUES (?, ?, ?, ?, 1)`,
              [memberId, g.id, m.user_id || m.user?.id || null, m.friend_id || m.friend?.id || null]
            );
          }
        }
      }
    }

    if (Array.isArray(data.expenses)) {
      const remoteExpIds = new Set(data.expenses.map((e) => e.id));
      for (const le of localExps) {
        if (!remoteExpIds.has(le.id) && !pendingIds.has(le.id) && !isRecentlyRealtimeUpserted(le.id)) {
          db.run('DELETE FROM expenses WHERE id = ?', [le.id]);
          db.run('DELETE FROM expense_participants WHERE expense_id = ?', [le.id]);
        }
      }

      for (const e of data.expenses) {
        if (pendingIds.has(e.id)) continue;
        const creatorName =
          e.owner?.name ||
          e.created_by_name ||
          (e.is_creator ? data.user?.name : e.participants?.[0]?.friend?.name || e.paidByFriend?.name) ||
          '';
        db.run(
          `INSERT OR REPLACE INTO expenses (
            id, user_id, created_by_user_id, created_by_name, group_id, paid_by_friend_id, title, tag, total_amount, self_amount_owed, self_amount_paid, self_receipt_url, self_status, expense_date, synced
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [
            e.id,
            e.user_id || data.user?.id || '',
            e.created_by_user_id || e.original_owner_id || (e.is_creator ? data.user?.id : '') || (e.user_id === data.user?.id ? data.user?.id : '') || '',
            creatorName,
            e.group_id || null,
            e.paid_by_friend_id || null,
            e.title || '',
            e.tag || 'Uber',
            Number(e.total_amount || 0),
            Number(e.self_amount_owed || 0),
            Number(e.self_amount_paid || 0),
            e.self_receipt_url || null,
            e.self_status || 'ACCEPTED',
            toIsoDateOnly(e.expense_date),
          ]
        );

        if (Array.isArray(e.participants)) {
          db.run('DELETE FROM expense_participants WHERE expense_id = ?', [e.id]);
          for (const p of e.participants) {
            db.run(
              `INSERT OR REPLACE INTO expense_participants (expense_id, friend_id, amount_owed, amount_paid, receipt_url, status)
               VALUES (?, ?, ?, ?, ?, ?)`,
              [
                e.id,
                p.friend_id,
                Number(p.amount_owed || 0),
                Number(p.amount_paid || 0),
                p.receipt_url || null,
                p.status || 'ACCEPTED',
              ]
            );
          }
        }
      }
    }

    if (Array.isArray(data.notifications)) {
      const cutoffMs = Date.now() - SEVEN_DAYS_MS;
      db.run('DELETE FROM notifications');
      for (const n of data.notifications) {
        const refDate = n.read ? n.read_at || n.created_at : null;
        if (n.read && refDate) {
          const refMs = new Date(refDate).getTime();
          if (!isNaN(refMs) && refMs <= cutoffMs) {
            continue;
          }
        }
        db.run(
          `INSERT OR REPLACE INTO notifications (id, user_id, type, title, message, data, read, read_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            n.id,
            n.user_id,
            n.type,
            n.title,
            n.message,
            n.data ? (typeof n.data === 'string' ? n.data : JSON.stringify(n.data)) : null,
            n.read ? 1 : 0,
            n.read_at || (n.read ? n.created_at || new Date().toISOString() : null),
            n.created_at || new Date().toISOString(),
          ]
        );
      }
    }

    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }

  lastSyncedAt = new Date().toISOString();
  await notifySyncListeners('synced');
  await flushSQLite();
}

async function remapLocalFriendId(oldId: string, newId: string) {
  if (!oldId || !newId || oldId === newId) return;
  try {
    await runSQL('DELETE FROM friends WHERE id = ?', [newId], false);
    await runSQL('UPDATE friends SET id = ?, synced = 1 WHERE id = ?', [newId, oldId], false);
    await runSQL('UPDATE expense_participants SET friend_id = ? WHERE friend_id = ?', [newId, oldId], false);
    await runSQL('UPDATE expenses SET paid_by_friend_id = ? WHERE paid_by_friend_id = ?', [newId, oldId], false);
    await runSQL('UPDATE group_members SET friend_id = ? WHERE friend_id = ?', [newId, oldId], false);

    const remainingQueue = await queryAll<{ id: number; entity_id: string; payload: string | null }>(
      'SELECT id, entity_id, payload FROM sync_queue'
    );
    for (const q of remainingQueue) {
      let changed = false;
      let nextEntityId = q.entity_id;
      let nextPayload = q.payload;

      if (q.entity_id === oldId) {
        nextEntityId = newId;
        changed = true;
      }
      if (q.payload && q.payload.includes(oldId)) {
        nextPayload = q.payload.split(oldId).join(newId);
        changed = true;
      }
      if (changed) {
        await runSQL(
          'UPDATE sync_queue SET entity_id = ?, payload = ? WHERE id = ?',
          [nextEntityId, nextPayload, q.id],
          false
        );
      }
    }
  } catch (err) {
    console.warn('Aviso ao remapear ID de amigo local:', err);
  }
}

async function buildFriendsMeta(friendIds: string[]): Promise<Record<string, any>> {
  const uniqueIds = Array.from(new Set((friendIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  const meta: Record<string, any> = {};
  for (const fId of uniqueIds) {
    const f = await queryOne<any>('SELECT id, name, phone, pix_key, color FROM friends WHERE id = ?', [
      fId,
    ]);
    if (f) {
      meta[fId] = {
        id: f.id,
        name: f.name || 'Amigo',
        phone: f.phone || '',
        pix_key: f.pix_key || '',
        color: f.color || 'bg-sky-500',
      };
    }
  }
  return meta;
}

async function recoverOrphanedUnsyncedRows() {
  try {
    const queueRows = await queryAll<{ entity_id: string }>('SELECT entity_id FROM sync_queue');
    const queuedIds = new Set(queueRows.map((r) => r.entity_id));
    const nowIso = new Date().toISOString();

    const unsyncedFriends = await queryAll<any>('SELECT * FROM friends WHERE synced = 0');
    for (const f of unsyncedFriends) {
      if (!f.id || queuedIds.has(f.id)) continue;
      const payload = {
        id: f.id,
        name: f.name || 'Amigo',
        phone: f.phone || '',
        pix_key: f.pix_key || '',
        color: f.color || 'bg-sky-500',
        is_favorite: Boolean(f.is_favorite),
      };
      await runSQL(
        `INSERT INTO sync_queue (entity, action, entity_id, payload, created_at) VALUES (?, ?, ?, ?, ?)`,
        ['friend', 'create', f.id, JSON.stringify(payload), nowIso],
        false
      );
      queuedIds.add(f.id);
    }

    const unsyncedGroups = await queryAll<any>('SELECT * FROM groups_table WHERE synced = 0');
    for (const g of unsyncedGroups) {
      if (!g.id || queuedIds.has(g.id)) continue;
      const memberRows = await queryAll<{ friend_id: string }>(
        'SELECT friend_id FROM group_members WHERE group_id = ? AND friend_id IS NOT NULL',
        [g.id]
      );
      const friendIds = memberRows.map((m) => m.friend_id).filter(Boolean);
      const payload = {
        id: g.id,
        name: g.name || 'Grupo',
        friendIds,
        avatar_url: g.avatar_url || null,
      };
      await runSQL(
        `INSERT INTO sync_queue (entity, action, entity_id, payload, created_at) VALUES (?, ?, ?, ?, ?)`,
        ['group', 'create', g.id, JSON.stringify(payload), nowIso],
        false
      );
      queuedIds.add(g.id);
    }

    const unsyncedExpenses = await queryAll<any>('SELECT * FROM expenses WHERE synced = 0');
    for (const e of unsyncedExpenses) {
      if (!e.id || queuedIds.has(e.id)) continue;
      const partRows = await queryAll<{
        friend_id: string;
        amount_owed: number;
        amount_paid: number;
      }>('SELECT friend_id, amount_owed, amount_paid FROM expense_participants WHERE expense_id = ?', [
        e.id,
      ]);
      const participantIds = partRows.map((p) => p.friend_id).filter(Boolean);
      if (participantIds.length === 0) continue;

      const pagamentos: Record<string, number> = {};
      const valoresDevidos: Record<string, number> = {};
      for (const p of partRows) {
        valoresDevidos[p.friend_id] = Number(p.amount_owed || 0);
        pagamentos[p.friend_id] = Number(p.amount_paid || 0);
      }

      const payload = {
        id: e.id,
        groupId: e.group_id || null,
        paidByFriendId: e.paid_by_friend_id || null,
        title: e.title || 'Racha',
        tag: e.tag || 'Uber',
        totalAmount: Number(e.total_amount || 0),
        expenseDate: toIsoDateOnly(e.expense_date),
        participantIds,
        pagamentos,
        valoresDevidos,
        selfAmountOwed: Number(e.self_amount_owed || 0),
      };
      await runSQL(
        `INSERT INTO sync_queue (entity, action, entity_id, payload, created_at) VALUES (?, ?, ?, ?, ?)`,
        ['expense', 'create', e.id, JSON.stringify(payload), nowIso],
        false
      );
      queuedIds.add(e.id);
    }
  } catch (err) {
    console.warn('Aviso ao recuperar itens locais pendentes:', err);
  }
}

let activePushQueuePromise: Promise<boolean> | null = null;

async function pushPendingQueue(): Promise<boolean> {
  if (activePushQueuePromise) {
    return activePushQueuePromise;
  }

  activePushQueuePromise = (async () => {
    let pushedAny = false;
    try {
      await recoverOrphanedUnsyncedRows();

      while (true) {
        const queue = await queryAll<{
          id: number;
          entity: string;
          action: string;
          entity_id: string;
          payload: string | null;
        }>(
          `SELECT * FROM sync_queue
           ORDER BY
             CASE entity
               WHEN 'profile' THEN 1
               WHEN 'friend' THEN 2
               WHEN 'group' THEN 3
               WHEN 'expense' THEN 4
               WHEN 'payment' THEN 5
               ELSE 6
             END ASC,
             id ASC`
        );

        if (queue.length === 0) break;
        pushedAny = true;

        for (const item of queue) {
          const currentRow = await queryOne<{ payload: string | null; entity_id: string }>(
            'SELECT payload, entity_id FROM sync_queue WHERE id = ?',
            [item.id]
          );
          const effectiveEntityId = currentRow ? currentRow.entity_id : item.entity_id;
          const rawPayload = currentRow ? currentRow.payload : item.payload;
          const payload = rawPayload ? JSON.parse(rawPayload) : {};

          try {
            if (item.entity === 'profile' && item.action === 'update') {
              await api.put('/auth/profile', payload);
            } else if (item.entity === 'friend') {
              if (item.action === 'create') {
                const { data: createdFriend } = await api.post('/friends', payload);
                if (createdFriend?.id && createdFriend.id !== effectiveEntityId) {
                  await remapLocalFriendId(effectiveEntityId, createdFriend.id);
                } else {
                  await runSQL('UPDATE friends SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
                }
              } else if (item.action === 'update') {
                await api.put(`/friends/${effectiveEntityId}`, payload);
                await runSQL('UPDATE friends SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
              } else if (item.action === 'favorite') {
                await api.patch(`/friends/${effectiveEntityId}/favorite`);
                await runSQL('UPDATE friends SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
              } else if (item.action === 'delete') {
                await api.delete(`/friends/${effectiveEntityId}`);
              }
            } else if (item.entity === 'group') {
              if (item.action === 'create') {
                const friendsMeta = await buildFriendsMeta(payload.friendIds || []);
                await api.post('/groups', { ...payload, friendsMeta });
                await runSQL('UPDATE groups_table SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
              } else if (item.action === 'update') {
                const friendsMeta = await buildFriendsMeta(payload.friendIds || []);
                await api.put(`/groups/${effectiveEntityId}`, { ...payload, friendsMeta });
                await runSQL('UPDATE groups_table SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
              } else if (item.action === 'delete') {
                await api.delete(`/groups/${effectiveEntityId}`);
              } else if (item.action === 'leave') {
                await api.post(`/groups/${effectiveEntityId}/leave`);
              } else if (item.action === 'add_member') {
                await api.post(`/groups/${effectiveEntityId}/members`, payload);
              } else if (item.action === 'remove_member') {
                await api.delete(`/groups/${effectiveEntityId}/members/${payload.memberId}`);
              }
            } else if (item.entity === 'expense') {
              const refFriendIds = [
                ...(Array.isArray(payload.participantIds) ? payload.participantIds : []),
                ...(payload.paidByFriendId ? [payload.paidByFriendId] : []),
              ];
              const friendsMeta = await buildFriendsMeta(refFriendIds);
              if (item.action === 'create') {
                await api.post('/finances/expenses', { ...payload, friendsMeta });
                await runSQL('UPDATE expenses SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
              } else if (item.action === 'update') {
                await api.put(`/finances/expenses/${effectiveEntityId}`, { ...payload, friendsMeta });
                await runSQL('UPDATE expenses SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
              } else if (item.action === 'accept') {
                await api.post(`/finances/expenses/${effectiveEntityId}/accept`);
                await runSQL('UPDATE expenses SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
              } else if (item.action === 'reject') {
                await api.post(`/finances/expenses/${effectiveEntityId}/reject`);
                await runSQL('UPDATE expenses SET synced = 1 WHERE id = ?', [effectiveEntityId], false);
              } else if (item.action === 'delete') {
                await api.delete(`/finances/expenses/${effectiveEntityId}`);
              }
            } else if (item.entity === 'payment') {
              if (item.action === 'register') {
                await api.post('/finances/payments', payload);
              } else if (item.action === 'set_participant') {
                await api.post(`/finances/expenses/${effectiveEntityId}/payment`, payload);
              }
            }

            await runSQL('DELETE FROM sync_queue WHERE id = ?', [item.id], false);
          } catch (itemError: any) {
            const status = itemError?.response?.status;
            if (status === 404 && item.action === 'delete') {
              await runSQL('DELETE FROM sync_queue WHERE id = ?', [item.id], false);
            } else if (
              !itemError?.response ||
              status === 401 ||
              status === 403 ||
              status === 408 ||
              status === 429 ||
              (status && status >= 500)
            ) {
              throw itemError;
            } else {
              const serverMsg =
                itemError?.response?.data?.error ||
                itemError?.message ||
                'Alteração recusada pelo servidor.';
              console.warn(
                `Aviso ao sincronizar item ${item.entity}:${item.action}`,
                itemError?.response?.data || itemError.message
              );
              await runSQL('DELETE FROM sync_queue WHERE id = ?', [item.id], false);
              if (typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('rachapp:sync-rejected', {
                    detail: {
                      entity: item.entity,
                      action: item.action,
                      entityId: effectiveEntityId,
                      message: serverMsg,
                    },
                  })
                );
              }
            }
          }
        }
      }

      if (pushedAny) {
        await flushSQLite();
      }
      return pushedAny;
    } finally {
      activePushQueuePromise = null;
    }
  })();

  return activePushQueuePromise;
}

async function migrateOfflineUserIdToRealUser(oldUserId: string | null | undefined, newUserId: string) {
  if (!newUserId) return;
  const legacyIds = Array.from(
    new Set([oldUserId, OFFLINE_USER_ID, 'me'].filter((v): v is string => Boolean(v && v !== newUserId)))
  );
  for (const legacyId of legacyIds) {
    await runSQL('UPDATE friends SET user_id = ? WHERE user_id = ?', [newUserId, legacyId], false);
    await runSQL('UPDATE groups_table SET created_by = ? WHERE created_by = ?', [newUserId, legacyId], false);
    await runSQL('UPDATE group_members SET user_id = ? WHERE user_id = ?', [newUserId, legacyId], false);
    await runSQL('UPDATE expenses SET user_id = ? WHERE user_id = ?', [newUserId, legacyId], false);
    await runSQL(
      'UPDATE expenses SET created_by_user_id = ? WHERE created_by_user_id = ?',
      [newUserId, legacyId],
      false
    );
  }
}

async function tryPromoteOfflineSessionToBackend(session: {
  token: string;
  user_id: string;
}): Promise<{ token: string; user: any } | null> {
  const pending = getPendingOfflineAuth();
  if (!pending || pending.mode === 'guest') {
    return null;
  }

  let authResult: { token: string; user: any } | null = null;

  if (pending.mode === 'register' && pending.email && pending.password && pending.name && pending.phone) {
    try {
      const { data: regData } = await api.post('/auth/register', {
        name: pending.name,
        email: pending.email,
        password: pending.password,
        phone: stripCountryCode(pending.phone) || pending.phone,
        pix_key: pending.pix_key || '',
      });
      if (regData?.verification_code) {
        try {
          const { data: verifyData } = await api.post('/auth/verify', {
            email: pending.email,
            code: regData.verification_code,
          });
          if (verifyData?.token && verifyData?.user) {
            authResult = { token: verifyData.token, user: verifyData.user };
          }
        } catch {
          // Se falhar o verify imediato, segue com o token retornado no register
        }
      }
      if (!authResult && regData?.token && regData?.user) {
        authResult = { token: regData.token, user: regData.user };
      }
    } catch (regErr: any) {
      // Se o servidor respondeu 400 (ex: conta já existia), tenta fazer login com as mesmas credenciais
      if (regErr?.response?.status === 400) {
        const { data: loginData } = await api.post('/auth/login', {
          email: pending.email,
          password: pending.password,
        });
        if (loginData?.token && loginData?.user) {
          authResult = { token: loginData.token, user: loginData.user };
        }
      } else {
        throw regErr;
      }
    }
  } else if (pending.mode === 'login' && pending.email && pending.password) {
    const { data: loginData } = await api.post('/auth/login', {
      email: pending.email,
      password: pending.password,
    });
    if (loginData?.token && loginData?.user) {
      authResult = { token: loginData.token, user: loginData.user };
    }
  }

  if (!authResult) return null;

  const { token, user } = authResult;
  await migrateOfflineUserIdToRealUser(session.user_id, user.id);

  memoryToken = token;
  await runSQL(
    `INSERT OR REPLACE INTO auth_session (id, token, user_id, name, email, phone, pix_key, avatar_url, friend_code, auto_accept_expenses, phone_verified, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      token,
      user.id,
      user.name || pending.name || '',
      user.email || pending.email || '',
      stripCountryCode(user.phone || pending.phone || ''),
      user.pix_key || pending.pix_key || '',
      user.avatar_url || null,
      user.friend_code || null,
      user.auto_accept_expenses ? 1 : 0,
      user.phone_verified ? 1 : 0,
      new Date().toISOString(),
    ],
    true
  );

  setPendingOfflineAuth(null);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rachapp:offline-promoted'));
  }

  return authResult;
}

export async function syncWithBackend(pullAfterPush = true): Promise<boolean> {
  if (isSyncing && activeSyncPromise) {
    pendingResync = true;
    if (pullAfterPush) {
      pendingPullAfterPush = true;
    }
    return activeSyncPromise;
  }

  const session = await queryOne<{ token: string; user_id: string }>('SELECT token, user_id FROM auth_session WHERE id = 1');
  if (!session?.token) return false;
  memoryToken = session.token;

  isSyncing = true;
  pendingPullAfterPush = pullAfterPush;

  activeSyncPromise = (async () => {
    await notifySyncListeners('syncing');

    try {
      if (isOfflineToken(session.token)) {
        const promoted = await tryPromoteOfflineSessionToBackend(session);
        if (!promoted) {
          isSyncing = false;
          activeSyncPromise = null;
          pendingResync = false;
          await notifySyncListeners('offline');
          return false;
        }
      }

      let shouldPull = pendingPullAfterPush;

      do {
        pendingResync = false;
        if (pendingPullAfterPush) {
          shouldPull = true;
        }
        pendingPullAfterPush = false;

        const pushedAny = await pushPendingQueue();
        if (pushedAny) {
          shouldPull = true;
        }

        if (shouldPull) {
          const seqBeforePull = localMutationSeq;
          const { data } = await api.get('/finances/sync');
          if (localMutationSeq !== seqBeforePull) {
            // Uma mutação local ocorreu enquanto o pull estava em voo; descarta o snapshot antigo e ressincroniza
            pendingResync = true;
            shouldPull = true;
          } else {
            await saveRemoteSnapshotToSQLite(data);
          }
        }
      } while (pendingResync);

      lastSyncedAt = new Date().toISOString();
      isSyncing = false;
      activeSyncPromise = null;
      await notifySyncListeners('synced');
      return true;
    } catch (err) {
      console.warn('Erro na sincronização com o servidor:', err);
      isSyncing = false;
      activeSyncPromise = null;
      pendingResync = false;
      await notifySyncListeners('offline');
      return false;
    }
  })();

  return activeSyncPromise;
}

function calculateDirectTransfersLocal(
  pairwiseDebts: Record<string, Record<string, number>>,
  entityMeta: Record<
    string,
    { id: string; name: string; phone?: string | null; pix_key?: string | null; color: string; isOwner?: boolean }
  >
): Transferencia[] {
  const transfers: Transferencia[] = [];
  const keys = Object.keys(entityMeta);

  for (let a = 0; a < keys.length; a++) {
    for (let b = a + 1; b < keys.length; b++) {
      const keyA = keys[a];
      const keyB = keys[b];

      const debtAtoB = pairwiseDebts[keyA]?.[keyB] || 0;
      const debtBtoA = pairwiseDebts[keyB]?.[keyA] || 0;
      const net = Number((debtAtoB - debtBtoA).toFixed(2));

      if (Math.abs(net) < 0.01) continue;

      const fromKey = net > 0 ? keyA : keyB;
      const toKey = net > 0 ? keyB : keyA;
      const amount = Math.abs(net);

      const fromMeta = entityMeta[fromKey] || { id: fromKey, name: 'Participante', color: 'bg-gray-600' };
      const toMeta = entityMeta[toKey] || { id: toKey, name: 'Credor', color: 'bg-teal-500' };

      transfers.push({
        fromId: fromMeta.id,
        fromName: fromMeta.isOwner ? 'Você' : fromMeta.name,
        fromPhone: fromMeta.phone,
        fromColor: fromMeta.color,
        toId: toMeta.id,
        toName: toMeta.isOwner ? 'Você' : toMeta.name,
        toPhone: toMeta.phone,
        toPixKey: toMeta.pix_key,
        toColor: toMeta.color,
        amount,
      });
    }
  }

  transfers.sort((t1, t2) => t2.amount - t1.amount);
  return transfers;
}

export const dbService = {
  sync: {
    now: () => syncWithBackend(true),
    subscribe: (listener: (status: SyncStatus) => void) => {
      syncListeners.push(listener);
      Promise.all([
        queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM sync_queue'),
        queryOne<{ token: string }>('SELECT token FROM auth_session WHERE id = 1'),
      ])
        .then(([row, sessionRow]) => {
          if (!syncListeners.includes(listener)) return;
          const pendingCount = Number(row?.cnt || 0);
          const state: SyncStatus['state'] = isSyncing
            ? 'syncing'
            : isOfflineToken(sessionRow?.token)
            ? 'offline'
            : pendingCount > 0
            ? 'pending'
            : 'synced';
          listener({ state, pendingCount, lastSyncedAt });
        })
        .catch(() => {});
      return () => {
        syncListeners = syncListeners.filter((l) => l !== listener);
      };
    },
  },

  // ==========================================
  // AUTENTICAÇÃO E SESSÃO
  // ==========================================
  auth: {
    initSession: async (): Promise<{ isAuthenticated: boolean; user: UserProfile | null }> => {
      await getSQLiteDB();
      const row = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');
      if (row && row.token) {
        memoryToken = row.token;
        syncWithBackend(true).catch(() => {});
        return {
          isAuthenticated: true,
          user: {
            id: row.user_id,
            name: row.name,
            nome: row.name,
            email: row.email,
            phone: row.phone,
            pix_key: row.pix_key || '',
            pix: row.pix_key || '',
            avatar_url: row.avatar_url || null,
            friend_code: row.friend_code || null,
            auto_accept_expenses: Boolean(row.auto_accept_expenses),
            phone_verified: !!row.phone_verified,
          },
        };
      }
      return { isAuthenticated: false, user: null };
    },

    isOfflineSession: async (): Promise<boolean> => {
      await getSQLiteDB();
      const row = await queryOne<{ token?: string | null }>('SELECT token FROM auth_session WHERE id = 1');
      return isOfflineToken(row?.token);
    },

    getPendingOfflineAuth: (): PendingOfflineAuth | null => getPendingOfflineAuth(),

    enterOfflineMode: async (params: {
      mode: 'register' | 'login' | 'guest';
      name?: string;
      email?: string;
      phone?: string;
      password?: string;
      pix_key?: string;
    }) => {
      await getSQLiteDB();
      const cleanName = String(params.name || '').trim() || 'Você';
      const cleanEmail = String(params.email || '').trim().toLowerCase();
      const cleanPhone = stripCountryCode(params.phone || '') || String(params.phone || '').trim();
      const cleanPix = String(params.pix_key || '').trim();

      setPendingOfflineAuth({
        mode: params.mode,
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        password: params.password || '',
        pix_key: cleanPix,
        createdAt: new Date().toISOString(),
      });

      memoryToken = OFFLINE_TOKEN;
      await runSQL(
        `INSERT OR REPLACE INTO auth_session (id, token, user_id, name, email, phone, pix_key, avatar_url, friend_code, auto_accept_expenses, phone_verified, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          OFFLINE_TOKEN,
          OFFLINE_USER_ID,
          cleanName,
          cleanEmail,
          cleanPhone,
          cleanPix,
          null,
          null,
          0,
          0,
          new Date().toISOString(),
        ],
        false
      );
      await flushSQLite(true);
      await notifySyncListeners('offline');
    },

    connectOfflineAccount: async (params: {
      mode: 'register' | 'login';
      name?: string;
      email: string;
      phone?: string;
      password: string;
      pix_key?: string;
    }) => {
      await getSQLiteDB();
      const session = await queryOne<{ token: string; user_id: string }>(
        'SELECT token, user_id FROM auth_session WHERE id = 1'
      );
      const cleanName = String(params.name || '').trim();
      const cleanEmail = String(params.email || '').trim().toLowerCase();
      const cleanPhone = stripCountryCode(params.phone || '') || String(params.phone || '').trim();
      const cleanPix = String(params.pix_key || '').trim();

      setPendingOfflineAuth({
        mode: params.mode,
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        password: params.password,
        pix_key: cleanPix,
        createdAt: new Date().toISOString(),
      });

      const promoted = await tryPromoteOfflineSessionToBackend(
        session || { token: OFFLINE_TOKEN, user_id: OFFLINE_USER_ID }
      );
      if (!promoted) {
        throw new Error('Não foi possível autenticar sua conta no servidor.');
      }

      const synced = await syncWithBackend(true);
      return { promoted, synced };
    },

    getSessionUser: async (): Promise<UserProfile | null> => {
      await getSQLiteDB();
      const row = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');
      if (row && row.token) {
        return {
          id: row.user_id,
          name: row.name,
          nome: row.name,
          email: row.email,
          phone: row.phone,
          pix_key: row.pix_key || '',
          pix: row.pix_key || '',
          avatar_url: row.avatar_url || null,
          friend_code: row.friend_code || null,
          auto_accept_expenses: Boolean(row.auto_accept_expenses),
          phone_verified: !!row.phone_verified,
        };
      }
      return null;
    },

    login: async (email: string, password_plain: string) => {
      const { data } = await api.post('/auth/login', { email, password: password_plain });
      memoryToken = data.token;

      const prevSession = await queryOne<any>('SELECT token, user_id FROM auth_session WHERE id = 1');
      const wasOffline = Boolean(
        prevSession && (isOfflineToken(prevSession.token) || prevSession.user_id === OFFLINE_USER_ID)
      );
      if (wasOffline) {
        await migrateOfflineUserIdToRealUser(prevSession.user_id, data.user.id);
      } else if (prevSession && prevSession.user_id && prevSession.user_id !== data.user.id) {
        await runSQL('DELETE FROM friends', [], false);
        await runSQL('DELETE FROM groups_table', [], false);
        await runSQL('DELETE FROM group_members', [], false);
        await runSQL('DELETE FROM expenses', [], false);
        await runSQL('DELETE FROM expense_participants', [], false);
        await runSQL('DELETE FROM sync_queue', [], false);
        await runSQL('DELETE FROM notifications', [], false);
      }

      setPendingOfflineAuth(null);

      await runSQL(
        `INSERT OR REPLACE INTO auth_session (id, token, user_id, name, email, phone, pix_key, avatar_url, friend_code, auto_accept_expenses, phone_verified, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          data.token,
          data.user.id,
          data.user.name || '',
          data.user.email || '',
          stripCountryCode(data.user.phone || ''),
          data.user.pix_key || '',
          data.user.avatar_url || null,
          data.user.friend_code || null,
          data.user.auto_accept_expenses ? 1 : 0,
          data.user.phone_verified ? 1 : 0,
          new Date().toISOString(),
        ]
      );

      await syncWithBackend(true);
      return data;
    },

    register: async (userData: any) => {
      const payload = {
        name: String(userData.name || '').trim(),
        email: String(userData.email || '').trim().toLowerCase(),
        password: String(userData.password || ''),
        phone: stripCountryCode(userData.phone) || String(userData.phone || '').trim(),
        pix_key: userData.pix_key ? String(userData.pix_key).trim() : '',
      };
      const { data } = await api.post('/auth/register', payload);
      return data;
    },

    verify: async (email: string, code: string) => {
      const { data } = await api.post('/auth/verify', {
        email: String(email || '').trim().toLowerCase(),
        code: String(code || '').trim(),
      });
      if (data.token && data.user) {
        const prevSession = await queryOne<any>('SELECT token, user_id FROM auth_session WHERE id = 1');
        const wasOffline = Boolean(
          prevSession && (isOfflineToken(prevSession.token) || prevSession.user_id === OFFLINE_USER_ID)
        );
        if (wasOffline) {
          await migrateOfflineUserIdToRealUser(prevSession.user_id, data.user.id);
        } else if (!prevSession || prevSession.user_id !== data.user.id) {
          await runSQL('DELETE FROM friends', [], false);
          await runSQL('DELETE FROM groups_table', [], false);
          await runSQL('DELETE FROM group_members', [], false);
          await runSQL('DELETE FROM expenses', [], false);
          await runSQL('DELETE FROM expense_participants', [], false);
          await runSQL('DELETE FROM sync_queue', [], false);
          await runSQL('DELETE FROM notifications', [], false);
        }

        setPendingOfflineAuth(null);
        memoryToken = data.token;
        await runSQL(
          `INSERT OR REPLACE INTO auth_session (id, token, user_id, name, email, phone, pix_key, avatar_url, friend_code, auto_accept_expenses, phone_verified, updated_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            data.token,
            data.user.id,
            data.user.name || '',
            data.user.email || '',
            stripCountryCode(data.user.phone || ''),
            data.user.pix_key || '',
            data.user.avatar_url || null,
            data.user.friend_code || null,
            data.user.auto_accept_expenses ? 1 : 0,
            new Date().toISOString(),
          ]
        );
        await syncWithBackend(true);
      }
      return data;
    },

    resetPassword: async (
      identifierOrData: string | { identifier: string; newPassword: string },
      newPassword?: string
    ) => {
      const payload =
        typeof identifierOrData === 'string'
          ? { identifier: identifierOrData, newPassword: newPassword || '' }
          : identifierOrData;
      const { data } = await api.post('/auth/reset-password', payload);
      return data;
    },

    logout: async () => {
      memoryToken = null;
      setPendingOfflineAuth(null);
      await runSQL('DELETE FROM auth_session', [], false);
      await runSQL('DELETE FROM friends', [], false);
      await runSQL('DELETE FROM groups_table', [], false);
      await runSQL('DELETE FROM group_members', [], false);
      await runSQL('DELETE FROM expenses', [], false);
      await runSQL('DELETE FROM expense_participants', [], false);
      await runSQL('DELETE FROM notifications', [], false);
      await runSQL('DELETE FROM sync_queue', [], true);
    },

    updateProfile: async (data: {
      name?: string;
      phone?: string;
      pix_key?: string;
      avatar_url?: string | null;
      auto_accept_expenses?: boolean;
    }) => {
      const session = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');
      const newName = data.name !== undefined ? data.name.trim() : session?.name || '';
      const newPhone =
        data.phone !== undefined
          ? stripCountryCode(data.phone) || data.phone.trim()
          : session?.phone || '';
      const newPix = data.pix_key !== undefined ? data.pix_key.trim() : session?.pix_key || '';
      const newAvatar =
        data.avatar_url !== undefined
          ? data.avatar_url || null
          : session?.avatar_url || null;
      const newAutoAccept =
        data.auto_accept_expenses !== undefined
          ? Boolean(data.auto_accept_expenses)
          : Boolean(session?.auto_accept_expenses);

      // 1. Grava imediatamente na tabela auth_session
      await runSQL(
        `INSERT OR REPLACE INTO auth_session (id, token, user_id, name, email, phone, pix_key, avatar_url, friend_code, auto_accept_expenses, phone_verified, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          session?.token || memoryToken || '',
          session?.user_id || 'me',
          newName,
          session?.email || '',
          newPhone,
          newPix,
          newAvatar,
          session?.friend_code || null,
          newAutoAccept ? 1 : 0,
          session?.phone_verified ? 1 : 0,
          new Date().toISOString(),
        ]
      );

      // Se estiver em modo offline local, atualiza também os dados pendentes de cadastro e enfileira sem travar
      if (isOfflineToken(session?.token || memoryToken)) {
        const pending = getPendingOfflineAuth();
        if (pending) {
          setPendingOfflineAuth({
            ...pending,
            name: newName || pending.name,
            phone: newPhone || pending.phone,
            pix_key: newPix,
          });
        }
        await enqueueSync('profile', 'update', session?.user_id || OFFLINE_USER_ID, {
          name: newName,
          phone: newPhone,
          pix_key: newPix,
          avatar_url: newAvatar,
          auto_accept_expenses: newAutoAccept,
        });
      } else {
        // 2. Sincroniza com o backend imediatamente (ou enfileira se offline)
        try {
          const res = await api.put('/auth/profile', {
            name: newName,
            phone: newPhone,
            pix_key: newPix,
            avatar_url: newAvatar,
            auto_accept_expenses: newAutoAccept,
          });
          if (res.data?.friend_code) {
            await runSQL('UPDATE auth_session SET friend_code = ? WHERE id = 1', [res.data.friend_code]);
          }
        } catch {
          await enqueueSync('profile', 'update', session?.user_id || 'me', {
            name: newName,
            phone: newPhone,
            pix_key: newPix,
            avatar_url: newAvatar,
            auto_accept_expenses: newAutoAccept,
          });
        }
      }

      return {
        id: session?.user_id,
        name: newName,
        nome: newName,
        phone: newPhone,
        pix_key: newPix,
        pix: newPix,
        avatar_url: newAvatar,
        friend_code: session?.friend_code || null,
        auto_accept_expenses: newAutoAccept,
      };
    },

    updatePassword: async (data: { currentPassword: string; newPassword: string }) => {
      const res = await api.put('/auth/password', data);
      return res.data;
    },
  },

  // ==========================================
  // SERVIÇOS DE AMIGOS
  // ==========================================
  amigos: {
    getBasicList: async (): Promise<Amigo[]> => {
      const rows = await queryAll<any>(
        `SELECT id, name, phone, pix_key, color, avatar_url, is_favorite, has_account, auto_accept_rule
         FROM friends
         ORDER BY is_favorite DESC, name ASC`
      );
      return rows.map((r) => {
        const cleanPhone = stripCountryCode(r.phone || '');
        return {
          id: r.id,
          nome: r.name,
          name: r.name,
          telefone: cleanPhone,
          phone: cleanPhone,
          pix_key: r.pix_key || '',
          pix: r.pix_key || '',
          cor: r.color || 'bg-sky-500',
          color: r.color || 'bg-sky-500',
          avatar_url: r.avatar_url || null,
          favorito: !!r.is_favorite,
          is_favorite: !!r.is_favorite,
          auto_accept_rule: (r.auto_accept_rule === 'AUTO_ACCEPT' || r.auto_accept_rule === 'MANUAL'
            ? r.auto_accept_rule
            : 'DEFAULT') as 'DEFAULT' | 'AUTO_ACCEPT' | 'MANUAL',
          has_account: !!r.has_account,
          is_registered: !!r.has_account,
        };
      });
    },

    getAll: async (monthFilter?: string): Promise<Amigo[]> => {
      const hasMonth = Boolean(monthFilter && monthFilter !== 'all');
      const monthParams = hasMonth ? [monthFilter] : [];

      const [rows, allDividaRows, allVoceDeveRows] = await Promise.all([
        queryAll<any>(`SELECT * FROM friends ORDER BY is_favorite DESC, name ASC`),
        queryAll<{
          friend_id: string;
          f_phone: string | null;
          f_name: string | null;
          amount_owed: number;
          amount_paid: number;
        }>(
          `SELECT ep.friend_id, f.phone as f_phone, f.name as f_name, ep.amount_owed, ep.amount_paid
           FROM expense_participants ep
           JOIN expenses e ON e.id = ep.expense_id
           LEFT JOIN friends f ON f.id = ep.friend_id
           WHERE COALESCE(ep.status, 'ACCEPTED') != 'REJECTED'
             AND COALESCE(e.self_status, 'ACCEPTED') != 'REJECTED'
             AND (e.paid_by_friend_id IS NULL OR e.paid_by_friend_id = '')
             ${hasMonth ? 'AND substr(e.expense_date, 1, 7) = ?' : ''}`,
          monthParams
        ),
        queryAll<{
          paid_by_friend_id: string;
          f_phone: string | null;
          f_name: string | null;
          self_amount_owed: number;
          self_amount_paid: number;
          total_amount: number;
          part_count: number;
          part_sum: number;
        }>(
          `SELECT e.paid_by_friend_id, f.phone as f_phone, f.name as f_name,
                  e.self_amount_owed, e.self_amount_paid, e.total_amount,
                  COALESCE(agg.part_count, 0) as part_count,
                  COALESCE(agg.part_sum, 0) as part_sum
           FROM expenses e
           LEFT JOIN friends f ON f.id = e.paid_by_friend_id
           LEFT JOIN (
             SELECT expense_id, COUNT(*) as part_count, COALESCE(SUM(amount_owed), 0) as part_sum
             FROM expense_participants
             GROUP BY expense_id
           ) agg ON agg.expense_id = e.id
           WHERE e.paid_by_friend_id IS NOT NULL AND e.paid_by_friend_id != ''
             AND COALESCE(e.self_status, 'ACCEPTED') != 'REJECTED'
             ${hasMonth ? 'AND substr(e.expense_date, 1, 7) = ?' : ''}`,
          monthParams
        ),
      ]);

      // Pré-processa pendentes uma única vez em O(E)
      const dividaPendentes = allDividaRows
        .map((dr) => {
          const pend = Number(dr.amount_owed) - Number(dr.amount_paid);
          return {
            friendId: dr.friend_id,
            phone: dr.f_phone || '',
            lowerName: (dr.f_name || '').trim().toLowerCase(),
            pend,
          };
        })
        .filter((d) => d.pend > 0.005);

      const voceDevePendentes = allVoceDeveRows
        .map((vr) => {
          const totalPeople = Number(vr.part_count || 1) + 1;
          const partSum = Number(vr.part_sum || 0);
          const selfOwed =
            vr.self_amount_owed !== null &&
            vr.self_amount_owed !== undefined &&
            Number(vr.self_amount_owed) > 0
              ? Number(vr.self_amount_owed)
              : Math.abs(partSum - Number(vr.total_amount || 0)) <= 0.1 ||
                partSum >= Number(vr.total_amount || 0) - 0.1
              ? 0
              : Number(vr.total_amount || 0) / totalPeople;
          const selfPaid = Number(vr.self_amount_paid || 0);
          return {
            friendId: vr.paid_by_friend_id,
            phone: vr.f_phone || '',
            lowerName: (vr.f_name || '').trim().toLowerCase(),
            pend: selfOwed - selfPaid,
          };
        })
        .filter((v) => v.pend > 0.005);

      const amigos: Amigo[] = [];
      for (const r of rows) {
        const normPhone = stripCountryCode(r.phone || '');
        const lowerName = (r.name || '').trim().toLowerCase();

        let dividaNum = 0;
        let pendingCount = 0;
        for (const d of dividaPendentes) {
          if (
            d.friendId === r.id ||
            (normPhone !== '' && d.phone === normPhone) ||
            (lowerName !== '' && d.lowerName === lowerName)
          ) {
            dividaNum += d.pend;
            pendingCount += 1;
          }
        }

        let voceDeveNum = 0;
        for (const v of voceDevePendentes) {
          if (
            v.friendId === r.id ||
            (normPhone !== '' && v.phone === normPhone) ||
            (lowerName !== '' && v.lowerName === lowerName)
          ) {
            voceDeveNum += v.pend;
            pendingCount += 1;
          }
        }

        const saldoLiquido = Number((dividaNum - voceDeveNum).toFixed(2));
        const dividaLiquida = saldoLiquido > 0.005 ? saldoLiquido : 0;
        const voceDeveLiquido = saldoLiquido < -0.005 ? Math.abs(saldoLiquido) : 0;

        amigos.push({
          id: r.id,
          nome: r.name,
          name: r.name,
          telefone: normPhone,
          phone: normPhone,
          pix_key: r.pix_key || '',
          pix: r.pix_key || '',
          cor: r.color || 'bg-sky-500',
          color: r.color || 'bg-sky-500',
          avatar_url: r.avatar_url || null,
          favorito: !!r.is_favorite,
          is_favorite: !!r.is_favorite,
          auto_accept_rule: (r.auto_accept_rule === 'AUTO_ACCEPT' || r.auto_accept_rule === 'MANUAL'
            ? r.auto_accept_rule
            : 'DEFAULT') as 'DEFAULT' | 'AUTO_ACCEPT' | 'MANUAL',
          has_account: !!r.has_account,
          is_registered: !!r.has_account,
          divida: dividaLiquida,
          dividaNumerica: dividaLiquida,
          voceDeve: voceDeveLiquido,
          voceDeveNumerico: voceDeveLiquido,
          saldoLiquido,
          pendingExpensesCount: pendingCount,
        });
      }

      return amigos;
    },

    create: async (novoAmigo: {
      nome?: string;
      name?: string;
      telefone?: string;
      phone?: string;
      pix_key?: string;
      pix?: string;
      cor?: string;
      color?: string;
      favorito?: boolean;
      is_favorite?: boolean;
      auto_accept_rule?: 'DEFAULT' | 'AUTO_ACCEPT' | 'MANUAL';
    }): Promise<Amigo> => {
      const session = await queryOne<any>('SELECT user_id FROM auth_session WHERE id = 1');
      const name = (novoAmigo.nome || novoAmigo.name || '').trim();
      const rawPhone = (novoAmigo.telefone ?? novoAmigo.phone ?? '').trim();
      const phone = stripCountryCode(rawPhone);
      const pix_key = (novoAmigo.pix_key ?? novoAmigo.pix ?? '').trim();
      const color = novoAmigo.cor || novoAmigo.color || 'bg-sky-500';
      const is_favorite = novoAmigo.favorito ?? novoAmigo.is_favorite ?? false;
      const auto_accept_rule = novoAmigo.auto_accept_rule || 'DEFAULT';

      // Se já existir amigo com mesmo telefone no banco local, atualiza e reutiliza o ID
      if (phone) {
        const existingByPhone = await queryOne<any>('SELECT * FROM friends WHERE phone = ?', [phone]);
        if (existingByPhone) {
          return dbService.amigos.update(existingByPhone.id, {
            nome: name,
            telefone: phone,
            pix_key: pix_key || existingByPhone.pix_key,
            cor: color,
            favorito: is_favorite,
            auto_accept_rule: novoAmigo.auto_accept_rule || existingByPhone.auto_accept_rule || 'DEFAULT',
          });
        }
      }

      const id = generateUUID();

      await runSQL(
        `INSERT INTO friends (id, user_id, name, phone, pix_key, color, is_favorite, auto_accept_rule, synced, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          id,
          session?.user_id || '',
          name,
          phone,
          pix_key,
          color,
          is_favorite ? 1 : 0,
          auto_accept_rule,
          new Date().toISOString(),
        ]
      );

      const payload = { id, name, phone, pix_key, color, is_favorite, auto_accept_rule };
      await enqueueSync('friend', 'create', id, payload);
      syncWithBackend(true).catch(() => {});

      return {
        id,
        nome: name,
        name,
        telefone: phone,
        phone,
        pix_key,
        pix: pix_key,
        cor: color,
        color,
        favorito: is_favorite,
        is_favorite,
        auto_accept_rule,
      };
    },

    addByCode: async (code: string): Promise<Amigo> => {
      const { data: f } = await api.post('/friends/add-by-code', { code });
      const session = await queryOne<any>('SELECT user_id FROM auth_session WHERE id = 1');
      if (f && f.id) {
        await runSQL(
          `INSERT OR REPLACE INTO friends (id, user_id, name, phone, pix_key, color, avatar_url, is_favorite, has_account, auto_accept_rule, synced, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            f.id,
            f.user_id || session?.user_id || '',
            f.name || f.nome || 'Amigo',
            stripCountryCode(f.phone || f.telefone || ''),
            f.pix_key || f.pix || '',
            f.color || f.cor || 'bg-teal-500',
            f.avatar_url || null,
            f.is_favorite || f.favorito ? 1 : 0,
            1,
            f.auto_accept_rule || 'DEFAULT',
            new Date().toISOString(),
          ]
        );
      }
      await syncWithBackend(true).catch(() => {});
      return {
        id: f.id,
        nome: f.name || f.nome || 'Amigo',
        name: f.name || f.nome || 'Amigo',
        telefone: stripCountryCode(f.phone || f.telefone || ''),
        phone: stripCountryCode(f.phone || f.telefone || ''),
        pix_key: f.pix_key || f.pix || '',
        pix: f.pix_key || f.pix || '',
        cor: f.color || f.cor || 'bg-teal-500',
        color: f.color || f.cor || 'bg-teal-500',
        avatar_url: f.avatar_url || null,
        favorito: Boolean(f.is_favorite || f.favorito),
        is_favorite: Boolean(f.is_favorite || f.favorito),
        auto_accept_rule: f.auto_accept_rule || 'DEFAULT',
        has_account: true,
        is_registered: true,
      };
    },

    update: async (
      id: string,
      dados: {
        nome?: string;
        name?: string;
        telefone?: string;
        phone?: string;
        pix_key?: string;
        pix?: string;
        cor?: string;
        color?: string;
        favorito?: boolean;
        is_favorite?: boolean;
        auto_accept_rule?: 'DEFAULT' | 'AUTO_ACCEPT' | 'MANUAL';
      }
    ): Promise<Amigo> => {
      const existing = await queryOne<any>('SELECT * FROM friends WHERE id = ?', [id]);
      if (!existing) throw new Error('Amigo não encontrado.');

      const name = (dados.nome ?? dados.name ?? existing.name).trim();
      const rawPhone = (dados.telefone ?? dados.phone ?? existing.phone ?? '').trim();
      const phone = stripCountryCode(rawPhone);
      const pix_key = (dados.pix_key ?? dados.pix ?? existing.pix_key ?? '').trim();
      const color = dados.cor ?? dados.color ?? existing.color ?? 'bg-sky-500';
      const is_favorite =
        dados.favorito !== undefined
          ? dados.favorito
          : dados.is_favorite !== undefined
          ? dados.is_favorite
          : !!existing.is_favorite;
      const auto_accept_rule = (dados.auto_accept_rule ?? existing.auto_accept_rule ?? 'DEFAULT') as
        | 'DEFAULT'
        | 'AUTO_ACCEPT'
        | 'MANUAL';

      await runSQL(
        `UPDATE friends
         SET name = ?, phone = ?, pix_key = ?, color = ?, is_favorite = ?, auto_accept_rule = ?, synced = 0, updated_at = ?
         WHERE id = ?`,
        [name, phone, pix_key, color, is_favorite ? 1 : 0, auto_accept_rule, new Date().toISOString(), id]
      );

      const payload = { name, phone, pix_key, color, is_favorite, auto_accept_rule };
      await enqueueSync('friend', 'update', id, payload);
      syncWithBackend(true).catch(() => {});

      return {
        id,
        nome: name,
        name,
        telefone: phone,
        phone,
        pix_key,
        pix: pix_key,
        cor: color,
        color,
        favorito: is_favorite,
        is_favorite,
        auto_accept_rule,
      };
    },

    toggleFavorito: async (id: string): Promise<void> => {
      const existing = await queryOne<any>('SELECT is_favorite FROM friends WHERE id = ?', [id]);
      if (!existing) return;
      const nextFav = existing.is_favorite ? 0 : 1;

      await runSQL('UPDATE friends SET is_favorite = ?, synced = 0 WHERE id = ?', [nextFav, id]);
      await enqueueSync('friend', 'favorite', id);
      syncWithBackend(true).catch(() => {});
    },

    delete: async (id: string): Promise<void> => {
      await runSQL('DELETE FROM expense_participants WHERE friend_id = ?', [id], false);
      await runSQL('DELETE FROM group_members WHERE friend_id = ?', [id], false);
      await runSQL('DELETE FROM friends WHERE id = ?', [id], true);

      await enqueueSync('friend', 'delete', id);
      syncWithBackend(true).catch(() => {});
    },

    getPendingRequests: async (): Promise<any[]> => {
      try {
        const { data } = await api.get('/friends/requests');
        return Array.isArray(data) ? data : [];
      } catch (err) {
        console.error('Erro ao buscar solicitações de amizade:', err);
        return [];
      }
    },

    acceptRequest: async (requestId: string): Promise<any> => {
      const { data } = await api.post(`/friends/requests/${requestId}/accept`);
      await syncWithBackend(true);
      return data;
    },

    rejectRequest: async (requestId: string): Promise<any> => {
      const { data } = await api.post(`/friends/requests/${requestId}/reject`);
      await syncWithBackend(true);
      return data;
    },

    discoverRegisteredUsers: async (
      contacts?: Array<{ name?: string; phone?: string }>
    ): Promise<any[]> => {
      try {
        const { data } = await api.post('/friends/discover', {
          contacts: Array.isArray(contacts) ? contacts : [],
        });
        return Array.isArray(data) ? data : [];
      } catch (err) {
        console.warn('Erro ao buscar amigos que já possuem conta:', err);
        return [];
      }
    },
  },

  // ==========================================
  // SERVIÇOS DE CORRIDAS / RACHAS
  // ==========================================
  corridas: {
    getAll: async (): Promise<Corrida[]> => {
      const [session, expRows, allPartRows] = await Promise.all([
        queryOne<any>('SELECT user_id FROM auth_session WHERE id = 1'),
        queryAll<any>(
          `SELECT e.*, g.name as group_name, f.name as payer_friend_name, f.phone as payer_friend_phone, f.pix_key as payer_friend_pix
           FROM expenses e
           LEFT JOIN groups_table g ON g.id = e.group_id
           LEFT JOIN friends f ON f.id = e.paid_by_friend_id
           WHERE COALESCE(e.self_status, 'ACCEPTED') != 'REJECTED'
           ORDER BY e.expense_date DESC, e.rowid DESC`
        ),
        queryAll<{
          expense_id: string;
          friend_id: string;
          amount_owed: number;
          amount_paid: number;
          receipt_url?: string | null;
          status?: string | null;
          friend_name?: string | null;
        }>(
          `SELECT ep.expense_id, ep.friend_id, ep.amount_owed, ep.amount_paid, ep.receipt_url,
                  COALESCE(ep.status, 'ACCEPTED') as status, f.name as friend_name
           FROM expense_participants ep
           LEFT JOIN friends f ON f.id = ep.friend_id`
        ),
      ]);

      const currentUserId = session?.user_id || '';
      const partsByExpenseId = new Map<string, typeof allPartRows>();
      for (const p of allPartRows) {
        const list = partsByExpenseId.get(p.expense_id);
        if (list) {
          list.push(p);
        } else {
          partsByExpenseId.set(p.expense_id, [p]);
        }
      }

      const corridas: Corrida[] = [];
      for (const e of expRows) {
        const partRows = partsByExpenseId.get(e.id) || [];

        const participantesIds = partRows.map((p) => p.friend_id);
        const pagamentos: Record<string, number> = {};
        const valoresDevidos: Record<string, number> = {};
        const comprovantes: Record<string, string> = {};
        const statusParticipantes: Record<string, 'PENDING' | 'ACCEPTED' | 'REJECTED'> = {};
        const recusados: Array<{ id: string; nome: string; valor: number }> = [];
        let allPaid = partRows.length > 0;

        for (const p of partRows) {
          pagamentos[p.friend_id] = Number(p.amount_paid || 0);
          valoresDevidos[p.friend_id] = Number(p.amount_owed || 0);
          if (p.receipt_url) {
            comprovantes[p.friend_id] = p.receipt_url;
          }
          const st = (p.status || 'ACCEPTED') as 'PENDING' | 'ACCEPTED' | 'REJECTED';
          statusParticipantes[p.friend_id] = st;
          if (st === 'REJECTED') {
            recusados.push({
              id: p.friend_id,
              nome: p.friend_name || 'Participante',
              valor: Number(p.amount_owed || 0),
            });
            allPaid = false;
          } else if (Number(p.amount_owed) - Number(p.amount_paid) > 0.01) {
            allPaid = false;
          }
        }

        const partSum = partRows.reduce((acc, p) => acc + Number(p.amount_owed || 0), 0);
        const defaultShare = Number(e.total_amount) / (partRows.length + 1);
        const selfAmountOwed =
          e.self_amount_owed !== null && e.self_amount_owed !== undefined && Number(e.self_amount_owed) > 0
            ? Number(e.self_amount_owed)
            : Math.abs(partSum - Number(e.total_amount)) <= 0.1 || partSum >= Number(e.total_amount) - 0.1
            ? 0
            : Number(defaultShare.toFixed(2));
        const selfAmountPaid = Number(e.self_amount_paid || 0);

        if (e.paid_by_friend_id && selfAmountOwed - selfAmountPaid > 0.01) {
          allPaid = false;
        }

        const creatorId = e.created_by_user_id || '';
        const isCreator = Boolean(
          !creatorId ||
          !currentUserId ||
          creatorId === currentUserId ||
          creatorId === 'me'
        );
        const createdByName = isCreator
          ? 'Você'
          : (e.created_by_name || '').trim() ||
            (e.payer_friend_name || '').trim() ||
            (partRows[0]?.friend_name || '').trim() ||
            'Amigo';
        const selfStatus = (e.self_status || 'ACCEPTED') as 'PENDING' | 'ACCEPTED' | 'REJECTED';

        corridas.push({
          id: e.id,
          isCreator,
          createdByName,
          created_by_user_id: creatorId,
          original_owner_id: creatorId,
          selfStatus,
          statusParticipantes,
          recusados,
          titulo: e.title,
          title: e.title,
          valorTotal: Number(e.total_amount),
          total_amount: Number(e.total_amount),
          selfAmountOwed,
          selfAmountPaid,
          selfReceiptUrl: e.self_receipt_url || null,
          data: toIsoDateOnly(e.expense_date),
          expense_date: toIsoDateOnly(e.expense_date),
          tag: e.tag || 'Uber',
          groupId: e.group_id || null,
          groupName: e.group_name || null,
          paidByFriendId: e.paid_by_friend_id || null,
          paidByName: e.paid_by_friend_id ? e.payer_friend_name || 'Amigo' : 'Você',
          payerPhone: e.payer_friend_phone || null,
          payerPixKey: e.payer_friend_pix || null,
          participantesIds,
          isPaied: allPaid,
          pagamentos,
          valoresDevidos,
          comprovantes,
        });
      }

      return corridas;
    },

    create: async (novaCorrida: {
      titulo: string;
      valorTotal: number;
      data: string;
      tag: string;
      participantesIds: string[];
      groupId?: string | null;
      paidByFriendId?: string | null;
      pagamentos?: Record<string, number>;
      valoresDevidos?: Record<string, number>;
      selfAmountOwed?: number;
    }): Promise<Corrida> => {
      const session = await queryOne<any>('SELECT user_id, name FROM auth_session WHERE id = 1');
      const id = generateUUID();
      const uniqueParticipants = Array.from(new Set(novaCorrida.participantesIds));
      const paidByFriendId = novaCorrida.paidByFriendId || null;
      const isCreatorNotParticipant =
        novaCorrida.selfAmountOwed !== undefined &&
        Number(novaCorrida.selfAmountOwed) <= 0.005 &&
        Boolean(paidByFriendId);

      if (isCreatorNotParticipant) {
        if (!novaCorrida.groupId) {
          throw new Error('Só é possível criar um racha sem você dentro de um grupo.');
        }
        if (uniqueParticipants.length < 2) {
          throw new Error('Selecione pelo menos 2 participantes quando você não participa do racha.');
        }
      }

      const totalPeople = isCreatorNotParticipant
        ? uniqueParticipants.length
        : uniqueParticipants.length + 1;
      const defaultSplit = Number((Number(novaCorrida.valorTotal) / Math.max(1, totalPeople)).toFixed(2));
      const selfOwed = isCreatorNotParticipant
        ? 0
        : novaCorrida.selfAmountOwed !== undefined
        ? Number(Number(novaCorrida.selfAmountOwed).toFixed(2))
        : defaultSplit;
      const dateStr = toIsoDateOnly(novaCorrida.data);

      await runSQL(
        `INSERT INTO expenses (
          id, user_id, created_by_user_id, created_by_name, group_id, paid_by_friend_id, title, tag, total_amount, self_amount_owed, self_amount_paid, self_status, expense_date, synced
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACCEPTED', ?, 0)`,
        [
          id,
          session?.user_id || '',
          session?.user_id || 'me',
          session?.name || '',
          novaCorrida.groupId || null,
          paidByFriendId,
          novaCorrida.titulo.trim(),
          (novaCorrida.tag || 'Uber').trim(),
          Number(novaCorrida.valorTotal),
          selfOwed,
          paidByFriendId ? 0 : selfOwed,
          dateStr,
        ],
        false
      );

      const pagamentos: Record<string, number> = {};
      const valoresDevidos: Record<string, number> = {};
      const statusParticipantes: Record<string, 'PENDING' | 'ACCEPTED' | 'REJECTED'> = {};

      for (const friendId of uniqueParticipants) {
        const owedVal =
          novaCorrida.valoresDevidos?.[friendId] !== undefined
            ? Number(Number(novaCorrida.valoresDevidos[friendId]).toFixed(2))
            : defaultSplit;
        valoresDevidos[friendId] = owedVal;

        const isPayer = paidByFriendId === friendId;
        const paidVal = isPayer
          ? owedVal
          : novaCorrida.pagamentos?.[friendId] !== undefined
          ? Number(novaCorrida.pagamentos[friendId])
          : 0;
        pagamentos[friendId] = paidVal;

        const friendRow = await queryOne<{ has_account?: number }>(
          'SELECT has_account FROM friends WHERE id = ?',
          [friendId]
        );
        const initialStatus: 'PENDING' | 'ACCEPTED' = isCreatorNotParticipant
          ? friendRow?.has_account
            ? 'PENDING'
            : 'ACCEPTED'
          : isPayer
          ? 'ACCEPTED'
          : friendRow?.has_account
          ? 'PENDING'
          : 'ACCEPTED';
        statusParticipantes[friendId] = initialStatus;

        await runSQL(
          `INSERT OR REPLACE INTO expense_participants (expense_id, friend_id, amount_owed, amount_paid, status)
           VALUES (?, ?, ?, ?, ?)`,
          [id, friendId, owedVal, paidVal, initialStatus],
          false
        );
      }

      await flushSQLite();

      await enqueueSync('expense', 'create', id, {
        id,
        groupId: novaCorrida.groupId || null,
        paidByFriendId,
        title: novaCorrida.titulo.trim(),
        tag: (novaCorrida.tag || 'Uber').trim(),
        totalAmount: Number(novaCorrida.valorTotal),
        expenseDate: dateStr,
        participantIds: uniqueParticipants,
        pagamentos,
        valoresDevidos,
        selfAmountOwed: selfOwed,
      });
      syncWithBackend(true).catch(() => {});

      return {
        id,
        isCreator: true,
        createdByName: 'Você',
        titulo: novaCorrida.titulo.trim(),
        valorTotal: Number(novaCorrida.valorTotal),
        selfAmountOwed: selfOwed,
        selfAmountPaid: paidByFriendId ? 0 : selfOwed,
        selfStatus: 'ACCEPTED',
        statusParticipantes,
        recusados: [],
        data: dateStr,
        tag: (novaCorrida.tag || 'Uber').trim(),
        groupId: novaCorrida.groupId || null,
        paidByFriendId,
        participantesIds: uniqueParticipants,
        isPaied: false,
        pagamentos,
        valoresDevidos,
      };
    },

    update: async (
      id: string,
      dados: {
        titulo: string;
        valorTotal: number;
        data: string;
        tag: string;
        participantesIds: string[];
        groupId?: string | null;
        paidByFriendId?: string | null;
        pagamentos?: Record<string, number>;
        valoresDevidos?: Record<string, number>;
        selfAmountOwed?: number;
      }
    ): Promise<Corrida> => {
      const existing = await queryOne<any>('SELECT * FROM expenses WHERE id = ?', [id]);
      if (!existing) throw new Error('Racha não encontrado.');

      const session = await queryOne<any>('SELECT user_id FROM auth_session WHERE id = 1');
      const currentUserId = session?.user_id || '';
      const creatorId = existing.created_by_user_id || '';
      if (creatorId && currentUserId && creatorId !== currentUserId && creatorId !== 'me') {
        throw new Error('Apenas o criador do racha pode editá-lo.');
      }

      const existingParts = await queryAll<{
        friend_id: string;
        amount_paid: number;
        receipt_url?: string | null;
        status?: string | null;
      }>(
        "SELECT friend_id, amount_paid, receipt_url, COALESCE(status, 'ACCEPTED') as status FROM expense_participants WHERE expense_id = ?",
        [id]
      );
      const prevPaidMap = new Map<string, number>();
      const prevReceiptMap = new Map<string, string | null>();
      const prevStatusMap = new Map<string, 'PENDING' | 'ACCEPTED' | 'REJECTED'>();
      existingParts.forEach((p) => {
        prevPaidMap.set(p.friend_id, Number(p.amount_paid || 0));
        prevReceiptMap.set(p.friend_id, p.receipt_url || null);
        prevStatusMap.set(p.friend_id, (p.status || 'ACCEPTED') as 'PENDING' | 'ACCEPTED' | 'REJECTED');
      });

      const uniqueParticipants = Array.from(new Set(dados.participantesIds));
      const paidByFriendId =
        dados.paidByFriendId !== undefined ? dados.paidByFriendId || null : existing.paid_by_friend_id;
      const effectiveGroupId = dados.groupId !== undefined ? dados.groupId || null : existing.group_id;
      const wasCreatorNotParticipant =
        Number(existing.self_amount_owed || 0) <= 0.005 && Boolean(existing.paid_by_friend_id);
      const isCreatorNotParticipant =
        dados.selfAmountOwed !== undefined
          ? Number(dados.selfAmountOwed) <= 0.005 && Boolean(paidByFriendId)
          : wasCreatorNotParticipant && Boolean(paidByFriendId);

      if (isCreatorNotParticipant) {
        if (!effectiveGroupId) {
          throw new Error('Só é possível criar um racha sem você dentro de um grupo.');
        }
        if (uniqueParticipants.length < 2) {
          throw new Error('Selecione pelo menos 2 participantes quando você não participa do racha.');
        }
      }

      const totalPeople = isCreatorNotParticipant
        ? uniqueParticipants.length
        : uniqueParticipants.length + 1;
      const defaultSplit = Number((Number(dados.valorTotal) / Math.max(1, totalPeople)).toFixed(2));
      const selfOwed = isCreatorNotParticipant
        ? 0
        : dados.selfAmountOwed !== undefined
        ? Number(Number(dados.selfAmountOwed).toFixed(2))
        : defaultSplit;
      const dateStr = toIsoDateOnly(dados.data);

      await runSQL(
        `UPDATE expenses
         SET group_id = ?, paid_by_friend_id = ?, title = ?, tag = ?, total_amount = ?, self_amount_owed = ?, self_amount_paid = ?, expense_date = ?, synced = 0
         WHERE id = ?`,
        [
          effectiveGroupId,
          paidByFriendId,
          dados.titulo.trim(),
          (dados.tag || 'Uber').trim(),
          Number(dados.valorTotal),
          selfOwed,
          paidByFriendId ? (isCreatorNotParticipant ? 0 : Number(existing.self_amount_paid || 0)) : selfOwed,
          dateStr,
          id,
        ],
        false
      );

      await runSQL('DELETE FROM expense_participants WHERE expense_id = ?', [id], false);

      const pagamentos: Record<string, number> = {};
      const valoresDevidos: Record<string, number> = {};
      const statusParticipantes: Record<string, 'PENDING' | 'ACCEPTED' | 'REJECTED'> = {};
      const recusados: Array<{ id: string; nome: string; valor: number }> = [];

      for (const friendId of uniqueParticipants) {
        const owedVal =
          dados.valoresDevidos?.[friendId] !== undefined
            ? Number(Number(dados.valoresDevidos[friendId]).toFixed(2))
            : defaultSplit;
        valoresDevidos[friendId] = owedVal;

        const isPayer = paidByFriendId === friendId;
        const prevPaid =
          dados.pagamentos?.[friendId] !== undefined
            ? Number(dados.pagamentos[friendId])
            : prevPaidMap.get(friendId) || 0;
        const paidVal = isPayer ? owedVal : Math.min(owedVal, prevPaid);
        pagamentos[friendId] = paidVal;

        const prevStatus = prevStatusMap.get(friendId);
        const friendRow = await queryOne<{ name?: string; has_account?: number }>(
          'SELECT name, has_account FROM friends WHERE id = ?',
          [friendId]
        );
        const shouldForcePendingNow =
          !wasCreatorNotParticipant && isCreatorNotParticipant && Boolean(friendRow?.has_account);
        const nextStatus: 'PENDING' | 'ACCEPTED' | 'REJECTED' = shouldForcePendingNow
          ? 'PENDING'
          : prevStatus
          ? prevStatus
          : isCreatorNotParticipant
          ? friendRow?.has_account
            ? 'PENDING'
            : 'ACCEPTED'
          : isPayer
          ? 'ACCEPTED'
          : friendRow?.has_account
          ? 'PENDING'
          : 'ACCEPTED';
        statusParticipantes[friendId] = nextStatus;
        if (nextStatus === 'REJECTED') {
          recusados.push({
            id: friendId,
            nome: friendRow?.name || 'Participante',
            valor: owedVal,
          });
        }

        await runSQL(
          `INSERT INTO expense_participants (expense_id, friend_id, amount_owed, amount_paid, receipt_url, status)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, friendId, owedVal, paidVal, prevReceiptMap.get(friendId) || null, nextStatus],
          false
        );
      }

      await flushSQLite();

      await enqueueSync('expense', 'update', id, {
        groupId: dados.groupId !== undefined ? dados.groupId || null : existing.group_id,
        paidByFriendId,
        title: dados.titulo.trim(),
        tag: (dados.tag || 'Uber').trim(),
        totalAmount: Number(dados.valorTotal),
        expenseDate: dateStr,
        participantIds: uniqueParticipants,
        pagamentos,
        valoresDevidos,
        selfAmountOwed: selfOwed,
      });
      syncWithBackend(true).catch(() => {});

      return {
        id,
        titulo: dados.titulo.trim(),
        valorTotal: Number(dados.valorTotal),
        selfAmountOwed: selfOwed,
        selfAmountPaid: Number(existing.self_amount_paid || 0),
        selfStatus: (existing.self_status || 'ACCEPTED') as 'PENDING' | 'ACCEPTED' | 'REJECTED',
        statusParticipantes,
        recusados,
        data: dateStr,
        tag: (dados.tag || 'Uber').trim(),
        groupId: dados.groupId !== undefined ? dados.groupId || null : existing.group_id,
        paidByFriendId,
        participantesIds: uniqueParticipants,
        pagamentos,
        valoresDevidos,
      };
    },

    setPaied: async (id: string, isPaied: boolean = true): Promise<void> => {
      const parts = await queryAll<{ friend_id: string; amount_owed: number }>(
        "SELECT friend_id, amount_owed FROM expense_participants WHERE expense_id = ? AND COALESCE(status, 'ACCEPTED') != 'REJECTED'",
        [id]
      );
      for (const p of parts) {
        const target = isPaied ? Number(p.amount_owed) : 0;
        await runSQL(
          'UPDATE expense_participants SET amount_paid = ? WHERE expense_id = ? AND friend_id = ?',
          [target, id, p.friend_id],
          false
        );
        await enqueueSync('payment', 'set_participant', id, {
          friendId: p.friend_id,
          amountPaid: target,
        });
      }
      await flushSQLite();
      syncWithBackend(true).catch(() => {});
    },

    accept: async (id: string): Promise<void> => {
      const existing = await queryOne<any>('SELECT * FROM expenses WHERE id = ?', [id]);
      if (!existing) throw new Error('Racha não encontrado.');

      const prevStatus = existing.self_status || 'PENDING';
      await runSQL("UPDATE expenses SET self_status = 'ACCEPTED', synced = 0 WHERE id = ?", [id], true);
      await dbService.notifications.markAsReadByExpenseId(id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('rachapp:notifications-updated'));
      }

      try {
        await api.post(`/finances/expenses/${id}/accept`);
        await runSQL('UPDATE expenses SET synced = 1 WHERE id = ?', [id], true);
        syncWithBackend(true).catch(() => {});
      } catch (err: any) {
        const status = err?.response?.status;
        if (
          !err?.response ||
          status === 401 ||
          status === 403 ||
          status === 408 ||
          status === 429 ||
          (status && status >= 500)
        ) {
          await enqueueSync('expense', 'accept', id);
        } else {
          await runSQL('UPDATE expenses SET self_status = ? WHERE id = ?', [prevStatus, id], true);
          throw new Error(err?.response?.data?.error || err?.message || 'Não foi possível aceitar o racha.');
        }
      }
    },

    reject: async (id: string): Promise<void> => {
      const existing = await queryOne<any>('SELECT * FROM expenses WHERE id = ?', [id]);
      if (!existing) throw new Error('Racha não encontrado.');

      const session = await queryOne<any>('SELECT user_id FROM auth_session WHERE id = 1');
      const currentUserId = session?.user_id || '';
      const creatorId = existing.created_by_user_id || '';
      const isCreator = Boolean(
        !creatorId ||
        !currentUserId ||
        creatorId === currentUserId ||
        creatorId === 'me'
      );
      if (isCreator) {
        throw new Error('O criador do racha não pode recusá-lo; exclua ou edite o racha.');
      }

      const isPendingInvite = existing.self_status === 'PENDING';
      if (!existing.paid_by_friend_id && !isPendingInvite) {
        throw new Error('Quem pagou o racha não possui parte pendente para recusar.');
      }

      const partSummary = await queryOne<{ cnt: number; owed_sum: number }>(
        'SELECT COUNT(*) as cnt, COALESCE(SUM(amount_owed), 0) as owed_sum FROM expense_participants WHERE expense_id = ?',
        [id]
      );
      const totalPeople = Number(partSummary?.cnt || 0) + 1;
      const partSum = Number(partSummary?.owed_sum || 0);
      const selfOwed =
        existing.self_amount_owed !== null && existing.self_amount_owed !== undefined && Number(existing.self_amount_owed) > 0
          ? Number(existing.self_amount_owed)
          : Math.abs(partSum - Number(existing.total_amount || 0)) <= 0.1 || partSum >= Number(existing.total_amount || 0) - 0.1
          ? 0
          : Number(existing.total_amount || 0) / Math.max(1, totalPeople);
      const selfPaid = Number(existing.self_amount_paid || 0);
      if (!isPendingInvite && selfPaid >= selfOwed - 0.01) {
        throw new Error('Não é possível recusar um racha que já foi quitado por você.');
      }

      if (existing.self_status === 'REJECTED') {
        return;
      }

      const prevStatus = existing.self_status || 'PENDING';
      await runSQL("UPDATE expenses SET self_status = 'REJECTED', synced = 0 WHERE id = ?", [id], true);
      await dbService.notifications.markAsReadByExpenseId(id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('rachapp:notifications-updated'));
      }

      try {
        await api.post(`/finances/expenses/${id}/reject`);
        await runSQL('UPDATE expenses SET synced = 1 WHERE id = ?', [id], true);
        syncWithBackend(true).catch(() => {});
      } catch (err: any) {
        const status = err?.response?.status;
        if (
          !err?.response ||
          status === 401 ||
          status === 403 ||
          status === 408 ||
          status === 429 ||
          (status && status >= 500)
        ) {
          await enqueueSync('expense', 'reject', id);
        } else {
          await runSQL('UPDATE expenses SET self_status = ? WHERE id = ?', [prevStatus, id], true);
          throw new Error(err?.response?.data?.error || err?.message || 'Não foi possível recusar o racha.');
        }
      }
    },

    delete: async (id: string): Promise<void> => {
      const existing = await queryOne<any>('SELECT * FROM expenses WHERE id = ?', [id]);
      const session = await queryOne<any>('SELECT user_id FROM auth_session WHERE id = 1');
      const currentUserId = session?.user_id || '';
      if (existing) {
        const creatorId = existing.created_by_user_id || '';
        if (creatorId && currentUserId && creatorId !== currentUserId && creatorId !== 'me') {
          throw new Error('Apenas o criador do racha pode excluí-lo.');
        }
      }
      await runSQL('DELETE FROM expense_participants WHERE expense_id = ?', [id], false);
      await runSQL('DELETE FROM expenses WHERE id = ?', [id], true);

      await enqueueSync('expense', 'delete', id);
      syncWithBackend(true).catch(() => {});
    },
  },

  // ==========================================
  // SERVIÇOS DE GRUPOS
  // ==========================================
  grupos: {
    getAll: async (): Promise<Grupo[]> => {
      const [groupRows, session, allMemberRows, expCountRows] = await Promise.all([
        queryAll<any>('SELECT * FROM groups_table ORDER BY created_at DESC'),
        queryOne<any>('SELECT * FROM auth_session WHERE id = 1'),
        queryAll<any>(
          `SELECT gm.*, f.name as friend_name, f.phone as friend_phone, f.pix_key as friend_pix, f.color as friend_color, f.avatar_url as friend_avatar, f.has_account as friend_has_account
           FROM group_members gm
           LEFT JOIN friends f ON f.id = gm.friend_id`
        ),
        queryAll<{ group_id: string; cnt: number }>(
          `SELECT group_id, COUNT(*) as cnt FROM expenses WHERE group_id IS NOT NULL GROUP BY group_id`
        ),
      ]);

      const membersByGroup = new Map<string, any[]>();
      for (const m of allMemberRows) {
        const list = membersByGroup.get(m.group_id);
        if (list) {
          list.push(m);
        } else {
          membersByGroup.set(m.group_id, [m]);
        }
      }

      const expCountByGroup = new Map<string, number>();
      for (const row of expCountRows) {
        expCountByGroup.set(row.group_id, Number(row.cnt || 0));
      }

      const result: Grupo[] = [];
      for (const g of groupRows) {
        const memberRows = membersByGroup.get(g.id) || [];

        const members = memberRows.map((m) => ({
          id: m.id,
          user: m.user_id
            ? {
                id: m.user_id,
                name: session?.name || 'Você',
                pix_key: session?.pix_key || '',
                phone: session?.phone || '',
                avatar_url: session?.avatar_url || null,
              }
            : null,
          friend: m.friend_id
            ? {
                id: m.friend_id,
                name: m.friend_name || 'Amigo',
                phone: m.friend_phone || '',
                pix_key: m.friend_pix || '',
                color: m.friend_color || 'bg-sky-500',
                avatar_url: m.friend_avatar || null,
                has_account: Boolean(m.friend_has_account),
              }
            : null,
        }));

        const hasSelf = members.some((m) => m.user !== null);
        const totalMembersCount = hasSelf ? members.length : members.length + 1;

        result.push({
          id: g.id,
          name: g.name,
          avatar_url: g.avatar_url || null,
          invite_code: g.invite_code || null,
          created_by: g.created_by,
          created_at: g.created_at,
          members,
          _count: {
            members: totalMembersCount,
            expenses: expCountByGroup.get(g.id) || 0,
          },
        });
      }

      return result;
    },

    joinByCode: async (code: string): Promise<Grupo> => {
      const { data: group } = await api.post('/groups/join-by-code', { code });
      await syncWithBackend(true);
      if (group?.id) {
        try {
          return await dbService.grupos.getById(group.id);
        } catch {
          return group;
        }
      }
      return group;
    },

    create: async (nameOrPayload: string | { name: string; friendIds?: string[]; avatar_url?: string | null }): Promise<Grupo> => {
      const session = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');
      const id = generateUUID();
      const name = typeof nameOrPayload === 'string' ? nameOrPayload.trim() : nameOrPayload.name.trim();
      const friendIds =
        typeof nameOrPayload === 'string' ? [] : Array.from(new Set(nameOrPayload.friendIds || []));
      const avatarUrl = typeof nameOrPayload === 'string' ? null : nameOrPayload.avatar_url || null;
      const createdAt = new Date().toISOString();
      const userId = session?.user_id || 'me';

      await runSQL(
        `INSERT INTO groups_table (id, name, avatar_url, created_by, created_at, synced) VALUES (?, ?, ?, ?, ?, 0)`,
        [id, name, avatarUrl, userId, createdAt],
        false
      );

      await runSQL(
        `INSERT INTO group_members (id, group_id, user_id, friend_id, synced) VALUES (?, ?, ?, NULL, 0)`,
        [`${id}_self`, id, userId],
        false
      );

      for (const fId of friendIds) {
        await runSQL(
          `INSERT INTO group_members (id, group_id, user_id, friend_id, synced) VALUES (?, ?, NULL, ?, 0)`,
          [`${id}_${fId}`, id, fId],
          false
        );
      }

      await flushSQLite();

      await enqueueSync('group', 'create', id, { id, name, friendIds, avatar_url: avatarUrl });
      syncWithBackend(true).catch(() => {});

      return dbService.grupos.getById(id);
    },

    update: async (id: string, data: { name?: string; friendIds?: string[]; avatar_url?: string | null }): Promise<Grupo> => {
      const session = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');
      const userId = session?.user_id || 'me';
      const existingGroup = await queryOne<any>('SELECT * FROM groups_table WHERE id = ?', [id]);
      const isCreator =
        !existingGroup?.created_by ||
        existingGroup.created_by === userId ||
        existingGroup.created_by === 'me';

      if (data.name !== undefined && data.name.trim()) {
        await runSQL('UPDATE groups_table SET name = ?, synced = 0 WHERE id = ?', [data.name.trim(), id], false);
      }

      if (data.avatar_url !== undefined && isCreator) {
        await runSQL('UPDATE groups_table SET avatar_url = ?, synced = 0 WHERE id = ?', [data.avatar_url || null, id], false);
      }

      if (Array.isArray(data.friendIds)) {
        const uniqueFriends = Array.from(new Set(data.friendIds));
        const uniqueFriendSet = new Set(uniqueFriends);
        const existingMemberRows = await queryAll<{ friend_id: string | null }>(
          'SELECT friend_id FROM group_members WHERE group_id = ? AND friend_id IS NOT NULL',
          [id]
        );
        const removedFriendIds = existingMemberRows
          .map((m) => m.friend_id)
          .filter(
            (fId): fId is string =>
              typeof fId === 'string' && fId.length > 0 && !uniqueFriendSet.has(fId)
          );

        for (const remFriendId of removedFriendIds) {
          const groupExpRows = await queryAll<{ id: string }>(
            'SELECT id FROM expenses WHERE group_id = ? AND (paid_by_friend_id IS NULL OR paid_by_friend_id != ?)',
            [id, remFriendId]
          );
          for (const ge of groupExpRows) {
            await runSQL(
              `UPDATE expense_participants
               SET status = 'REJECTED'
               WHERE expense_id = ?
                 AND friend_id = ?
                 AND COALESCE(amount_paid, 0) < COALESCE(amount_owed, 0) - 0.01`,
              [ge.id, remFriendId],
              false
            );
          }
        }

        await runSQL('DELETE FROM group_members WHERE group_id = ?', [id], false);
        await runSQL(
          `INSERT INTO group_members (id, group_id, user_id, friend_id, synced) VALUES (?, ?, ?, NULL, 0)`,
          [`${id}_self`, id, userId],
          false
        );
        for (const fId of uniqueFriends) {
          await runSQL(
            `INSERT INTO group_members (id, group_id, user_id, friend_id, synced) VALUES (?, ?, NULL, ?, 0)`,
            [`${id}_${fId}`, id, fId],
            false
          );
        }
      }

      await flushSQLite();
      const syncPayload = { ...data };
      if (!isCreator) {
        delete syncPayload.avatar_url;
      }
      await enqueueSync('group', 'update', id, syncPayload);
      syncWithBackend(true).catch(() => {});

      return dbService.grupos.getById(id);
    },

    delete: async (id: string): Promise<void> => {
      await runSQL('UPDATE expenses SET group_id = NULL WHERE group_id = ?', [id], false);
      await runSQL('DELETE FROM group_members WHERE group_id = ?', [id], false);
      await runSQL('DELETE FROM groups_table WHERE id = ?', [id], true);

      await enqueueSync('group', 'delete', id);
      syncWithBackend(true).catch(() => {});
    },

    addMember: async (
      groupId: string,
      identifierOrPayload: string | { friendId?: string; identifier?: string; name?: string; phone?: string; pix_key?: string; color?: string }
    ) => {
      let friendIdToUse: string | null = null;
      const payload =
        typeof identifierOrPayload === 'string'
          ? { identifier: identifierOrPayload }
          : identifierOrPayload;

      if (payload.friendId) {
        friendIdToUse = payload.friendId;
      } else if (payload.identifier) {
        const clean = payload.identifier.trim();
        const cleanPhone = stripCountryCode(clean);
        const existingFriend = await queryOne<any>(
          'SELECT * FROM friends WHERE LOWER(name) = LOWER(?) OR (phone != "" AND phone = ?) OR (pix_key != "" AND pix_key = ?)',
          [clean, cleanPhone || clean, clean]
        );
        if (existingFriend) {
          friendIdToUse = existingFriend.id;
        } else {
          const createdFriend = await dbService.amigos.create({
            nome: payload.name || clean,
            telefone: payload.phone || cleanPhone,
            pix_key: payload.pix_key || '',
            cor: payload.color || 'bg-teal-500',
          });
          friendIdToUse = createdFriend.id;
        }
      }

      if (!friendIdToUse) throw new Error('Selecione ou informe um amigo válido.');

      const alreadyInGroup = await queryOne<any>(
        'SELECT id FROM group_members WHERE group_id = ? AND friend_id = ?',
        [groupId, friendIdToUse]
      );
      if (alreadyInGroup) throw new Error('Este amigo já faz parte do grupo.');

      await runSQL(
        `INSERT INTO group_members (id, group_id, user_id, friend_id, synced) VALUES (?, ?, NULL, ?, 0)`,
        [`${groupId}_${friendIdToUse}`, groupId, friendIdToUse],
        true
      );

      await enqueueSync('group', 'add_member', groupId, { friendId: friendIdToUse });
      syncWithBackend(true).catch(() => {});
    },

    removeMember: async (groupId: string, friendId: string) => {
      const groupExpRows = await queryAll<{ id: string }>(
        'SELECT id FROM expenses WHERE group_id = ? AND (paid_by_friend_id IS NULL OR paid_by_friend_id != ?)',
        [groupId, friendId]
      );
      for (const ge of groupExpRows) {
        await runSQL(
          `UPDATE expense_participants
           SET status = 'REJECTED'
           WHERE expense_id = ?
             AND friend_id = ?
             AND COALESCE(amount_paid, 0) < COALESCE(amount_owed, 0) - 0.01`,
          [ge.id, friendId],
          false
        );
      }
      await runSQL('DELETE FROM group_members WHERE group_id = ? AND friend_id = ?', [groupId, friendId], true);
      await enqueueSync('group', 'remove_member', groupId, { memberId: friendId });
      syncWithBackend(true).catch(() => {});
    },

    getById: async (id: string, monthFilter?: string): Promise<Grupo> => {
      const hasMonth = Boolean(monthFilter && monthFilter !== 'all');
      const g = await queryOne<any>('SELECT * FROM groups_table WHERE id = ?', [id]);
      if (!g) throw new Error('Grupo não encontrado.');

      const session = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');
      const ownerId = session?.user_id || g.created_by || 'me';
      const ownerKey = `user:${ownerId}`;

      const memberRows = await queryAll<any>(
        `SELECT gm.*, f.name as friend_name, f.phone as friend_phone, f.pix_key as friend_pix, f.color as friend_color, f.avatar_url as friend_avatar
         FROM group_members gm
         LEFT JOIN friends f ON f.id = gm.friend_id
         WHERE gm.group_id = ?`,
        [id]
      );

      const entityMeta: Record<
        string,
        {
          id: string;
          name: string;
          phone?: string | null;
          pix_key?: string | null;
          color: string;
          avatar_url?: string | null;
          isOwner?: boolean;
        }
      > = {
        [ownerKey]: {
          id: ownerId,
          name: session?.name || 'Você',
          phone: session?.phone || '',
          pix_key: session?.pix_key || '',
          color: 'bg-[#2DD4BF]',
          avatar_url: session?.avatar_url || null,
          isOwner: true,
        },
      };

      const members: Grupo['members'] = [
        {
          id: `${id}_self`,
          user: {
            id: ownerId,
            name: session?.name || 'Você',
            pix_key: session?.pix_key || '',
            phone: session?.phone || '',
            avatar_url: session?.avatar_url || null,
          },
          friend: null,
        },
      ];

      for (const m of memberRows) {
        if (m.friend_id) {
          entityMeta[m.friend_id] = {
            id: m.friend_id,
            name: m.friend_name || 'Amigo',
            phone: m.friend_phone || '',
            pix_key: m.friend_pix || '',
            color: m.friend_color || 'bg-sky-500',
            avatar_url: m.friend_avatar || null,
          };
          members.push({
            id: m.id,
            user: null,
            friend: {
              id: m.friend_id,
              name: m.friend_name || 'Amigo',
              phone: m.friend_phone || '',
              pix_key: m.friend_pix || '',
              color: m.friend_color || 'bg-sky-500',
              avatar_url: m.friend_avatar || null,
            },
          });
        }
      }

      const expRows = await queryAll<any>(
        `SELECT e.*, f.name as payer_friend_name, f.color as payer_friend_color, f.pix_key as payer_friend_pix, f.phone as payer_friend_phone, f.avatar_url as payer_friend_avatar
         FROM expenses e
         LEFT JOIN friends f ON f.id = e.paid_by_friend_id
         WHERE e.group_id = ?
         ${hasMonth ? 'AND substr(e.expense_date, 1, 7) = ?' : ''}
         ORDER BY e.expense_date DESC, e.rowid DESC`,
        hasMonth ? [id, monthFilter] : [id]
      );

      const netBalances: Record<string, number> = { [ownerKey]: 0 };
      const memberPendingCount: Record<string, number> = {};
      const memberOwesOwner: Record<string, number> = {};
      const pairwiseDebts: Record<string, Record<string, number>> = {};

      const addPairwiseDebt = (from: string, to: string, amount: number) => {
        if (!from || !to || from === to || amount <= 0.005) return;
        if (!pairwiseDebts[from]) pairwiseDebts[from] = {};
        pairwiseDebts[from][to] = (pairwiseDebts[from][to] || 0) + amount;
      };

      Object.keys(entityMeta).forEach((k) => {
        netBalances[k] = 0;
        memberPendingCount[k] = 0;
        memberOwesOwner[k] = 0;
      });

      const expensesWithDetails: any[] = [];

      for (const exp of expRows) {
        const parts = await queryAll<any>(
          `SELECT ep.*, COALESCE(ep.status, 'ACCEPTED') as status, f.name as friend_name, f.color as friend_color, f.phone as friend_phone, f.pix_key as friend_pix, f.avatar_url as friend_avatar
           FROM expense_participants ep
           LEFT JOIN friends f ON f.id = ep.friend_id
           WHERE ep.expense_id = ?`,
          [exp.id]
        );

        for (const p of parts) {
          if ((p.status || 'ACCEPTED') === 'REJECTED') continue;
          if (!entityMeta[p.friend_id]) {
            entityMeta[p.friend_id] = {
              id: p.friend_id,
              name: p.friend_name || 'Amigo',
              phone: p.friend_phone || '',
              pix_key: p.friend_pix || '',
              color: p.friend_color || 'bg-sky-500',
              avatar_url: p.friend_avatar || null,
            };
            netBalances[p.friend_id] = 0;
            memberPendingCount[p.friend_id] = 0;
            memberOwesOwner[p.friend_id] = 0;
          }
        }

        const payerFriendId = exp.paid_by_friend_id;
        if (!payerFriendId) {
          for (const p of parts) {
            if ((p.status || 'ACCEPTED') === 'REJECTED') continue;
            const pending = Number(p.amount_owed) - Number(p.amount_paid);
            if (pending > 0.005) {
              netBalances[ownerKey] = (netBalances[ownerKey] || 0) + pending;
              netBalances[p.friend_id] = (netBalances[p.friend_id] || 0) - pending;
              memberPendingCount[p.friend_id] = (memberPendingCount[p.friend_id] || 0) + 1;
              addPairwiseDebt(p.friend_id, ownerKey, pending);
            }
          }
        } else {
          if (!entityMeta[payerFriendId]) {
            entityMeta[payerFriendId] = {
              id: payerFriendId,
              name: exp.payer_friend_name || 'Amigo',
              phone: exp.payer_friend_phone || '',
              pix_key: exp.payer_friend_pix || '',
              color: exp.payer_friend_color || 'bg-purple-500',
              avatar_url: exp.payer_friend_avatar || null,
            };
          }

          for (const p of parts) {
            if (p.friend_id === payerFriendId || (p.status || 'ACCEPTED') === 'REJECTED') continue;
            const pending = Number(p.amount_owed) - Number(p.amount_paid);
            if (pending > 0.005) {
              netBalances[payerFriendId] = (netBalances[payerFriendId] || 0) + pending;
              netBalances[p.friend_id] = (netBalances[p.friend_id] || 0) - pending;
              memberPendingCount[p.friend_id] = (memberPendingCount[p.friend_id] || 0) + 1;
              addPairwiseDebt(p.friend_id, payerFriendId, pending);
            }
          }

          const partSum = parts.reduce((acc: number, p: any) => acc + Number(p.amount_owed || 0), 0);
          const selfOwed =
            exp.self_amount_owed !== null && exp.self_amount_owed !== undefined && Number(exp.self_amount_owed) > 0
              ? Number(exp.self_amount_owed)
              : Math.abs(partSum - Number(exp.total_amount || 0)) <= 0.1 || partSum >= Number(exp.total_amount || 0) - 0.1
              ? 0
              : Number(exp.total_amount) / (parts.length + 1);
          const selfPaid = Number(exp.self_amount_paid || 0);
          const selfPending = (exp.self_status || 'ACCEPTED') === 'REJECTED' ? 0 : selfOwed - selfPaid;
          if (selfPending > 0.005) {
            netBalances[payerFriendId] = (netBalances[payerFriendId] || 0) + selfPending;
            netBalances[ownerKey] = (netBalances[ownerKey] || 0) - selfPending;
            addPairwiseDebt(ownerKey, payerFriendId, selfPending);
          }
        }

        expensesWithDetails.push({
          ...exp,
          owner: { id: ownerId, name: session?.name || 'Você' },
          paidByFriend: payerFriendId ? { id: payerFriendId, name: exp.payer_friend_name } : null,
          participants: parts,
        });
      }

      for (const [key] of Object.entries(entityMeta)) {
        if (key === ownerKey) continue;
        const debtMemberToOwner = pairwiseDebts[key]?.[ownerKey] || 0;
        const debtOwnerToMember = pairwiseDebts[ownerKey]?.[key] || 0;
        memberOwesOwner[key] = Number((debtMemberToOwner - debtOwnerToMember).toFixed(2));
      }

      const transfers = calculateDirectTransfersLocal(pairwiseDebts, entityMeta);
      const memberBalances: MembroSaldo[] = Object.entries(entityMeta)
        .filter(([key]) => key !== ownerKey)
        .map(([key, meta]) => ({
          friendId: meta.id,
          name: meta.name,
          phone: meta.phone,
          pix_key: meta.pix_key,
          color: meta.color,
          avatar_url: meta.avatar_url || null,
          netBalance: Number((netBalances[key] || 0).toFixed(2)),
          owesYou: Number((memberOwesOwner[key] || 0).toFixed(2)),
          pendingCount: memberPendingCount[key] || 0,
        }));

      return {
        id: g.id,
        name: g.name,
        avatar_url: g.avatar_url || null,
        invite_code: g.invite_code || null,
        created_by: g.created_by,
        created_at: g.created_at,
        members,
        expenses: expensesWithDetails,
        userNetBalance: Number((netBalances[ownerKey] || 0).toFixed(2)),
        memberBalances,
        transfers,
      };
    },

    getPendingInvitations: async (): Promise<any[]> => {
      try {
        const { data } = await api.get('/groups/invitations');
        return Array.isArray(data) ? data : [];
      } catch (err) {
        console.error('Erro ao buscar convites de grupo:', err);
        return [];
      }
    },

    acceptInvitation: async (invitationId: string): Promise<any> => {
      const { data } = await api.post(`/groups/invitations/${invitationId}/accept`);
      await syncWithBackend(true);
      return data;
    },

    leave: async (groupId: string): Promise<void> => {
      const existing = await queryOne<any>('SELECT * FROM groups_table WHERE id = ?', [groupId]);
      const session = await queryOne<any>('SELECT user_id FROM auth_session WHERE id = 1');
      const currentUserId = session?.user_id || '';
      if (
        existing?.created_by &&
        (existing.created_by === 'me' || (currentUserId && existing.created_by === currentUserId))
      ) {
        throw new Error('O criador do grupo não pode sair do grupo; exclua o grupo se desejar.');
      }

      // Apenas se o racha NÃO tiver sido quitado por você (e você não foi o pagador), marca como recusado/pendente sem apagar os já quitados
      const unpaidCheckRows = await queryAll<{
        id: string;
        self_amount_owed: number;
        self_amount_paid: number;
        total_amount: number;
        part_count: number;
        part_sum: number;
      }>(
        `SELECT e.id, e.self_amount_owed, e.self_amount_paid, e.total_amount,
                (SELECT COUNT(*) FROM expense_participants ep2 WHERE ep2.expense_id = e.id) as part_count,
                (SELECT COALESCE(SUM(amount_owed), 0) FROM expense_participants ep3 WHERE ep3.expense_id = e.id) as part_sum
         FROM expenses e
         WHERE e.group_id = ?
           AND e.paid_by_friend_id IS NOT NULL AND e.paid_by_friend_id != ''`,
        [groupId]
      );

      for (const row of unpaidCheckRows) {
        const totalPeople = Number(row.part_count || 0) + 1;
        const partSum = Number(row.part_sum || 0);
        const selfOwed =
          row.self_amount_owed !== null && row.self_amount_owed !== undefined && Number(row.self_amount_owed) > 0
            ? Number(row.self_amount_owed)
            : Math.abs(partSum - Number(row.total_amount || 0)) <= 0.1 || partSum >= Number(row.total_amount || 0) - 0.1
            ? 0
            : Number(row.total_amount || 0) / Math.max(1, totalPeople);
        const selfPaid = Number(row.self_amount_paid || 0);
        if (selfPaid < selfOwed - 0.01) {
          await runSQL("UPDATE expenses SET self_status = 'REJECTED' WHERE id = ?", [row.id], false);
        }
      }

      await runSQL('DELETE FROM group_members WHERE group_id = ?', [groupId], false);
      await runSQL('DELETE FROM groups_table WHERE id = ?', [groupId], true);

      try {
        await api.post(`/groups/${groupId}/leave`);
        await syncWithBackend(true);
      } catch (err: any) {
        const status = err?.response?.status;
        if (
          !err?.response ||
          status === 401 ||
          status === 403 ||
          status === 408 ||
          status === 429 ||
          (status && status >= 500)
        ) {
          await enqueueSync('group', 'leave', groupId);
        } else {
          await syncWithBackend(true).catch(() => {});
          throw new Error(err?.response?.data?.error || err?.message || 'Não foi possível sair do grupo.');
        }
      }
    },

    rejectInvitation: async (invitationId: string): Promise<any> => {
      const invRow = await queryOne<any>(
        'SELECT group_id FROM group_members WHERE id = ? OR group_id = ?',
        [invitationId, invitationId]
      );
      const groupId = invRow?.group_id;

      const { data } = await api.post(`/groups/invitations/${invitationId}/reject`);

      if (groupId) {
        const unpaidCheckRows = await queryAll<{
          id: string;
          self_amount_owed: number;
          self_amount_paid: number;
          total_amount: number;
          part_count: number;
          part_sum: number;
        }>(
          `SELECT e.id, e.self_amount_owed, e.self_amount_paid, e.total_amount,
                  (SELECT COUNT(*) FROM expense_participants ep2 WHERE ep2.expense_id = e.id) as part_count,
                  (SELECT COALESCE(SUM(amount_owed), 0) FROM expense_participants ep3 WHERE ep3.expense_id = e.id) as part_sum
           FROM expenses e
           WHERE e.group_id = ?
             AND e.paid_by_friend_id IS NOT NULL AND e.paid_by_friend_id != ''`,
          [groupId]
        );

        for (const row of unpaidCheckRows) {
          const totalPeople = Number(row.part_count || 0) + 1;
          const partSum = Number(row.part_sum || 0);
          const selfOwed =
            row.self_amount_owed !== null && row.self_amount_owed !== undefined && Number(row.self_amount_owed) > 0
              ? Number(row.self_amount_owed)
              : Math.abs(partSum - Number(row.total_amount || 0)) <= 0.1 || partSum >= Number(row.total_amount || 0) - 0.1
              ? 0
              : Number(row.total_amount || 0) / Math.max(1, totalPeople);
          const selfPaid = Number(row.self_amount_paid || 0);
          if (selfPaid < selfOwed - 0.01) {
            await runSQL("UPDATE expenses SET self_status = 'REJECTED' WHERE id = ?", [row.id], false);
          }
        }

        await runSQL('DELETE FROM group_members WHERE group_id = ?', [groupId], false);
        await runSQL('DELETE FROM groups_table WHERE id = ?', [groupId], true);
      }

      await syncWithBackend(true);
      return data;
    },
  },

  // ==========================================
  // SERVIÇOS FINANCEIROS E DASHBOARD
  // ==========================================
  dashboard: {
    get: async (monthFilter?: string) => {
      const now = new Date();
      const ymPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const effectiveMonth = monthFilter === undefined ? 'all' : monthFilter;
      const isAllMonths = effectiveMonth === 'all';

      const distinctMonthsRows = await queryAll<{ ym: string }>(
        `SELECT DISTINCT substr(expense_date, 1, 7) as ym
         FROM expenses
         WHERE expense_date IS NOT NULL AND length(expense_date) >= 7
           AND COALESCE(self_status, 'ACCEPTED') != 'REJECTED'
         ORDER BY ym DESC`
      );
      const mesesSet = new Set<string>([ymPrefix]);
      distinctMonthsRows.forEach((r) => {
        if (r.ym && /^\d{4}-\d{2}$/.test(r.ym)) {
          mesesSet.add(r.ym);
        }
      });
      // Inclui também os últimos 12 meses para facilitar a seleção
      for (let i = 0; i < 12; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        mesesSet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
      }
      const mesesDisponiveis = Array.from(mesesSet).sort((a, b) => b.localeCompare(a));

      const monthRow = isAllMonths
        ? await queryOne<{ total: number }>(
            `SELECT SUM(total_amount) as total FROM expenses
             WHERE COALESCE(self_status, 'ACCEPTED') != 'REJECTED'
               AND (paid_by_friend_id IS NULL OR COALESCE(self_amount_owed, 0) > 0.005)`
          )
        : await queryOne<{ total: number }>(
            `SELECT SUM(total_amount) as total FROM expenses
             WHERE substr(expense_date, 1, 7) = ?
               AND COALESCE(self_status, 'ACCEPTED') != 'REJECTED'
               AND (paid_by_friend_id IS NULL OR COALESCE(self_amount_owed, 0) > 0.005)`,
            [effectiveMonth]
          );
      const totalGasto = Number((monthRow?.total || 0).toFixed(2));

      const amigos = await dbService.amigos.getAll(isAllMonths ? undefined : effectiveMonth);
      let totalAReceber = 0;
      let totalAPagar = 0;
      const amigosDevedores: any[] = [];

      for (const amigo of amigos) {
        const divida = Number(amigo.dividaNumerica || 0);
        const voceDeve = Number(amigo.voceDeveNumerico || 0);
        const saldoLiquido = Number((divida - voceDeve).toFixed(2));

        if (saldoLiquido > 0.01) {
          totalAReceber += saldoLiquido;
        } else if (saldoLiquido < -0.01) {
          totalAPagar += Math.abs(saldoLiquido);
        }

        if (Math.abs(saldoLiquido) > 0.01) {
          amigosDevedores.push({
            ...amigo,
            divida: saldoLiquido > 0.01 ? saldoLiquido : 0,
            dividaNumerica: saldoLiquido > 0.01 ? saldoLiquido : 0,
            voceDeve: saldoLiquido < -0.01 ? Math.abs(saldoLiquido) : 0,
            voceDeveNumerico: saldoLiquido < -0.01 ? Math.abs(saldoLiquido) : 0,
            saldoLiquido,
          });
        }
      }

      const groupRows = await queryAll<{ id: string }>(
        'SELECT id FROM groups_table ORDER BY created_at DESC'
      );
      const gruposPendentes: any[] = [];

      for (const gRow of groupRows) {
        try {
          const grupo = await dbService.grupos.getById(
            gRow.id,
            isAllMonths ? undefined : effectiveMonth
          );
          const userNet = Number(grupo.userNetBalance || 0);
          const memberBalances = grupo.memberBalances || [];

          const totalAReceberGrupo = memberBalances.reduce(
            (acc, m) => (m.owesYou > 0.01 ? acc + m.owesYou : acc),
            0
          );
          const totalAPagarGrupo = memberBalances.reduce(
            (acc, m) => (m.owesYou < -0.01 ? acc + Math.abs(m.owesYou) : acc),
            0
          );

          let saldoLiquido = Number(userNet.toFixed(2));
          if (Math.abs(saldoLiquido) <= 0.01) {
            if (totalAPagarGrupo > 0.01) {
              saldoLiquido = -Number(totalAPagarGrupo.toFixed(2));
            } else if (totalAReceberGrupo > 0.01) {
              saldoLiquido = Number(totalAReceberGrupo.toFixed(2));
            }
          }

          if (Math.abs(saldoLiquido) > 0.01) {
            gruposPendentes.push({
              ...grupo,
              nome: grupo.name,
              divida: saldoLiquido > 0.01 ? saldoLiquido : 0,
              dividaNumerica: saldoLiquido > 0.01 ? saldoLiquido : 0,
              voceDeve: saldoLiquido < -0.01 ? Math.abs(saldoLiquido) : 0,
              voceDeveNumerico: saldoLiquido < -0.01 ? Math.abs(saldoLiquido) : 0,
              saldoLiquido,
            });
          }
        } catch {
          // ignore if group not found
        }
      }

      return {
        totalGasto,
        totalAReceber: Number(totalAReceber.toFixed(2)),
        totalAPagar: Number(totalAPagar.toFixed(2)),
        amigosDevedores,
        gruposPendentes,
        mesesDisponiveis,
      };
    },
  },

  financeiro: {
    calcularDividaDoAmigo: async (amigoId: string): Promise<number> => {
      const friendRow = await queryOne<any>('SELECT * FROM friends WHERE id = ?', [amigoId]);
      const normPhone = stripCountryCode(friendRow?.phone || '');
      const friendName = friendRow?.name || '';

      const rows = await queryAll<{ amount_owed: number; amount_paid: number }>(
        `SELECT ep.amount_owed, ep.amount_paid
         FROM expense_participants ep
         JOIN expenses e ON e.id = ep.expense_id
         LEFT JOIN friends f ON f.id = ep.friend_id
         WHERE (
           ep.friend_id = ?
           OR (? != '' AND f.phone = ?)
           OR (? != '' AND LOWER(TRIM(f.name)) = LOWER(TRIM(?)))
         )
         AND COALESCE(ep.status, 'ACCEPTED') != 'REJECTED'
         AND COALESCE(e.self_status, 'ACCEPTED') != 'REJECTED'
         AND (e.paid_by_friend_id IS NULL OR e.paid_by_friend_id = '')`,
        [amigoId, normPhone, normPhone, friendName, friendName]
      );

      let totalDevido = 0;
      for (const r of rows) {
        const pendente = Number(r.amount_owed) - Number(r.amount_paid);
        if (pendente > 0.005) {
          totalDevido += pendente;
        }
      }
      return Number(totalDevido.toFixed(2));
    },

    desfazerPagamentoDaCorrida: async (corridaId: string, amigoId: string): Promise<void> => {
      if (amigoId === 'self') {
        await runSQL(
          `UPDATE expenses SET self_amount_paid = 0, self_receipt_url = NULL WHERE id = ?`,
          [corridaId],
          true
        );
        await enqueueSync('payment', 'set_participant', corridaId, {
          friendId: 'self',
          amountPaid: 0,
        });
        syncWithBackend(true).catch(() => {});
        return;
      }

      const currentExp = await queryOne<{ paid_by_friend_id?: string | null }>(
        'SELECT paid_by_friend_id FROM expenses WHERE id = ?',
        [corridaId]
      );
      const currentPart = await queryOne<{ amount_paid?: number | null; receipt_url?: string | null }>(
        'SELECT amount_paid, receipt_url FROM expense_participants WHERE expense_id = ? AND friend_id = ?',
        [corridaId, amigoId]
      );
      if (currentExp?.paid_by_friend_id) {
        if (amigoId === currentExp.paid_by_friend_id) {
          throw new Error('Não é possível alterar o status de pagamento de quem pagou a conta.');
        }
        if (parseReceiptUrls(currentPart?.receipt_url).length > 0 && Number(currentPart?.amount_paid || 0) > 0.005) {
          throw new Error('Não é possível marcar como pendente um pagamento que possui comprovante anexado.');
        }
      }

      await runSQL(
        `UPDATE expense_participants SET amount_paid = 0, receipt_url = NULL WHERE expense_id = ? AND friend_id = ?`,
        [corridaId, amigoId],
        true
      );
      await enqueueSync('payment', 'set_participant', corridaId, {
        friendId: amigoId,
        amountPaid: 0,
      });
      syncWithBackend(true).catch(() => {});
    },

    definirPagamentoParticipante: async (
      corridaId: string,
      amigoId: string,
      valorPago: number,
      receiptUrl?: string | null
    ): Promise<void> => {
      const rounded = Number(valorPago.toFixed(2));
      if (amigoId === 'self') {
        const currentExp = await queryOne<{ self_receipt_url?: string | null }>(
          'SELECT self_receipt_url FROM expenses WHERE id = ?',
          [corridaId]
        );
        const mergedReceipt =
          rounded <= 0
            ? null
            : receiptUrl
            ? mergeReceiptUrls(currentExp?.self_receipt_url, receiptUrl)
            : currentExp?.self_receipt_url || null;

        await runSQL(
          `UPDATE expenses SET self_amount_paid = ?, self_receipt_url = ? WHERE id = ?`,
          [rounded, mergedReceipt, corridaId],
          true
        );
        await enqueueSync('payment', 'set_participant', corridaId, {
          friendId: 'self',
          amountPaid: rounded,
          receiptUrl: mergedReceipt,
        });
        syncWithBackend(true).catch(() => {});
        return;
      }

      const currentExp = await queryOne<{ paid_by_friend_id?: string | null }>(
        'SELECT paid_by_friend_id FROM expenses WHERE id = ?',
        [corridaId]
      );
      const currentPart = await queryOne<{ amount_paid?: number | null; receipt_url?: string | null }>(
        'SELECT amount_paid, receipt_url FROM expense_participants WHERE expense_id = ? AND friend_id = ?',
        [corridaId, amigoId]
      );
      if (currentExp?.paid_by_friend_id) {
        if (amigoId === currentExp.paid_by_friend_id) {
          throw new Error('Não é possível alterar o status de pagamento de quem pagou a conta.');
        }
        const currentPaid = Number(currentPart?.amount_paid || 0);
        if (parseReceiptUrls(currentPart?.receipt_url).length > 0 && rounded < currentPaid - 0.005) {
          throw new Error('Não é possível marcar como pendente um pagamento que possui comprovante anexado.');
        }
      }

      const mergedPartReceipt =
        rounded <= 0
          ? null
          : receiptUrl
          ? mergeReceiptUrls(currentPart?.receipt_url, receiptUrl)
          : currentPart?.receipt_url || null;

      await runSQL(
        `UPDATE expense_participants SET amount_paid = ?, receipt_url = ? WHERE expense_id = ? AND friend_id = ?`,
        [rounded, mergedPartReceipt, corridaId, amigoId],
        true
      );
      await enqueueSync('payment', 'set_participant', corridaId, {
        friendId: amigoId,
        amountPaid: rounded,
        receiptUrl: mergedPartReceipt,
      });
      syncWithBackend(true).catch(() => {});
    },

    registrarPagamento: async (
      amigoId: string,
      valorPago: number,
      groupId?: string,
      receiptUrl?: string | null,
      direction?: 'to_friend' | 'from_friend'
    ): Promise<void> => {
      const friendRow = await queryOne<any>('SELECT * FROM friends WHERE id = ?', [amigoId]);
      const normPhone = stripCountryCode(friendRow?.phone || '');
      const friendName = (friendRow?.name || '').trim();

      const [allAmigos, allCorridas] = await Promise.all([
        dbService.amigos.getAll(),
        dbService.corridas.getAll(),
      ]);
      const currentFriend = allAmigos.find((a) => a.id === amigoId);

      // Se direction não foi informada, deduz a partir do saldo líquido
      let effectiveDirection = direction;
      if (!effectiveDirection) {
        const voceDeve = Number(currentFriend?.voceDeveNumerico || 0);
        const eleDeve = Number(currentFriend?.dividaNumerica || 0);
        effectiveDirection = voceDeve > eleDeve ? 'to_friend' : 'from_friend';
      }

      const corridasEscopo = groupId
        ? allCorridas.filter((c) => c.groupId === groupId)
        : allCorridas;
      const nettingMap = applyBilateralNetting(
        corridasEscopo,
        {
          id: amigoId,
          phone: normPhone,
          name: friendName,
        },
        allAmigos
      );

      let saldoRestante = Number(valorPago);
      let updatedAny = false;

      if (effectiveDirection === 'to_friend') {
        // VOCÊ ESTÁ PAGANDO O AMIGO:
        // Abate exclusivamente nas despesas em que o amigo pagou (paid_by_friend_id == amigoId)
        const selfRows = await queryAll<{
          id: string;
          self_amount_owed: number;
          self_amount_paid: number;
          self_receipt_url?: string | null;
          total_amount: number;
          part_count: number;
          part_sum: number;
        }>(
          `SELECT e.id, e.self_amount_owed, e.self_amount_paid, e.self_receipt_url, e.total_amount,
                  (SELECT COUNT(*) FROM expense_participants ep2 WHERE ep2.expense_id = e.id) as part_count,
                  (SELECT COALESCE(SUM(amount_owed), 0) FROM expense_participants ep3 WHERE ep3.expense_id = e.id) as part_sum
           FROM expenses e
           LEFT JOIN friends f ON f.id = e.paid_by_friend_id
           WHERE e.paid_by_friend_id IS NOT NULL AND e.paid_by_friend_id != ''
             AND COALESCE(e.self_status, 'ACCEPTED') != 'REJECTED'
             AND (
               e.paid_by_friend_id = ?
               OR (? != '' AND f.phone = ?)
               OR (? != '' AND LOWER(TRIM(f.name)) = LOWER(TRIM(?)))
             )
             ${groupId ? 'AND e.group_id = ?' : ''}
           ORDER BY e.expense_date ASC, e.rowid ASC`,
          groupId
            ? [amigoId, normPhone, normPhone, friendName, friendName, groupId]
            : [amigoId, normPhone, normPhone, friendName, friendName]
        );

        // Prioriza despesas não compensadas pelo netting bilateral
        for (const sr of selfRows) {
          if (saldoRestante <= 0.005) break;
          const totalPeople = Number(sr.part_count || 1) + 1;
          const partSum = Number(sr.part_sum || 0);
          const selfOwed =
            sr.self_amount_owed !== null && sr.self_amount_owed !== undefined && Number(sr.self_amount_owed) > 0
              ? Number(sr.self_amount_owed)
              : Math.abs(partSum - Number(sr.total_amount || 0)) <= 0.1 || partSum >= Number(sr.total_amount || 0) - 0.1
              ? 0
              : Number(sr.total_amount || 0) / totalPeople;
          const selfPaid = Number(sr.self_amount_paid || 0);
          const netInfo = nettingMap.get(sr.id);
          const faltaPagar = netInfo
            ? Number(netInfo.voceDeveRestante || 0)
            : Math.max(0, selfOwed - selfPaid);

          if (faltaPagar > 0.005) {
            const abater = Math.min(faltaPagar, saldoRestante);
            const novoPago = Number((selfPaid + abater).toFixed(2));
            if (receiptUrl) {
              const merged = mergeReceiptUrls(sr.self_receipt_url, receiptUrl);
              await runSQL(
                `UPDATE expenses SET self_amount_paid = ?, self_receipt_url = ? WHERE id = ?`,
                [novoPago, merged, sr.id],
                false
              );
            } else {
              await runSQL(
                `UPDATE expenses SET self_amount_paid = ? WHERE id = ?`,
                [novoPago, sr.id],
                false
              );
            }
            updatedAny = true;
            saldoRestante -= abater;
          }
        }

        // Caso sobre saldoRestante (ou não houvesse netting aplicável), abate nas demais
        if (saldoRestante > 0.005 && !updatedAny) {
          for (const sr of selfRows) {
            if (saldoRestante <= 0.005) break;
            const totalPeople = Number(sr.part_count || 1) + 1;
            const partSum = Number(sr.part_sum || 0);
            const selfOwed =
              sr.self_amount_owed !== null && sr.self_amount_owed !== undefined && Number(sr.self_amount_owed) > 0
                ? Number(sr.self_amount_owed)
                : Math.abs(partSum - Number(sr.total_amount || 0)) <= 0.1 || partSum >= Number(sr.total_amount || 0) - 0.1
                ? 0
                : Number(sr.total_amount || 0) / totalPeople;
            const selfPaid = Number(sr.self_amount_paid || 0);
            const faltaPagar = selfOwed - selfPaid;
            if (faltaPagar > 0.005) {
              const abater = Math.min(faltaPagar, saldoRestante);
              const novoPago = Number((selfPaid + abater).toFixed(2));
              if (receiptUrl) {
                const merged = mergeReceiptUrls(sr.self_receipt_url, receiptUrl);
                await runSQL(
                  `UPDATE expenses SET self_amount_paid = ?, self_receipt_url = ? WHERE id = ?`,
                  [novoPago, merged, sr.id],
                  false
                );
              } else {
                await runSQL(
                  `UPDATE expenses SET self_amount_paid = ? WHERE id = ?`,
                  [novoPago, sr.id],
                  false
                );
              }
              updatedAny = true;
              saldoRestante -= abater;
            }
          }
        }

        // Fallback: se enviou comprovante e todas já estavam quitadas, vincula ao racha mais recente
        if (receiptUrl && !updatedAny && selfRows.length > 0) {
          const latestRow = selfRows[selfRows.length - 1];
          const merged = mergeReceiptUrls(latestRow.self_receipt_url, receiptUrl);
          await runSQL(
            `UPDATE expenses SET self_receipt_url = ? WHERE id = ?`,
            [merged, latestRow.id],
            false
          );
        }
      } else {
        // O AMIGO ESTÁ PAGANDO VOCÊ:
        // Abate exclusivamente nas despesas em que Você pagou e o amigo devia
        const rows = await queryAll<{
          expense_id: string;
          friend_id: string;
          amount_owed: number;
          amount_paid: number;
          receipt_url?: string | null;
        }>(
          `SELECT ep.expense_id, ep.friend_id, ep.amount_owed, ep.amount_paid, ep.receipt_url
           FROM expense_participants ep
           JOIN expenses e ON e.id = ep.expense_id
           LEFT JOIN friends f ON f.id = ep.friend_id
           WHERE (
             ep.friend_id = ?
             OR (? != '' AND f.phone = ?)
             OR (? != '' AND LOWER(TRIM(f.name)) = LOWER(TRIM(?)))
           )
             AND COALESCE(ep.status, 'ACCEPTED') != 'REJECTED'
             AND COALESCE(e.self_status, 'ACCEPTED') != 'REJECTED'
             AND (e.paid_by_friend_id IS NULL OR e.paid_by_friend_id = '')
             ${groupId ? 'AND e.group_id = ?' : ''}
           ORDER BY e.expense_date ASC, e.rowid ASC`,
          groupId
            ? [amigoId, normPhone, normPhone, friendName, friendName, groupId]
            : [amigoId, normPhone, normPhone, friendName, friendName]
        );

        for (const r of rows) {
          if (saldoRestante <= 0.005) break;
          const netInfo = nettingMap.get(r.expense_id);
          const faltaPagar = netInfo
            ? Number(netInfo.pendenteRestante || 0)
            : Math.max(0, Number(r.amount_owed) - Number(r.amount_paid));
          if (faltaPagar > 0.005) {
            const abater = Math.min(faltaPagar, saldoRestante);
            const novoPago = Number((Number(r.amount_paid) + abater).toFixed(2));
            if (receiptUrl) {
              const merged = mergeReceiptUrls(r.receipt_url, receiptUrl);
              await runSQL(
                `UPDATE expense_participants SET amount_paid = ?, receipt_url = ? WHERE expense_id = ? AND friend_id = ?`,
                [novoPago, merged, r.expense_id, r.friend_id],
                false
              );
            } else {
              await runSQL(
                `UPDATE expense_participants SET amount_paid = ? WHERE expense_id = ? AND friend_id = ?`,
                [novoPago, r.expense_id, r.friend_id],
                false
              );
            }
            updatedAny = true;
            saldoRestante -= abater;
          }
        }

        if (saldoRestante > 0.005 && !updatedAny) {
          for (const r of rows) {
            if (saldoRestante <= 0.005) break;
            const faltaPagar = Number(r.amount_owed) - Number(r.amount_paid);
            if (faltaPagar > 0.005) {
              const abater = Math.min(faltaPagar, saldoRestante);
              const novoPago = Number((Number(r.amount_paid) + abater).toFixed(2));
              if (receiptUrl) {
                const merged = mergeReceiptUrls(r.receipt_url, receiptUrl);
                await runSQL(
                  `UPDATE expense_participants SET amount_paid = ?, receipt_url = ? WHERE expense_id = ? AND friend_id = ?`,
                  [novoPago, merged, r.expense_id, r.friend_id],
                  false
                );
              } else {
                await runSQL(
                  `UPDATE expense_participants SET amount_paid = ? WHERE expense_id = ? AND friend_id = ?`,
                  [novoPago, r.expense_id, r.friend_id],
                  false
                );
              }
              updatedAny = true;
              saldoRestante -= abater;
            }
          }
        }

        if (receiptUrl && !updatedAny && rows.length > 0) {
          const latestRow = rows[rows.length - 1];
          const merged = mergeReceiptUrls(latestRow.receipt_url, receiptUrl);
          await runSQL(
            `UPDATE expense_participants SET receipt_url = ? WHERE expense_id = ? AND friend_id = ?`,
            [merged, latestRow.expense_id, latestRow.friend_id],
            false
          );
        }
      }

      await flushSQLite();
      await enqueueSync('payment', 'register', amigoId, {
        debtorId: amigoId,
        amount: Number(valorPago),
        groupId,
        receiptUrl: receiptUrl || null,
        direction: effectiveDirection,
      });
      syncWithBackend(true).catch(() => {});
    },
  },

  // ==========================================
  // CONFIGURAÇÕES / PERFIL
  // ==========================================
  settings: {
    get: async () => {
      let row = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');

      // Se o utilizador estiver autenticado mas ainda não tiver o pix_key ou friend_code carregado no cache local, busca do servidor
      if (row && row.token && !isOfflineToken(row.token) && (!row.pix_key || !row.friend_code)) {
        try {
          const { data: me } = await api.get('/auth/me');
          if (me && me.id) {
            await runSQL(
              `UPDATE auth_session SET name = ?, email = ?, phone = ?, pix_key = ?, avatar_url = ?, friend_code = ?, auto_accept_expenses = ?, updated_at = ? WHERE id = 1`,
              [
                me.name || row.name || '',
                me.email || row.email || '',
                stripCountryCode(me.phone || row.phone || ''),
                me.pix_key || '',
                me.avatar_url !== undefined ? me.avatar_url || null : row.avatar_url || null,
                me.friend_code || row.friend_code || null,
                me.auto_accept_expenses !== undefined
                  ? me.auto_accept_expenses
                    ? 1
                    : 0
                  : row.auto_accept_expenses
                  ? 1
                  : 0,
                new Date().toISOString(),
              ]
            );
            row = await queryOne<any>('SELECT * FROM auth_session WHERE id = 1');
          }
        } catch {
          // ignore if offline
        }
      }

      if (row) {
        return {
          id: row.user_id,
          name: row.name || 'Usuário',
          nome: row.name || 'Usuário',
          email: row.email || '',
          phone: row.phone || '',
          telefone: row.phone || '',
          pix_key: row.pix_key || '',
          pix: row.pix_key || '',
          avatar_url: row.avatar_url || null,
          friend_code: row.friend_code || null,
          auto_accept_expenses: Boolean(row.auto_accept_expenses),
          notificacoes: true,
        };
      }
      return {
        name: 'Usuário',
        nome: 'Usuário',
        email: '',
        phone: '',
        telefone: '',
        pix_key: '',
        pix: '',
        avatar_url: null,
        friend_code: null,
        auto_accept_expenses: false,
        notificacoes: true,
      };
    },

    save: async (config: {
      nome?: string;
      name?: string;
      pix?: string;
      pix_key?: string;
      phone?: string;
      avatar_url?: string | null;
      auto_accept_expenses?: boolean;
    }) => {
      return dbService.auth.updateProfile({
        name: config.name ?? config.nome,
        pix_key: config.pix_key ?? config.pix,
        phone: config.phone,
        avatar_url: config.avatar_url,
        auto_accept_expenses: config.auto_accept_expenses,
      });
    },

    updateProfile: async (data: {
      name?: string;
      phone?: string;
      pix_key?: string;
      avatar_url?: string | null;
      auto_accept_expenses?: boolean;
    }) => {
      return dbService.auth.updateProfile(data);
    },

    updatePassword: async (data: { currentPassword: string; newPassword: string }) => {
      return dbService.auth.updatePassword(data);
    },

    clearAllData: async () => {
      await dbService.auth.logout();
    },
  },

  notifications: {
    list: async (): Promise<AppNotification[]> => {
      await pruneExpiredReadNotifications();
      const rows = await queryAll<any>('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 50');
      return rows.map((r) => {
        let parsedData = null;
        try {
          parsedData = r.data ? JSON.parse(r.data) : null;
        } catch {
          parsedData = null;
        }
        return {
          id: r.id,
          user_id: r.user_id,
          type: r.type,
          title: r.title,
          message: r.message,
          data: parsedData,
          read: Boolean(r.read),
          read_at: r.read_at || null,
          created_at: r.created_at,
        };
      });
    },
    getUnreadCount: async (): Promise<number> => {
      await pruneExpiredReadNotifications();
      const row = await queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM notifications WHERE read = 0');
      return Number(row?.cnt || 0);
    },
    markAsRead: async (id: string): Promise<void> => {
      const nowIso = new Date().toISOString();
      await runSQL(
        "UPDATE notifications SET read = 1, read_at = COALESCE(NULLIF(read_at, ''), ?) WHERE id = ?",
        [nowIso, id],
        true
      );
      api.patch(`/notifications/${id}/read`).catch(() => {});
    },
    markAsReadByExpenseId: async (expenseId: string): Promise<string[]> => {
      if (!expenseId) return [];
      try {
        const unread = await queryAll<{ id: string; data: string }>(
          'SELECT id, data FROM notifications WHERE read = 0'
        );
        const matchingIds: string[] = [];
        for (const row of unread) {
          if (!row.data) continue;
          try {
            const parsed = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
            if (parsed?.expenseId === expenseId || parsed?.expense_id === expenseId) {
              matchingIds.push(row.id);
            }
          } catch {}
        }

        if (matchingIds.length > 0) {
          const nowIso = new Date().toISOString();
          for (const id of matchingIds) {
            await runSQL(
              "UPDATE notifications SET read = 1, read_at = COALESCE(NULLIF(read_at, ''), ?) WHERE id = ?",
              [nowIso, id],
              false
            );
          }
          await flushSQLite();
          api.patch(`/notifications/read-expense/${expenseId}`).catch(() => {});
        }
        return matchingIds;
      } catch (err) {
        console.warn('Erro ao marcar notificações do racha como lidas:', err);
        return [];
      }
    },
    markAllAsRead: async (): Promise<void> => {
      const nowIso = new Date().toISOString();
      await runSQL(
        "UPDATE notifications SET read = 1, read_at = COALESCE(NULLIF(read_at, ''), ?) WHERE read = 0",
        [nowIso],
        true
      );
      api.patch('/notifications/read-all').catch(() => {});
    },
    delete: async (id: string): Promise<void> => {
      await runSQL('DELETE FROM notifications WHERE id = ?', [id], true);
      api.delete(`/notifications/${id}`).catch(() => {});
    },
  },
};
