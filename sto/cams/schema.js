'use strict';
// STO cameras: tables (prefix sto_cams_). Video is not stored, only snapshots (jpg) and metadata.
module.exports = function migrate(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS sto_cams_cameras(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  name TEXT NOT NULL, post_id INTEGER, kind TEXT NOT NULL DEFAULT 'rtsp',   -- rtsp | onvif | hls | push | test
  url_enc TEXT DEFAULT '',            -- адрес источника (RTSP/HLS), зашифрован
  push_key_hash TEXT DEFAULT '',      -- для kind=push: sha256 ключа агента
  transcode INTEGER DEFAULT 1, active INTEGER DEFAULT 1, demo INTEGER DEFAULT 0,
  last_ok TEXT, last_error TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_cams_cameras_t ON sto_cams_cameras(tenant_id);
CREATE TABLE IF NOT EXISTS sto_cams_links(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, post_id INTEGER, camera_ids TEXT NOT NULL DEFAULT '[]',
  workorder_id TEXT DEFAULT '', client_name TEXT DEFAULT '', created_by INTEGER,
  expires_at INTEGER NOT NULL, revoked INTEGER DEFAULT 0, views INTEGER DEFAULT 0, last_view INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_cams_links_t ON sto_cams_links(tenant_id);
CREATE TABLE IF NOT EXISTS sto_cams_snaps(
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL, camera_id INTEGER NOT NULL,
  workorder_id TEXT DEFAULT '', reason TEXT DEFAULT '', file TEXT NOT NULL, size INTEGER DEFAULT 0,
  ts INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_sto_cams_snaps_t ON sto_cams_snaps(tenant_id, workorder_id);
`);
};
