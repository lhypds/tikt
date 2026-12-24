import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const databasePath = path.resolve(__dirname, "..", "db.sqlite");

export const db = new DatabaseSync(databasePath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    birthdate TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS knots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    time TEXT NOT NULL,
    intensity INTEGER NOT NULL CHECK (intensity BETWEEN 1 AND 10),
    name TEXT NOT NULL,
    latitude REAL,
    longitude REAL,
    accuracy REAL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS knots_user_time_idx ON knots(user_id, time DESC);
  CREATE INDEX IF NOT EXISTS knots_user_name_idx ON knots(user_id, name);

  CREATE TABLE IF NOT EXISTS knot_names (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(user_id, name)
  );

  INSERT OR IGNORE INTO knot_names (user_id, name)
  SELECT DISTINCT user_id, name FROM knots;
`);

// One-time migrations: drop legacy age/email columns, add birthdate.
const userColumns = db.prepare("SELECT name FROM pragma_table_info('users')").all().map((column) => column.name);
if (userColumns.includes("age") || userColumns.includes("email")) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN;
    CREATE TABLE users_migrated (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      birthdate TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    INSERT INTO users_migrated (id, username, created_at)
    SELECT id, username, created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_migrated RENAME TO users;
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
} else if (!userColumns.includes("birthdate")) {
  db.exec("ALTER TABLE users ADD COLUMN birthdate TEXT");
}

// Knots recorded before the location switch existed simply have no coordinates.
const knotColumns = db.prepare("SELECT name FROM pragma_table_info('knots')").all().map((column) => column.name);
for (const column of ["latitude", "longitude", "accuracy"]) {
  if (!knotColumns.includes(column)) db.exec(`ALTER TABLE knots ADD COLUMN ${column} REAL`);
}

function withTransaction(run) {
  db.exec("BEGIN");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const selectUserByName = db.prepare(`
  SELECT id, username, birthdate, created_at AS createdAt
  FROM users
  WHERE username = ?
`);

const insertUser = db.prepare(`
  INSERT INTO users (username, birthdate)
  VALUES (?, ?)
`);

const insertKnot = db.prepare(`
  INSERT INTO knots (user_id, time, intensity, name, latitude, longitude, accuracy)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);

const selectKnotById = db.prepare(`
  SELECT id, time, intensity, name, latitude, longitude, accuracy
  FROM knots
  WHERE id = ? AND user_id = ?
`);

const selectKnots = db.prepare(`
  SELECT id, time, intensity, name, latitude, longitude, accuracy
  FROM knots
  WHERE user_id = ?
  ORDER BY time DESC, id DESC
  LIMIT ?
`);

const selectNames = db.prepare(`
  SELECT kn.id, kn.name, COUNT(k.id) AS count, MAX(k.time) AS lastUsed
  FROM knot_names kn
  LEFT JOIN knots k ON k.user_id = kn.user_id AND k.name = kn.name
  WHERE kn.user_id = ?
  GROUP BY kn.id
  ORDER BY COUNT(k.id) DESC, COALESCE(MAX(k.time), kn.created_at) DESC
  LIMIT ?
`);

const selectKnotsByName = db.prepare(`
  SELECT id, time, intensity, name, latitude, longitude, accuracy
  FROM knots
  WHERE user_id = ? AND name = ?
  ORDER BY time DESC, id DESC
`);

const deleteKnotById = db.prepare(`
  DELETE FROM knots
  WHERE id = ? AND user_id = ?
`);

const updateKnotTimeById = db.prepare(`
  UPDATE knots
  SET time = ?
  WHERE id = ? AND user_id = ?
`);

const insertKnotName = db.prepare(`
  INSERT OR IGNORE INTO knot_names (user_id, name)
  VALUES (?, ?)
`);

const selectKnotNameById = db.prepare(`
  SELECT kn.id, kn.name, COUNT(k.id) AS count, MAX(k.time) AS lastUsed
  FROM knot_names kn
  LEFT JOIN knots k ON k.user_id = kn.user_id AND k.name = kn.name
  WHERE kn.id = ? AND kn.user_id = ?
  GROUP BY kn.id
`);

const selectPlainKnotNameById = db.prepare(`
  SELECT id, name
  FROM knot_names
  WHERE id = ? AND user_id = ?
`);

const selectKnotNameByName = db.prepare(`
  SELECT id, name
  FROM knot_names
  WHERE user_id = ? AND name = ?
`);

const updateKnotNameById = db.prepare(`
  UPDATE knot_names
  SET name = ?
  WHERE id = ? AND user_id = ?
`);

const updateKnotsName = db.prepare(`
  UPDATE knots
  SET name = ?
  WHERE user_id = ? AND name = ?
`);

const deleteKnotNameById = db.prepare(`
  DELETE FROM knot_names
  WHERE id = ? AND user_id = ?
`);

const deleteKnotsByName = db.prepare(`
  DELETE FROM knots
  WHERE user_id = ? AND name = ?
`);

export function getUser(username) {
  return selectUserByName.get(username) ?? null;
}

export function createUser({ username, birthdate }) {
  insertUser.run(username, birthdate);
  return getUser(username);
}

export function createKnot(userId, { time, intensity, name, latitude, longitude, accuracy }) {
  insertKnotName.run(userId, name);
  const result = insertKnot.run(
    userId,
    time,
    intensity,
    name,
    latitude ?? null,
    longitude ?? null,
    accuracy ?? null,
  );
  return selectKnotById.get(Number(result.lastInsertRowid), userId);
}

export function getKnots(userId, limit = 100) {
  return selectKnots.all(userId, limit);
}

export function getKnotNames(userId, limit = 8) {
  return selectNames.all(userId, limit);
}

export function deleteKnot(userId, knotId) {
  return deleteKnotById.run(knotId, userId).changes > 0;
}

export function updateKnotTime(userId, knotId, time) {
  if (updateKnotTimeById.run(time, knotId, userId).changes === 0) return null;
  return selectKnotById.get(knotId, userId);
}

export function getKnotNameStats(userId, nameId) {
  const name = selectKnotNameById.get(nameId, userId);
  if (!name) return null;
  const knots = selectKnotsByName.all(userId, name.name);
  return { name, knots };
}

export function createKnotName(userId, name) {
  const result = insertKnotName.run(userId, name);
  if (result.changes === 0) return null;
  return selectKnotNameById.get(Number(result.lastInsertRowid), userId);
}

export function renameKnotName(userId, nameId, newName) {
  const existing = selectPlainKnotNameById.get(nameId, userId);
  if (!existing) return { error: "NOT_FOUND" };
  if (existing.name !== newName) {
    if (selectKnotNameByName.get(userId, newName)) return { error: "CONFLICT" };
    withTransaction(() => {
      updateKnotNameById.run(newName, nameId, userId);
      updateKnotsName.run(newName, userId, existing.name);
    });
  }
  return { name: selectKnotNameById.get(nameId, userId) };
}

export function deleteKnotName(userId, nameId) {
  const existing = selectPlainKnotNameById.get(nameId, userId);
  if (!existing) return false;
  withTransaction(() => {
    deleteKnotsByName.run(userId, existing.name);
    deleteKnotNameById.run(nameId, userId);
  });
  return true;
}
