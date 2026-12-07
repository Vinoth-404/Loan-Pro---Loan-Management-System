const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('./validation');

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const ALLOWED_MIME_TYPES = {
  'image/jpeg': { ext: '.jpg', label: 'JPEG image' },
  'image/png': { ext: '.png', label: 'PNG image' },
  'image/webp': { ext: '.webp', label: 'WEBP image' },
  'application/pdf': { ext: '.pdf', label: 'PDF document' },
};

function matchesMagicBytes(mimeType, buffer) {
  if (!buffer || buffer.length < 4) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  if (mimeType === 'application/pdf') {
    return buffer.toString('ascii', 0, 4) === '%PDF';
  }
  return false;
}

function parseValidatedUpload(rawFile, label = 'Document') {
  if (!rawFile || typeof rawFile !== 'object') {
    throw new AppError(`${label} payload is invalid.`, 400);
  }

  const fileName = String(rawFile.fileName || '')
    .trim()
    .slice(0, 255);
  const dataUrl = String(rawFile.dataUrl || '').trim();
  if (!fileName || !dataUrl) {
    throw new AppError(`${label} filename and content are required.`, 400);
  }

  const match = dataUrl.match(
    /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/
  );
  if (!match) {
    throw new AppError(
      `${label} must be a valid PDF, JPG, PNG, or WEBP file.`,
      400
    );
  }

  const mimeType = match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_UPLOAD_BYTES) {
    throw new AppError(
      `${label} size must be greater than 0 and at most 5 MB.`,
      400
    );
  }

  if (!matchesMagicBytes(mimeType, buffer)) {
    throw new AppError(
      `${label} file contents do not match the declared file type.`,
      400
    );
  }

  return {
    fileName: path.basename(fileName),
    mimeType,
    fileSize: buffer.length,
    buffer,
  };
}

async function savePrivateFile(storageRoot, entityId, parsedFile) {
  const mimeMeta = ALLOWED_MIME_TYPES[parsedFile.mimeType];
  const folderName = String(entityId);
  const storageKey = path.posix.join(
    folderName,
    `${crypto.randomUUID()}${mimeMeta.ext}`
  );
  const diskPath = path.resolve(storageRoot, storageKey);
  if (!diskPath.startsWith(storageRoot + path.sep)) {
    throw new AppError('Invalid file storage path.', 400);
  }
  await fs.mkdir(path.dirname(diskPath), { recursive: true });
  await fs.writeFile(diskPath, parsedFile.buffer);
  return {
    storageKey,
    diskPath,
    fileName: parsedFile.fileName,
    mimeType: parsedFile.mimeType,
    fileSize: parsedFile.fileSize,
  };
}

async function readPrivateFile(storageRoot, storageKey) {
  const normalizedRoot = path.resolve(storageRoot);
  const fullPath = path.resolve(normalizedRoot, String(storageKey || ''));
  if (!fullPath.startsWith(normalizedRoot + path.sep)) {
    throw new AppError('Invalid storage path.', 400);
  }
  return fs.readFile(fullPath);
}

async function deletePrivateFileQuietly(storageRoot, storageKey) {
  if (!storageKey) return;
  try {
    const normalizedRoot = path.resolve(storageRoot);
    const fullPath = path.resolve(normalizedRoot, String(storageKey));
    if (fullPath.startsWith(normalizedRoot + path.sep)) {
      await fs.unlink(fullPath);
    }
  } catch {
    // Ignore missing files during rollback/cleanup
  }
}

module.exports = {
  MAX_UPLOAD_BYTES,
  parseValidatedUpload,
  savePrivateFile,
  readPrivateFile,
  deletePrivateFileQuietly,
};
