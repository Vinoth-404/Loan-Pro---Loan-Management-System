const SYSTEM_ROLES = [
  {
    roleName: 'Admin',
    roleCode: 'ADMIN',
    description:
      'Full system access across all modules and security configuration. Cannot be modified or restricted.',
    isSystem: true,
    isConfigurable: false,
    isActive: true,
  },
  {
    roleName: 'Manager',
    roleCode: 'MANAGER',
    description:
      'Operations and portfolio oversight. Module permissions are configurable by Admin.',
    isSystem: true,
    isConfigurable: true,
    isActive: true,
  },
  {
    roleName: 'Collector',
    roleCode: 'COLLECTOR',
    description:
      'Field collection and repayment follow-up. Module permissions are configurable by Admin.',
    isSystem: true,
    isConfigurable: true,
    isActive: true,
  },
  {
    roleName: 'Customer',
    roleCode: 'CUSTOMER',
    description:
      'Fixed self-service permissions limited strictly to own account and loan data. Cannot be modified.',
    isSystem: true,
    isConfigurable: false,
    isActive: true,
  },
];

const SYSTEM_ROLE_NAMES = new Set(SYSTEM_ROLES.map((r) => r.roleName.toLowerCase()));

const ACTION_LABELS = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  approve: 'Approve',
  toggle_status: 'Activate / Deactivate',
  export: 'Export',
};

const PERMISSION_MODULES = [
  {
    moduleKey: 'dashboard',
    moduleLabel: 'Dashboard',
    moduleDescription: 'View portfolio overview metrics and daily operational summaries.',
    actions: ['view'],
  },
  {
    moduleKey: 'customers',
    moduleLabel: 'Customers',
    moduleDescription: 'View and manage customer profiles, contact details, and records.',
    actions: ['view', 'create', 'edit', 'toggle_status', 'export'],
  },
  {
    moduleKey: 'loans',
    moduleLabel: 'Loans',
    moduleDescription: 'Create, update, and monitor customer loan accounts and schedules.',
    actions: ['view', 'create', 'edit', 'approve', 'toggle_status', 'export'],
  },
  {
    moduleKey: 'collections',
    moduleLabel: 'Collections',
    moduleDescription: 'Record repayments, track daily collections, and follow up on dues.',
    actions: ['view', 'create', 'edit', 'export'],
  },
  {
    moduleKey: 'accounts',
    moduleLabel: 'Accounts',
    moduleDescription: 'Manage cash books, ledger entries, expenses, and financial balances.',
    actions: ['view', 'create', 'edit', 'toggle_status', 'export'],
  },
  {
    moduleKey: 'staff',
    moduleLabel: 'Staff Management',
    moduleDescription: 'Manage staff accounts, roles, and active team status.',
    actions: ['view', 'create', 'edit', 'toggle_status'],
  },
  {
    moduleKey: 'reports',
    moduleLabel: 'Reports',
    moduleDescription: 'View and export financial, collection, and portfolio reports.',
    actions: ['view', 'export'],
  },
  {
    moduleKey: 'master_data',
    moduleLabel: 'Master Data',
    moduleDescription: 'Configure loan types, interest types, payment methods, and categories.',
    actions: ['view', 'create', 'edit', 'toggle_status'],
  },
  {
    moduleKey: 'settings',
    moduleLabel: 'Settings',
    moduleDescription: 'View and update company profile and system preferences.',
    actions: ['view', 'edit'],
  },
];

const PERMISSION_DEFINITIONS = [];
let orderCounter = 1;
for (const mod of PERMISSION_MODULES) {
  for (const actionKey of mod.actions) {
    PERMISSION_DEFINITIONS.push({
      permissionKey: `${mod.moduleKey}.${actionKey}`,
      moduleKey: mod.moduleKey,
      moduleLabel: mod.moduleLabel,
      actionKey,
      actionLabel: ACTION_LABELS[actionKey],
      displayOrder: orderCounter++,
    });
  }
}

const DEFAULT_ROLE_GRANTS = {
  Admin: new Set(PERMISSION_DEFINITIONS.map((p) => p.permissionKey)),
  Manager: new Set([
    'dashboard.view',
    'customers.view',
    'customers.create',
    'customers.edit',
    'customers.toggle_status',
    'customers.export',
    'loans.view',
    'loans.create',
    'loans.edit',
    'loans.approve',
    'loans.toggle_status',
    'loans.export',
    'collections.view',
    'collections.create',
    'collections.edit',
    'collections.export',
    'accounts.view',
    'accounts.create',
    'accounts.edit',
    'accounts.export',
    'staff.view',
    'reports.view',
    'reports.export',
    'settings.view',
  ]),
  Collector: new Set([
    'dashboard.view',
    'customers.view',
    'loans.view',
    'collections.view',
    'collections.create',
    'collections.export',
    'reports.view',
  ]),
  // Fixed own-data permissions only (enforced in middleware with ownDataOnly=true)
  Customer: new Set(['customers.view', 'loans.view', 'collections.view']),
};

const CUSTOMER_OWN_DATA_PERMISSIONS = DEFAULT_ROLE_GRANTS.Customer;

function getRoleDefinition(roleName) {
  return SYSTEM_ROLES.find((r) => r.roleName === roleName) || null;
}

module.exports = {
  SYSTEM_ROLES,
  SYSTEM_ROLE_NAMES,
  ACTION_LABELS,
  PERMISSION_MODULES,
  PERMISSION_DEFINITIONS,
  DEFAULT_ROLE_GRANTS,
  CUSTOMER_OWN_DATA_PERMISSIONS,
  getRoleDefinition,
};
