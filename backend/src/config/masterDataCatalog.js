const MASTER_DATA_CATEGORIES = {
  'loan-types': {
    key: 'loan-types',
    label: 'Loan Types',
    singularLabel: 'Loan Type',
    table: 'master_loan_types',
    description: 'Configure loan product categories and optional default terms.',
    extraFields: ['defaultInterestTypeId', 'defaultRepaymentFrequencyId'],
  },
  'interest-types': {
    key: 'interest-types',
    label: 'Interest Types',
    singularLabel: 'Interest Type',
    table: 'master_interest_types',
    description: 'Interest calculation methods used across loan products.',
    extraFields: [],
  },
  'repayment-frequencies': {
    key: 'repayment-frequencies',
    label: 'Repayment Frequencies',
    singularLabel: 'Repayment Frequency',
    table: 'master_repayment_frequencies',
    description: 'Installment collection intervals for loan schedules.',
    extraFields: ['intervalDays'],
  },
  'payment-methods': {
    key: 'payment-methods',
    label: 'Payment Methods',
    singularLabel: 'Payment Method',
    table: 'master_payment_methods',
    description: 'Supported disbursement and collection payment channels.',
    extraFields: [],
  },
  'document-types': {
    key: 'document-types',
    label: 'Document Types',
    singularLabel: 'Document Type',
    table: 'master_document_types',
    description: 'KYC and verification documents required from customers.',
    extraFields: ['isMandatory'],
  },
  'expense-categories': {
    key: 'expense-categories',
    label: 'Expense Categories',
    singularLabel: 'Expense Category',
    table: 'master_expense_categories',
    description: 'Operational and accounting expense classifications.',
    extraFields: [],
  },
};

const MASTER_DATA_CATEGORY_LIST = Object.values(MASTER_DATA_CATEGORIES);

function getCategoryConfig(categoryKey) {
  return MASTER_DATA_CATEGORIES[categoryKey] || null;
}

module.exports = {
  MASTER_DATA_CATEGORIES,
  MASTER_DATA_CATEGORY_LIST,
  getCategoryConfig,
};
