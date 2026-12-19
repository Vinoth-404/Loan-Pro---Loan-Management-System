const { AppError } = require('./validation');

function normalizeCompanyId(rawCompanyId) {
  if (rawCompanyId === undefined || rawCompanyId === null || rawCompanyId === '') {
    return null;
  }
  const num = Number(rawCompanyId);
  if (!Number.isInteger(num) || num <= 0) {
    return null;
  }
  return num;
}

function requireCompanyId(auth, { allowNull = false } = {}) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }
  const companyId = normalizeCompanyId(auth.companyId);
  if (companyId) {
    return companyId;
  }
  if (allowNull && auth.companyId === null) {
    return null;
  }
  throw new AppError('Company tenant context is required.', 403);
}

function buildCompanyWhereClause(columnExpr, companyId) {
  const normalized = normalizeCompanyId(companyId);
  if (normalized === null) {
    return { clause: `${columnExpr} IS NULL`, params: [] };
  }
  return { clause: `${columnExpr} = ?`, params: [normalized] };
}

function assertSameCompany(
  entityCompanyId,
  actorCompanyId,
  message = 'Access denied across company boundaries.'
) {
  const entityCid = normalizeCompanyId(entityCompanyId);
  const actorCid = normalizeCompanyId(actorCompanyId);
  if (entityCid !== actorCid) {
    throw new AppError(message, 403);
  }
}

module.exports = {
  normalizeCompanyId,
  requireCompanyId,
  buildCompanyWhereClause,
  assertSameCompany,
};
