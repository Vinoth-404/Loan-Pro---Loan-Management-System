const path = require('path');
const loanService = require('../services/loanService');

async function withActorPermissions(payload, auth) {
  const actorPermissions = await loanService.getActorLoanPermissions(auth);
  return {
    ...payload,
    actorPermissions,
  };
}

async function getMeta(_req, res) {
  const data = await loanService.getLoanMeta();
  res.status(200).json(data);
}

async function searchCustomers(req, res) {
  const data = await loanService.searchLoanCustomers({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(data);
}

async function previewSchedule(req, res) {
  const data = await loanService.previewRepaymentSchedule(req.body);
  res.status(200).json(data);
}

async function listLoans(req, res) {
  const data = await loanService.getLoanList({
    query: req.query,
    auth: req.auth,
  });
  res.status(200).json(await withActorPermissions(data, req.auth));
}

async function getLoanDetails(req, res) {
  const data = await loanService.getLoanDetails({
    loanId: req.params.id,
    auth: req.auth,
  });
  res.status(200).json(await withActorPermissions(data, req.auth));
}

async function createLoan(req, res) {
  const data = await loanService.createLoan({
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" created successfully (${data.loan.status}).`,
        ...data,
      },
      req.auth
    )
  );
}

async function updateLoanDraft(req, res) {
  const data = await loanService.updateLoanDraft({
    loanId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" updated successfully.`,
        ...data,
      },
      req.auth
    )
  );
}

async function submitLoan(req, res) {
  const data = await loanService.submitLoan({
    loanId: req.params.id,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" submitted for approval.`,
        ...data,
      },
      req.auth
    )
  );
}

async function approveLoan(req, res) {
  const data = await loanService.approveLoan({
    loanId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" approved.`,
        ...data,
      },
      req.auth
    )
  );
}

async function rejectLoan(req, res) {
  const data = await loanService.rejectLoan({
    loanId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" rejected.`,
        ...data,
      },
      req.auth
    )
  );
}

async function cancelLoan(req, res) {
  const data = await loanService.cancelLoan({
    loanId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" cancelled.`,
        ...data,
      },
      req.auth
    )
  );
}

async function moveToDisbursementPending(req, res) {
  const data = await loanService.moveToDisbursementPending({
    loanId: req.params.id,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" moved to Disbursement Pending.`,
        ...data,
      },
      req.auth
    )
  );
}

async function disburseLoan(req, res) {
  const data = await loanService.disburseLoan({
    loanId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" disbursed successfully.`,
        ...data,
      },
      req.auth
    )
  );
}

async function activateLoan(req, res) {
  const data = await loanService.activateLoan({
    loanId: req.params.id,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Loan "${data.loan.loanCode}" activated.`,
        ...data,
      },
      req.auth
    )
  );
}

async function addCollateral(req, res) {
  const data = await loanService.addCollateral({
    loanId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(201).json(
    await withActorPermissions(
      {
        message: 'Collateral added successfully.',
        ...data,
      },
      req.auth
    )
  );
}

async function verifyCollateral(req, res) {
  const data = await loanService.verifyCollateral({
    loanId: req.params.id,
    collateralId: req.params.collateralId,
    verificationStatus: req.body?.verificationStatus,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Collateral updated to ${req.body?.verificationStatus}.`,
        ...data,
      },
      req.auth
    )
  );
}

async function viewCollateralFile(req, res) {
  const doc = await loanService.getCollateralFileBinary({
    loanId: req.params.id,
    collateralId: req.params.collateralId,
    auth: req.auth,
  });
  const safeName = path.basename(doc.fileName).replace(/["\r\n]/g, '_');
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.status(200).send(doc.buffer);
}

async function viewDisbursementProof(req, res) {
  const doc = await loanService.getDisbursementProofBinary({
    loanId: req.params.id,
    auth: req.auth,
  });
  const safeName = path.basename(doc.fileName).replace(/["\r\n]/g, '_');
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.status(200).send(doc.buffer);
}

async function applyCorrection(req, res) {
  const data = await loanService.applyAuthorizedCorrection({
    loanId: req.params.id,
    payload: req.body,
    auth: req.auth,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  });
  res.status(200).json(
    await withActorPermissions(
      {
        message: `Authorized correction logged for "${data.loan.loanCode}".`,
        ...data,
      },
      req.auth
    )
  );
}

module.exports = {
  getMeta,
  searchCustomers,
  previewSchedule,
  listLoans,
  getLoanDetails,
  createLoan,
  updateLoanDraft,
  submitLoan,
  approveLoan,
  rejectLoan,
  cancelLoan,
  moveToDisbursementPending,
  disburseLoan,
  activateLoan,
  addCollateral,
  verifyCollateral,
  viewCollateralFile,
  viewDisbursementProof,
  applyCorrection,
};
