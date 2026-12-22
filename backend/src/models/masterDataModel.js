const { pool } = require('../config/db');
const { MASTER_DATA_CATEGORY_LIST } = require('../config/masterDataCatalog');
const { buildCompanyWhereClause, normalizeCompanyId } = require('../utils/tenantScope');

const SORT_COLUMN_MAP = {
  name: 't.name',
  code: 't.code',
  is_active: 't.is_active',
  created_at: 't.created_at',
  updated_at: 't.updated_at',
};

function buildSelectParts(categoryKey, table) {
  let extraCols = '';
  let extraJoins = '';

  if (categoryKey === 'loan-types') {
    extraCols = `,
      t.default_interest_type_id,
      t.default_repayment_frequency_id,
      it.name AS default_interest_type_name,
      rf.name AS default_repayment_frequency_name`;
    extraJoins = `
      LEFT JOIN master_interest_types it ON t.default_interest_type_id = it.id
      LEFT JOIN master_repayment_frequencies rf ON t.default_repayment_frequency_id = rf.id`;
  } else if (categoryKey === 'repayment-frequencies') {
    extraCols = `, t.interval_days`;
  } else if (categoryKey === 'document-types') {
    extraCols = `, t.is_mandatory`;
  }

  return {
    selectSql: `
      SELECT
        t.id,
        t.name,
        t.code,
        t.description,
        t.is_active,
        t.created_by,
        t.updated_by,
        t.created_at,
        t.updated_at,
        cu.full_name AS created_by_name,
        cu.username AS created_by_username,
        uu.full_name AS updated_by_name,
        uu.username AS updated_by_username
        ${extraCols}
      FROM \`${table}\` t
      LEFT JOIN users cu ON t.created_by = cu.id
      LEFT JOIN users uu ON t.updated_by = uu.id
      ${extraJoins}
    `,
    fromSql: `FROM \`${table}\` t`,
  };
}

function mapRow(categoryKey, row) {
  const mapped = {
    id: row.id,
    name: row.name,
    code: row.code,
    description: row.description || '',
    isActive: Boolean(row.is_active),
    createdBy: row.created_by
      ? {
          id: row.created_by,
          fullName: row.created_by_name || '',
          username: row.created_by_username || '',
        }
      : null,
    updatedBy: row.updated_by
      ? {
          id: row.updated_by,
          fullName: row.updated_by_name || '',
          username: row.updated_by_username || '',
        }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  if (categoryKey === 'loan-types') {
    mapped.defaultInterestTypeId = row.default_interest_type_id || null;
    mapped.defaultInterestTypeName = row.default_interest_type_name || null;
    mapped.defaultRepaymentFrequencyId =
      row.default_repayment_frequency_id || null;
    mapped.defaultRepaymentFrequencyName =
      row.default_repayment_frequency_name || null;
  } else if (categoryKey === 'repayment-frequencies') {
    mapped.intervalDays =
      row.interval_days !== null && row.interval_days !== undefined
        ? Number(row.interval_days)
        : null;
  } else if (categoryKey === 'document-types') {
    mapped.isMandatory = Boolean(row.is_mandatory);
  }

  return mapped;
}

async function getCategorySummaries(companyId = null) {
  const scope = buildCompanyWhereClause('company_id', companyId);
  const queries = MASTER_DATA_CATEGORY_LIST.map(async (cat) => {
    const [rows] = await pool.query(
      `SELECT
         COUNT(*) AS totalCount,
         COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS activeCount
       FROM \`${cat.table}\`
       WHERE ${scope.clause}`,
      scope.params
    );
    return {
      key: cat.key,
      label: cat.label,
      singularLabel: cat.singularLabel,
      description: cat.description,
      totalCount: Number(rows[0]?.totalCount || 0),
      activeCount: Number(rows[0]?.activeCount || 0),
    };
  });

  return Promise.all(queries);
}

async function listRecords(
  categoryConfig,
  { search = '', status = 'all', page = 1, limit = 25, sortBy = 'name', sortOrder = 'asc', companyId = null }
) {
  const { selectSql, fromSql } = buildSelectParts(
    categoryConfig.key,
    categoryConfig.table
  );

  const scope = buildCompanyWhereClause('t.company_id', companyId);
  const conditions = [scope.clause];
  const params = [...scope.params];

  if (status === 'active') {
    conditions.push('t.is_active = 1');
  } else if (status === 'inactive') {
    conditions.push('t.is_active = 0');
  }

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const likePattern = `%${trimmedSearch}%`;
    conditions.push(
      `(t.name LIKE ? OR t.code LIKE ? OR COALESCE(t.description, '') LIKE ?)`
    );
    params.push(likePattern, likePattern, likePattern);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const sortCol = SORT_COLUMN_MAP[sortBy] || 't.name';
  const sortDir = String(sortOrder).toLowerCase() === 'desc' ? 'DESC' : 'ASC';

  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const [countRes, rowsRes] = await Promise.all([
    pool.query(
      `SELECT COUNT(*) AS total ${fromSql} ${whereClause}`,
      params
    ),
    pool.query(
      `${selectSql}
       ${whereClause}
       ORDER BY ${sortCol} ${sortDir}, t.id ASC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, offset]
    ),
  ]);

  const countRow = countRes[0]?.[0];
  const rows = rowsRes[0] || [];
  const total = Number(countRow?.total || 0);

  return {
    items: rows.map((row) => mapRow(categoryConfig.key, row)),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function findById(categoryConfig, id, companyId = undefined) {
  const { selectSql } = buildSelectParts(
    categoryConfig.key,
    categoryConfig.table
  );
  const params = [id];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('t.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await pool.query(
    `${selectSql} WHERE t.id = ?${companyClause} LIMIT 1`,
    params
  );
  return rows[0] ? mapRow(categoryConfig.key, rows[0]) : null;
}

async function findDuplicate(categoryConfig, { name, code, excludeId = null, companyId = null }) {
  const scope = buildCompanyWhereClause('company_id', companyId);
  const params = [...scope.params, name, code];
  let excludeClause = '';
  if (excludeId !== null && excludeId !== undefined) {
    excludeClause = 'AND id <> ?';
    params.push(excludeId);
  }

  const [rows] = await pool.query(
    `SELECT id, name, code
     FROM \`${categoryConfig.table}\`
     WHERE ${scope.clause} AND (name = ? OR code = ?) ${excludeClause}
     LIMIT 1`,
    params
  );
  return rows[0] || null;
}

async function referenceExists(tableName, id, companyId = undefined) {
  const params = [id];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await pool.query(
    `SELECT id FROM \`${tableName}\` WHERE id = ?${companyClause} LIMIT 1`,
    params
  );
  return rows.length > 0;
}

async function createRecord(categoryConfig, data) {
  const columns = ['company_id', 'name', 'code', 'description', 'is_active', 'created_by', 'updated_by'];
  const values = [
    normalizeCompanyId(data.companyId),
    data.name,
    data.code,
    data.description || null,
    1,
    data.actorId,
    data.actorId,
  ];

  if (categoryConfig.key === 'loan-types') {
    columns.push('default_interest_type_id', 'default_repayment_frequency_id');
    values.push(
      data.defaultInterestTypeId || null,
      data.defaultRepaymentFrequencyId || null
    );
  } else if (categoryConfig.key === 'repayment-frequencies') {
    columns.push('interval_days');
    values.push(data.intervalDays ?? null);
  } else if (categoryConfig.key === 'document-types') {
    columns.push('is_mandatory');
    values.push(data.isMandatory ? 1 : 0);
  }

  const placeholders = columns.map(() => '?').join(', ');
  const [result] = await pool.query(
    `INSERT INTO \`${categoryConfig.table}\` (${columns.join(', ')})
     VALUES (${placeholders})`,
    values
  );
  return result.insertId;
}

async function updateRecord(categoryConfig, id, data) {
  const assignments = [
    'name = ?',
    'code = ?',
    'description = ?',
    'updated_by = ?',
  ];
  const values = [data.name, data.code, data.description || null, data.actorId];

  if (categoryConfig.key === 'loan-types') {
    assignments.push(
      'default_interest_type_id = ?',
      'default_repayment_frequency_id = ?'
    );
    values.push(
      data.defaultInterestTypeId || null,
      data.defaultRepaymentFrequencyId || null
    );
  } else if (categoryConfig.key === 'repayment-frequencies') {
    assignments.push('interval_days = ?');
    values.push(data.intervalDays ?? null);
  } else if (categoryConfig.key === 'document-types') {
    assignments.push('is_mandatory = ?');
    values.push(data.isMandatory ? 1 : 0);
  }

  const scope = data.companyId !== undefined ? buildCompanyWhereClause('company_id', data.companyId) : null;
  const companyClause = scope ? ` AND ${scope.clause}` : '';
  values.push(id, ...(scope ? scope.params : []));
  const [result] = await pool.query(
    `UPDATE \`${categoryConfig.table}\`
     SET ${assignments.join(', ')}
     WHERE id = ?${companyClause}`,
    values
  );
  return result.affectedRows;
}

async function updateStatus(categoryConfig, id, { isActive, actorId, companyId = undefined }) {
  const scope = companyId !== undefined ? buildCompanyWhereClause('company_id', companyId) : null;
  const companyClause = scope ? ` AND ${scope.clause}` : '';
  const [result] = await pool.query(
    `UPDATE \`${categoryConfig.table}\`
     SET is_active = ?, updated_by = ?
     WHERE id = ?${companyClause}`,
    [isActive ? 1 : 0, actorId, id, ...(scope ? scope.params : [])]
  );
  return result.affectedRows;
}

module.exports = {
  getCategorySummaries,
  listRecords,
  findById,
  findDuplicate,
  referenceExists,
  createRecord,
  updateRecord,
  updateStatus,
};
