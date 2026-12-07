const { pool } = require('../config/db');

async function createRefreshToken(
  { userId, tokenHash, expiresAt, userAgent, ipAddress },
  conn = pool
) {
  const [result] = await conn.query(
    `INSERT INTO refresh_tokens (
      user_id, token_hash, expires_at, user_agent, ip_address
    ) VALUES (?, ?, ?, ?, ?)`,
    [userId, tokenHash, expiresAt, userAgent || null, ipAddress || null]
  );
  return result.insertId;
}

async function findRefreshTokenByHash(
  tokenHash,
  conn = pool,
  { forUpdate = false } = {}
) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT id, user_id, expires_at, revoked_at
     FROM refresh_tokens
     WHERE token_hash = ?
     LIMIT 1${lockClause}`,
    [tokenHash]
  );
  return rows[0] || null;
}

async function revokeRefreshTokenByHash(tokenHash, conn = pool) {
  await conn.query(
    `UPDATE refresh_tokens
     SET revoked_at = NOW()
     WHERE token_hash = ? AND revoked_at IS NULL`,
    [tokenHash]
  );
}

async function revokeAllUserRefreshTokens(userId, conn = pool) {
  await conn.query(
    `UPDATE refresh_tokens
     SET revoked_at = NOW()
     WHERE user_id = ? AND revoked_at IS NULL`,
    [userId]
  );
}

module.exports = {
  createRefreshToken,
  findRefreshTokenByHash,
  revokeRefreshTokenByHash,
  revokeAllUserRefreshTokens,
};
