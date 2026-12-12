const path = require('path');
const aadhaarKycService = require('../services/aadhaarKycService');
const customerService = require('../services/customerService');

async function listCustomers(req, res) {
  const data = await customerService.getCustomerList({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function getOwnProfile(req, res) {
  const data = await customerService.getCustomerOwnProfile({
    userId: req.auth.userId,
  });
  res.status(200).json(data);
}

async function getCustomerProfile(req, res) {
  const data = await customerService.getCustomerProfile({
    customerId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function createCustomer(req, res) {
  const data = await customerService.createCustomer({
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: `Customer "${data.customer.fullName}" (${data.customer.customerCode}) created successfully.`,
    ...data,
  });
}

async function updateCustomer(req, res) {
  const data = await customerService.updateCustomer({
    customerId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: `Customer "${data.customer.fullName}" updated successfully.`,
    ...data,
  });
}

async function updateCustomerStatus(req, res) {
  const data = await customerService.updateCustomerStatus({
    customerId: req.params.id,
    isActive: req.body?.isActive,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: `Customer "${data.customer.fullName}" ${
      data.customer.accountStatus === 'Active' ? 'activated' : 'deactivated'
    }.`,
    ...data,
  });
}

async function uploadKycDocument(req, res) {
  const data = await customerService.uploadKycDocument({
    customerId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json({
    message: 'KYC document uploaded and queued for verification.',
    ...data,
  });
}

async function viewKycDocumentFile(req, res) {
  const side = req.query?.side === 'back' ? 'back' : 'front';
  const doc = await customerService.getKycDocumentBinary({
    customerId: req.params.id,
    docId: req.params.docId,
    side,
    auth: req.auth,
  });

  const safeFilename = path.basename(doc.fileName).replace(/["\r\n]/g, '_');
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${safeFilename}"`
  );
  res.status(200).send(doc.buffer);
}

async function verifyKycDocument(req, res) {
  const data = await customerService.reviewKycDocument({
    customerId: req.params.id,
    docId: req.params.docId,
    action: 'verify',
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: 'KYC document approved successfully.',
    ...data,
  });
}

async function rejectKycDocument(req, res) {
  const data = await customerService.reviewKycDocument({
    customerId: req.params.id,
    docId: req.params.docId,
    action: 'reject',
    rejectionReason: req.body?.rejectionReason,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: 'KYC document marked as Rejected.',
    ...data,
  });
}

async function assignCollector(req, res) {
  const data = await customerService.assignCollector({
    customerId: req.params.id,
    collectorId: req.body?.collectorId,
    reason: req.body?.reason,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json({
    message: data.customer.assignedCollectorName
      ? `Assigned collector ${data.customer.assignedCollectorName}.`
      : 'Removed assigned collector.',
    ...data,
  });
}

async function submitAadhaarKyc(req, res) {
  const verificationId = await aadhaarKycService.submitAndVerifyAadhaarKyc({
    customerId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  const profile = await customerService.getCustomerProfile({
    customerId: req.params.id,
    auth: req.auth,
  });
  const latest = profile.aadhaarVerifications.find(
    (v) => Number(v.id) === Number(verificationId)
  );
  res.status(201).json({
    message: `Aadhaar KYC status: ${latest?.kycStatus || profile.customer.kycStatus}.`,
    verification: latest || null,
    ...profile,
  });
}

async function viewAadhaarKycFile(req, res) {
  const kind = ['aadhaar', 'photo', 'extracted_photo'].includes(req.query?.kind)
    ? req.query.kind
    : 'aadhaar';
  const doc = await aadhaarKycService.getAadhaarKycFileBinary({
    customerId: req.params.id,
    verificationId: req.params.verificationId,
    kind,
    auth: req.auth,
  });
  const safeFilename = path.basename(doc.fileName).replace(/["\r\n]/g, '_');
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
  res.status(200).send(doc.buffer);
}

async function reviewAadhaarKyc(req, res) {
  await aadhaarKycService.reviewAadhaarKycVerification({
    customerId: req.params.id,
    verificationId: req.params.verificationId,
    action: req.body?.action,
    documentsConfirmed: req.body?.documentsConfirmed === true,
    remarks: req.body?.remarks,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  const profile = await customerService.getCustomerProfile({
    customerId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json({
    message: `Aadhaar KYC status updated to ${profile.customer.kycStatus}.`,
    ...profile,
  });
}

async function purgeAadhaarKycDocuments(req, res) {
  await aadhaarKycService.purgeAadhaarKycDocuments({
    customerId: req.params.id,
    verificationId: req.params.verificationId,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  const profile = await customerService.getCustomerProfile({
    customerId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json({
    message: 'Sensitive Aadhaar KYC files permanently purged.',
    ...profile,
  });
}

module.exports = {
  listCustomers,
  getOwnProfile,
  getCustomerProfile,
  createCustomer,
  updateCustomer,
  updateCustomerStatus,
  uploadKycDocument,
  viewKycDocumentFile,
  verifyKycDocument,
  rejectKycDocument,
  assignCollector,
  submitAadhaarKyc,
  viewAadhaarKycFile,
  reviewAadhaarKyc,
  purgeAadhaarKycDocuments,
};
