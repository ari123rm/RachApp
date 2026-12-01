// src/services/sqlite.ts
import initSqlJs, { type Database } from 'sql.js';

const IDB_NAME = 'RachAppSQLiteDB';
const IDB_STORE = 'sqlite_store';
const IDB_KEY = 'rachapp.sqlite';

let dbInstance: Database | null = null;
let initPromise: Promise<Database> | null = null;

function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function loadBinaryFromIndexedDB(): Promise<Uint8Array | null> {
  try {
    const idb = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        idb.close();
        if (req.result instanceof Uint8Array) {
          resolve(req.result);
        } else if (req.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(req.result));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        idb.close();
        reject(req.error);
      };
    });
  } catch (err) {
    console.warn('Aviso ao ler binário SQLite:', err);
    return null;
  }
}

let flushTimeoutId: ReturnType<typeof setTimeout> | null = null;
let isFlushingNow = false;
let pendingFlushAfterCurrent = false;

async function flushSQLiteImmediate(): Promise<void> {
  if (!dbInstance) return;
  if (isFlushingNow) {
    pendingFlushAfterCurrent = true;
    return;
  }
  isFlushingNow = true;
  try {
    do {
      pendingFlushAfterCurrent = false;
      const binary = dbInstance.export();
      const idb = await openIndexedDB();
      await new Promise<void>((resolve, reject) => {
        const tx = idb.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        store.put(binary, IDB_KEY);
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          idb.close();
          reject(tx.error);
        };
      });
    } while (pendingFlushAfterCurrent);
  } catch (err) {
    console.warn('Erro ao persistir banco SQLite:', err);
  } finally {
    isFlushingNow = false;
  }
}

if (typeof window !== 'undefined') {
  const flushOnHide = () => {
    if (flushTimeoutId) {
      clearTimeout(flushTimeoutId);
      flushTimeoutId = null;
      flushSQLiteImmediate().catch(() => {});
    }
  };
  window.addEventListener('pagehide', flushOnHide);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushOnHide();
  });
}

export async function flushSQLite(immediate = false): Promise<void> {
  if (!dbInstance) return;
  if (immediate) {
    if (flushTimeoutId) {
      clearTimeout(flushTimeoutId);
      flushTimeoutId = null;
    }
    await flushSQLiteImmediate();
    return;
  }

  if (flushTimeoutId) {
    clearTimeout(flushTimeoutId);
  }
  flushTimeoutId = setTimeout(() => {
    flushTimeoutId = null;
    const runFlush = () => {
      flushSQLiteImmediate().catch(() => {});
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (window as any).requestIdleCallback(runFlush, { timeout: 1200 });
    } else {
      runFlush();
    }
  }, 550);
}

function createSchema(db: Database) {
  db.run(`
    CREATE TABLE IF NOT EXISTS auth_session (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      token TEXT,
      user_id TEXT,
      name TEXT,
      email TEXT,
      phone TEXT,
      pix_key TEXT,
      avatar_url TEXT,
      friend_code TEXT,
      auto_accept_expenses INTEGER DEFAULT 0,
      phone_verified INTEGER DEFAULT 0,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS friends (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      phone TEXT,
      pix_key TEXT,
      avatar_url TEXT,
      color TEXT NOT NULL,
      is_favorite INTEGER DEFAULT 0,
      has_account INTEGER DEFAULT 0,
      auto_accept_rule TEXT DEFAULT 'DEFAULT',
      synced INTEGER DEFAULT 0,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS groups_table (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      avatar_url TEXT,
      invite_code TEXT,
      created_by TEXT,
      created_at TEXT,
      synced INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS group_members (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      user_id TEXT,
      friend_id TEXT,
      synced INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      created_by_user_id TEXT,
      created_by_name TEXT,
      group_id TEXT,
      paid_by_friend_id TEXT,
      title TEXT NOT NULL,
      tag TEXT,
      total_amount REAL NOT NULL,
      self_amount_owed REAL DEFAULT 0,
      self_amount_paid REAL DEFAULT 0,
      self_receipt_url TEXT,
      self_status TEXT DEFAULT 'ACCEPTED',
      expense_date TEXT NOT NULL,
      synced INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS expense_participants (
      expense_id TEXT NOT NULL,
      friend_id TEXT NOT NULL,
      amount_owed REAL NOT NULL,
      amount_paid REAL DEFAULT 0,
      receipt_url TEXT,
      status TEXT DEFAULT 'ACCEPTED',
      PRIMARY KEY (expense_id, friend_id)
    );

    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      payload TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      data TEXT,
      read INTEGER DEFAULT 0,
      read_at TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Migrações incrementais para bancos SQLite locais já existentes
  try {
    db.run(`
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        data TEXT,
        read INTEGER DEFAULT 0,
        read_at TEXT,
        created_at TEXT NOT NULL
      )
    `);
  } catch {
    // Tabela já existe
  }
  try {
    db.run('ALTER TABLE expenses ADD COLUMN created_by_user_id TEXT');
  } catch {
    // Coluna já existe
  }
  try {
    db.run('ALTER TABLE expenses ADD COLUMN created_by_name TEXT');
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE expenses ADD COLUMN self_receipt_url TEXT');
  } catch {
    // Coluna já existe
  }

  try {
    db.run("ALTER TABLE expenses ADD COLUMN self_status TEXT DEFAULT 'ACCEPTED'");
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE expense_participants ADD COLUMN receipt_url TEXT');
  } catch {
    // Coluna já existe
  }

  try {
    db.run("ALTER TABLE expense_participants ADD COLUMN status TEXT DEFAULT 'ACCEPTED'");
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE notifications ADD COLUMN read_at TEXT');
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE friends ADD COLUMN has_account INTEGER DEFAULT 0');
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE auth_session ADD COLUMN avatar_url TEXT');
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE auth_session ADD COLUMN friend_code TEXT');
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE auth_session ADD COLUMN auto_accept_expenses INTEGER DEFAULT 0');
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE friends ADD COLUMN avatar_url TEXT');
  } catch {
    // Coluna já existe
  }

  try {
    db.run("ALTER TABLE friends ADD COLUMN auto_accept_rule TEXT DEFAULT 'DEFAULT'");
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE groups_table ADD COLUMN avatar_url TEXT');
  } catch {
    // Coluna já existe
  }

  try {
    db.run('ALTER TABLE groups_table ADD COLUMN invite_code TEXT');
  } catch {
    // Coluna já existe
  }

  // Índices para evitar full table scans nas consultas frequentes de rachas, grupos e amigos
  try {
    db.run(`
      CREATE INDEX IF NOT EXISTS idx_expenses_group_id ON expenses(group_id);
      CREATE INDEX IF NOT EXISTS idx_expenses_paid_by ON expenses(paid_by_friend_id);
      CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
      CREATE INDEX IF NOT EXISTS idx_ep_expense_id ON expense_participants(expense_id);
      CREATE INDEX IF NOT EXISTS idx_ep_friend_id ON expense_participants(friend_id);
      CREATE INDEX IF NOT EXISTS idx_gm_group_id ON group_members(group_id);
      CREATE INDEX IF NOT EXISTS idx_friends_phone ON friends(phone);
      CREATE INDEX IF NOT EXISTS idx_notif_read ON notifications(read);
    `);
  } catch {
    // Ignora caso algum índice não possa ser criado
  }
}

export async function getSQLiteDB(): Promise<Database> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const SQL = await initSqlJs({
      locateFile: () => '/sql-wasm.wasm',
    });

    const savedBytes = await loadBinaryFromIndexedDB();
    const db = savedBytes ? new SQL.Database(savedBytes) : new SQL.Database();

    createSchema(db);
    dbInstance = db;
    await flushSQLite();
    return db;
  })();

  return initPromise;
}

export async function runSQL(sql: string, params: any[] = [], shouldFlush = true): Promise<void> {
  const db = await getSQLiteDB();
  db.run(sql, params);
  if (shouldFlush) {
    await flushSQLite();
  }
}

export async function queryAll<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const db = await getSQLiteDB();
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as unknown as T);
  }
  stmt.free();
  return rows;
}

export async function queryOne<T = any>(sql: string, params: any[] = []): Promise<T | null> {
  const rows = await queryAll<T>(sql, params);
  return rows.length > 0 ? rows[0] : null;
}
