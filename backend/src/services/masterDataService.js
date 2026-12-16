const { getCategoryConfig } = require('../config/masterDataCatalog');
const masterDataModel = require('../models/masterDataModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const { AppError } = require('../utils/validation');

async function getActorMasterDataPermissions(auth) {
  if (!auth) {
    return {
      canView: false,
      canCreate: false,
      canEdit: false,
      canToggleStatus: false,
      canManageRoles: false,
    };
  }
  if (auth.role === 'Admin') {
    return {
      canView: true,
      canCreate: true,
      canEdit: true,
      canToggleStatus: true,
      canManageRoles: true,
    };
  }
  if (auth.role === 'Customer') {
    return {
      canView: false,
      canCreate: false,
      canEdit: false,
      canToggleStatus: false,
      canManageRoles: false,
    };
  }
  const granted = new Set(await rolePermissionModel.getGrantedPermissionKeys(auth.role));
  return {
    canView: granted.has('master_data.view'),
    canCreate: granted.has('master_data.create'),
    canEdit: granted.has('master_data.edit'),
    canToggleStatus: granted.has('master_data.toggle_status'),
    canManageRoles: false,
  };
}

function requireCategory(categoryKey) {
  const config = getCategoryConfig(categoryKey);
  if (!config) {
    throw new AppError(`Unknown master data category: ${categoryKey}`, 404);
  }
  return config;
}

function parsePositiveId(rawId, label = 'Record ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function deriveCodeFromName(name) {
  const slug = String(name || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);

  if (slug.length >= 2) {
    return slug;
  }

  // Fallback for short/symbol names so auto-generated codes always satisfy length >= 2
  return (slug ? `${slug}_ITEM` : 'ITEM').slice(0, 50);
}

async function validateAndNormalizePayload(
  categoryConfig,
  payload,
  existing = null
) {
  const name = String(payload?.name || '').trim();
  if (!name) {
    throw new AppError(`${categoryConfig.singularLabel} name is required.`, 400);
  }
  if (name.length < 2 || name.length > 100) {
    throw new AppError(
      `${categoryConfig.singularLabel} name must be between 2 and 100 characters.`,
      400
    );
  }

  const rawCode =
    payload?.code !== undefined ? String(payload.code).trim() : '';
  let code;
  if (rawCode) {
    code = rawCode.toUpperCase();
  } else if (
    existing &&
    existing.name.toLowerCase() === name.toLowerCase() &&
    existing.code
  ) {
    // Preserve existing code when name is unchanged and no code was supplied
    code = existing.code;
  } else {
    code = deriveCodeFromName(name);
  }

  if (!/^[A-Z0-9_]{2,50}$/.test(code)) {
    throw new AppError(
      'Code must be 2–50 uppercase letters, numbers, or underscores.',
      400
    );
  }

  const description = String(payload?.description || '').trim();
  if (description.length > 255) {
    throw new AppError('Description cannot exceed 255 characters.', 400);
  }

  const normalized = { name, code, description };

  if (categoryConfig.key === 'repayment-frequencies') {
    if (payload?.intervalDays === undefined) {
      normalized.intervalDays = existing ? existing.intervalDays : null;
    } else if (payload.intervalDays === '' || payload.intervalDays === null) {
      normalized.intervalDays = null;
    } else {
      const days = Number(payload.intervalDays);
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        throw new AppError(
          'Interval days must be a whole number between 1 and 3650.',
          400
        );
      }
      normalized.intervalDays = days;
    }
  } else if (categoryConfig.key === 'document-types') {
    normalized.isMandatory =
      payload?.isMandatory !== undefined
        ? Boolean(payload.isMandatory)
        : Boolean(existing?.isMandatory);
  } else if (categoryConfig.key === 'loan-types') {
    const rawInterestId = payload?.defaultInterestTypeId;
    const rawFreqId = payload?.defaultRepaymentFrequencyId;

    if (rawInterestId === undefined) {
      normalized.defaultInterestTypeId = existing
        ? existing.defaultInterestTypeId
        : null;
    } else if (rawInterestId !== '' && rawInterestId !== null) {
      const interestId = parsePositiveId(rawInterestId, 'default interest type');
      const exists = await masterDataModel.referenceExists(
        'master_interest_types',
        interestId
      );
      if (!exists) {
        throw new AppError('Selected default interest type does not exist.', 400);
      }
      normalized.defaultInterestTypeId = interestId;
    } else {
      normalized.defaultInterestTypeId = null;
    }

    if (rawFreqId === undefined) {
      normalized.defaultRepaymentFrequencyId = existing
        ? existing.defaultRepaymentFrequencyId
        : null;
    } else if (rawFreqId !== '' && rawFreqId !== null) {
      const freqId = parsePositiveId(rawFreqId, 'default repayment frequency');
      const exists = await masterDataModel.referenceExists(
        'master_repayment_frequencies',
        freqId
      );
      if (!exists) {
        throw new AppError(
          'Selected default repayment frequency does not exist.',
          400
        );
      }
      normalized.defaultRepaymentFrequencyId = freqId;
    } else {
      normalized.defaultRepaymentFrequencyId = null;
    }
  }

  return normalized;
}

async function ensureNoDuplicate(categoryConfig, { name, code, excludeId = null }) {
  const duplicate = await masterDataModel.findDuplicate(categoryConfig, {
    name,
    code,
    excludeId,
  });
  if (!duplicate) return;

  if (duplicate.name.toLowerCase() === name.toLowerCase()) {
    throw new AppError(
      `A ${categoryConfig.singularLabel.toLowerCase()} named "${name}" already exists.`,
      409
    );
  }
  throw new AppError(
    `A ${categoryConfig.singularLabel.toLowerCase()} with an equivalent code ("${code}") already exists.`,
    409
  );
}

async function getCategories() {
  return masterDataModel.getCategorySummaries();
}

async function listCategoryRecords(categoryKey, query = {}, auth = null) {
  const config = requireCategory(categoryKey);
  const [result, actorPermissions] = await Promise.all([
    masterDataModel.listRecords(config, {
      search: query.search || '',
      status: query.status || 'all',
      page: query.page || 1,
      limit: query.limit || 25,
      sortBy: query.sortBy || 'name',
      sortOrder: query.sortOrder || 'asc',
    }),
    getActorMasterDataPermissions(auth),
  ]);

  return {
    category: {
      key: config.key,
      label: config.label,
      singularLabel: config.singularLabel,
      description: config.description,
    },
    actorPermissions,
    ...result,
  };
}

async function createCategoryRecord(categoryKey, payload, actorId) {
  const config = requireCategory(categoryKey);
  const normalized = await validateAndNormalizePayload(config, payload);
  await ensureNoDuplicate(config, normalized);

  try {
    const newId = await masterDataModel.createRecord(config, {
      ...normalized,
      actorId,
    });
    return masterDataModel.findById(config, newId);
  } catch (error) {
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError(
        `A ${config.singularLabel.toLowerCase()} with this name already exists.`,
        409
      );
    }
    throw error;
  }
}

async function updateCategoryRecord(categoryKey, rawId, payload, actorId) {
  const config = requireCategory(categoryKey);
  const id = parsePositiveId(rawId);

  const existing = await masterDataModel.findById(config, id);
  if (!existing) {
    throw new AppError(`${config.singularLabel} record not found.`, 404);
  }

  const normalized = await validateAndNormalizePayload(
    config,
    payload,
    existing
  );
  await ensureNoDuplicate(config, { ...normalized, excludeId: id });

  try {
    await masterDataModel.updateRecord(config, id, {
      ...normalized,
      actorId,
    });
    return masterDataModel.findById(config, id);
  } catch (error) {
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError(
        `A ${config.singularLabel.toLowerCase()} with this name already exists.`,
        409
      );
    }
    throw error;
  }
}

async function toggleCategoryRecordStatus(categoryKey, rawId, payload, actorId) {
  const config = requireCategory(categoryKey);
  const id = parsePositiveId(rawId);

  if (typeof payload?.isActive !== 'boolean') {
    throw new AppError('isActive must be a boolean value.', 400);
  }

  const existing = await masterDataModel.findById(config, id);
  if (!existing) {
    throw new AppError(`${config.singularLabel} record not found.`, 404);
  }

  await masterDataModel.updateStatus(config, id, {
    isActive: payload.isActive,
    actorId,
  });

  return masterDataModel.findById(config, id);
}

module.exports = {
  getCategories,
  getActorMasterDataPermissions,
  listCategoryRecords,
  createCategoryRecord,
  updateCategoryRecord,
  toggleCategoryRecordStatus,
};
