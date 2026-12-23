import type {
  AppUser,
  BankAccount,
  Customer,
  Product,
  StockMovement,
  StoreSettings,
  StoreState,
  Transaction,
} from '../types';
import { extractSpreadsheetId, getDefaultPermissionsForRole } from '../utils/ledger';

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_BASE = 'https://www.googleapis.com/drive/v3/files';
const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

const REQUIRED_TABS = [
  'Products',
  'Transactions',
  'Customers',
  'BankAccounts',
  'StockMovements',
  'Users',
  'Settings',
] as const;

const HEADERS: Record<(typeof REQUIRED_TABS)[number], string[]> = {
  Products: [
    'id',
    'sku',
    'name',
    'category',
    'unitType',
    'unitsPerPack',
    'packSpec',
    'costPrice',
    'sellPrice',
    'stockQty',
    'reorderLevel',
    'updatedAt',
  ],
  Transactions: [
    'id',
    'timestamp',
    'dateISO',
    'type',
    'productId',
    'productName',
    'quantity',
    'unitPrice',
    'totalAmount',
    'paymentMethod',
    'bankAccountId',
    'bankAccountName',
    'customerId',
    'customerName',
    'expenseCategory',
    'notes',
    'recordedBy',
    'isVoided',
    'voidedAt',
    'voidedBy',
    'voidReason',
  ],
  Customers: [
    'id',
    'name',
    'email',
    'phone',
    'businessName',
    'creditLimit',
    'creditBalance',
    'loyaltyPoints',
    'loyaltyTier',
    'totalSpent',
    'orderCount',
    'lastOrderDate',
    'notes',
  ],
  BankAccounts: ['id', 'name', 'institution', 'type', 'accountNumberMasked', 'balance', 'updatedAt'],
  StockMovements: [
    'id',
    'timestamp',
    'dateISO',
    'productId',
    'productName',
    'unitType',
    'unitsPerPack',
    'direction',
    'quantity',
    'reason',
    'referenceId',
    'recordedBy',
  ],
  Users: ['id', 'email', 'name', 'role', 'permissionsJson', 'active', 'addedAt', 'passcodeHash'],
  Settings: ['key', 'value'],
};

async function googleFetch(url: string, accessToken: string, options: RequestInit = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    let message = `Google API error (${res.status})`;
    try {
      const parsed = JSON.parse(errText);
      message = parsed?.error?.message || message;
    } catch {
      if (errText) message = errText;
    }
    throw new Error(message);
  }
  return res.json();
}

export async function connectExistingDayBookSpreadsheet(
  accessToken: string,
  spreadsheetInput?: string
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string; created: boolean }> {
  const parsedId = extractSpreadsheetId(spreadsheetInput || '');
  if (parsedId) {
    const meta = await getSpreadsheetMetadata(accessToken, parsedId);
    return {
      spreadsheetId: meta.spreadsheetId,
      spreadsheetUrl: meta.spreadsheetUrl,
      title: meta.title,
      created: false,
    };
  }

  const q = encodeURIComponent(
    `mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`
  );
  const search = await googleFetch(
    `${DRIVE_BASE}?q=${q}&fields=files(id,name,webViewLink)&orderBy=modifiedTime desc&pageSize=20`,
    accessToken
  );

  const files: Array<{ id: string; name: string; webViewLink?: string }> = search.files || [];
  const preferred =
    files.find((f) => f.name === 'DayBook Store Database') ||
    files.find((f) => f.name.toLowerCase().includes('daybook')) ||
    files[0];

  if (!preferred) {
    throw new Error(
      'No existing DayBook spreadsheet was found in your Google Drive. Switch to "Create New Sheet" or paste your Spreadsheet ID / URL.'
    );
  }

  return {
    spreadsheetId: preferred.id,
    spreadsheetUrl:
      preferred.webViewLink || `https://docs.google.com/spreadsheets/d/${preferred.id}`,
    title: preferred.name,
    created: false,
  };
}

export async function createNewDayBookSpreadsheet(
  accessToken: string,
  title = 'DayBook Store Database'
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string; created: boolean }> {
  const cleanTitle = title.trim() || 'DayBook Store Database';
  const created = await googleFetch(SHEETS_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: cleanTitle },
      sheets: REQUIRED_TABS.map((tab) => ({ properties: { title: tab } })),
    }),
  });

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl:
      created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}`,
    title: created.properties?.title || cleanTitle,
    created: true,
  };
}

export async function findOrCreateDayBookSpreadsheet(
  accessToken: string,
  title = 'DayBook Store Database'
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string; created: boolean }> {
  const q = encodeURIComponent(
    `name = '${title.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`
  );
  const search = await googleFetch(
    `${DRIVE_BASE}?q=${q}&fields=files(id,name,webViewLink)&orderBy=modifiedTime desc`,
    accessToken
  );

  if (Array.isArray(search.files) && search.files.length > 0) {
    const existing = search.files[0];
    return {
      spreadsheetId: existing.id,
      spreadsheetUrl: existing.webViewLink || `https://docs.google.com/spreadsheets/d/${existing.id}`,
      title: existing.name,
      created: false,
    };
  }

  return createNewDayBookSpreadsheet(accessToken, title);
}

export async function getSpreadsheetMetadata(accessToken: string, spreadsheetId: string) {
  const data = await googleFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
    accessToken
  );
  const tabNames: string[] = (data.sheets || []).map((s: any) => s.properties?.title).filter(Boolean);
  return {
    spreadsheetId: data.spreadsheetId as string,
    spreadsheetUrl:
      (data.spreadsheetUrl as string) ||
      `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}`,
    title: (data.properties?.title as string) || 'DayBook Store Database',
    tabNames,
  };
}

export async function getSpreadsheetModifiedTime(accessToken: string, spreadsheetId: string): Promise<string> {
  const file = await googleFetch(
    `${DRIVE_BASE}/${encodeURIComponent(spreadsheetId)}?fields=id,modifiedTime`,
    accessToken
  );
  if (!file.modifiedTime) throw new Error('Google Drive did not return a spreadsheet modification time.');
  return String(file.modifiedTime);
}

async function ensureRequiredTabs(accessToken: string, spreadsheetId: string): Promise<string[]> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const missing = REQUIRED_TABS.filter((tab) => !meta.tabNames.includes(tab));

  if (missing.length > 0) {
    await googleFetch(`${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: missing.map((title) => ({
          addSheet: { properties: { title } },
        })),
      }),
    });
  }
  return [...meta.tabNames, ...missing];
}

export async function pushStateToSheets(
  accessToken: string,
  spreadsheetId: string,
  state: StoreState,
  expectedModifiedTime?: string
): Promise<string> {
  const currentModifiedTime = await getSpreadsheetModifiedTime(accessToken, spreadsheetId);
  if (expectedModifiedTime && currentModifiedTime !== expectedModifiedTime) {
    throw new Error('SYNC_CONFLICT: This spreadsheet was changed on another device or in Google Sheets. Pull the latest data before syncing your local changes.');
  }
  await ensureRequiredTabs(accessToken, spreadsheetId);

  const productRows = [
    HEADERS.Products,
    ...state.products.map((p) => [
      p.id,
      p.sku,
      p.name,
      p.category,
      p.unitType,
      p.unitsPerPack,
      p.packSpec || '',
      p.costPrice,
      p.sellPrice,
      p.stockQty,
      p.reorderLevel,
      p.updatedAt,
    ]),
  ];

  const transactionRows = [
    HEADERS.Transactions,
    ...state.transactions.map((t) => [
      t.id,
      t.timestamp,
      t.dateISO,
      t.type,
      t.productId || '',
      t.productName || '',
      t.quantity ?? '',
      t.unitPrice ?? '',
      t.totalAmount,
      t.paymentMethod,
      t.bankAccountId || '',
      t.bankAccountName || '',
      t.customerId || '',
      t.customerName || '',
      t.expenseCategory || '',
      t.notes,
      t.recordedBy,
      t.isVoided ? 'TRUE' : 'FALSE',
      t.voidedAt || '',
      t.voidedBy || '',
      t.voidReason || '',
    ]),
  ];

  const customerRows = [
    HEADERS.Customers,
    ...state.customers.map((c) => [
      c.id,
      c.name,
      c.email,
      c.phone,
      c.businessName || '',
      c.creditLimit,
      c.creditBalance,
      c.loyaltyPoints,
      c.loyaltyTier,
      c.totalSpent,
      c.orderCount,
      c.lastOrderDate,
      c.notes || '',
    ]),
  ];

  const bankRows = [
    HEADERS.BankAccounts,
    ...state.bankAccounts.map((b) => [
      b.id,
      b.name,
      b.institution,
      b.type,
      b.accountNumberMasked,
      b.balance,
      b.updatedAt,
    ]),
  ];

  const movementRows = [
    HEADERS.StockMovements,
    ...state.stockMovements.map((m) => [
      m.id,
      m.timestamp,
      m.dateISO,
      m.productId,
      m.productName,
      m.unitType,
      m.unitsPerPack,
      m.direction,
      m.quantity,
      m.reason,
      m.referenceId,
      m.recordedBy,
    ]),
  ];

  const userRows = [
    HEADERS.Users,
    ...state.users.map((u) => [
      u.id,
      u.email,
      u.name,
      u.role,
      JSON.stringify(u.permissions),
      String(u.active),
      u.addedAt,
      u.passcodeHash || '',
    ]),
  ];

  const settingsRows = [
    HEADERS.Settings,
    ['businessName', state.settings.businessName],
    ['currencySymbol', state.settings.currencySymbol],
    ['currencyCode', state.settings.currencyCode],
    ['autoSyncIntervalSec', String(state.settings.autoSyncIntervalSec)],
    ['defaultLowStockThreshold', String(state.settings.defaultLowStockThreshold)],
    ['notifications', JSON.stringify(state.settings.notifications)],
  ];

  const rowCounts = new Map<string, number>();
  const existing = await googleFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${REQUIRED_TABS.map((tab) => `ranges=${encodeURIComponent(`${tab}!A1:Z5000`)}`).join('&')}`,
    accessToken
  );
  for (const range of existing.valueRanges || []) {
    const tab = String(range.range || '').split('!')[0].replace(/'/g, '');
    rowCounts.set(tab, Array.isArray(range.values) ? range.values.length : 0);
  }

  // Write all tabs first. Never blank the live workbook before its replacement is ready.
  await googleFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          { range: 'Products!A1', values: productRows },
          { range: 'Transactions!A1', values: transactionRows },
          { range: 'Customers!A1', values: customerRows },
          { range: 'BankAccounts!A1', values: bankRows },
          { range: 'StockMovements!A1', values: movementRows },
          { range: 'Users!A1', values: userRows },
          { range: 'Settings!A1', values: settingsRows },
        ],
      }),
    }
  );

  // Remove only obsolete trailing rows, and only after the replacement write succeeded.
  const nextRows: Record<string, number> = {
    Products: productRows.length,
    Transactions: transactionRows.length,
    Customers: customerRows.length,
    BankAccounts: bankRows.length,
    StockMovements: movementRows.length,
    Users: userRows.length,
    Settings: settingsRows.length,
  };
  const staleRanges = REQUIRED_TABS.flatMap((tab) => {
    const oldCount = rowCounts.get(tab) || 0;
    const newCount = nextRows[tab];
    return oldCount > newCount ? [`${tab}!${newCount + 1}:${oldCount}`] : [];
  });
  if (staleRanges.length) {
    await googleFetch(
      `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
      accessToken,
      { method: 'POST', body: JSON.stringify({ ranges: staleRanges }) }
    );
  }

  return getSpreadsheetModifiedTime(accessToken, spreadsheetId);
}

export async function pullStateFromSheets(
  accessToken: string,
  spreadsheetId: string,
  fallbackSettings: StoreSettings
): Promise<Partial<StoreState> & { hasData: boolean }> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const existingTabs = REQUIRED_TABS.filter((tab) => meta.tabNames.includes(tab));
  if (existingTabs.length === 0) {
    return { hasData: false };
  }

  const rangesQuery = existingTabs.map((t) => `ranges=${encodeURIComponent(`${t}!A1:Z5000`)}`).join('&');
  const data = await googleFetch(
    `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesQuery}`,
    accessToken
  );

  const rangeMap = new Map<string, string[][]>();
  for (const vr of data.valueRanges || []) {
    const tabName = String(vr.range || '').split('!')[0].replace(/'/g, '');
    rangeMap.set(tabName, vr.values || []);
  }

  const prodRows = (rangeMap.get('Products') || []).slice(1).filter((r) => r[0]);
  const txRows = (rangeMap.get('Transactions') || []).slice(1).filter((r) => r[0]);
  const userRows = (rangeMap.get('Users') || []).slice(1).filter((r) => r[0]);
  const bankRows = (rangeMap.get('BankAccounts') || []).slice(1).filter((r) => r[0]);
  const settingsDataRows = (rangeMap.get('Settings') || []).slice(1).filter((r) => r[0]);
  if (
    prodRows.length === 0 &&
    txRows.length === 0 &&
    userRows.length === 0 &&
    bankRows.length === 0 &&
    settingsDataRows.length === 0
  ) {
    return { hasData: false };
  }

  const products: Product[] = prodRows
    .filter((r) => r[0])
    .map((r) => ({
      id: r[0],
      sku: r[1] || '',
      name: r[2] || 'Unnamed Item',
      category: r[3] || 'General',
      unitType: (r[4] as Product['unitType']) || 'Unit',
      unitsPerPack: Number(r[5]) || 1,
      packSpec: r[6] || undefined,
      costPrice: Number(r[7]) || 0,
      sellPrice: Number(r[8]) || 0,
      stockQty: Number(r[9]) || 0,
      reorderLevel: Number(r[10]) || 5,
      updatedAt: r[11] || new Date().toISOString(),
    }));

  const transactions: Transaction[] = (rangeMap.get('Transactions') || [])
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      id: r[0],
      timestamp: r[1] || new Date().toISOString(),
      dateISO: r[2] || '',
      type: (r[3] as Transaction['type']) || 'sale',
      productId: r[4] || undefined,
      productName: r[5] || undefined,
      quantity: r[6] !== '' && r[6] !== undefined ? Number(r[6]) : undefined,
      unitPrice: r[7] !== '' && r[7] !== undefined ? Number(r[7]) : undefined,
      totalAmount: Number(r[8]) || 0,
      paymentMethod: (r[9] as Transaction['paymentMethod']) || 'cash',
      bankAccountId: r[10] || undefined,
      bankAccountName: r[11] || undefined,
      customerId: r[12] || undefined,
      customerName: r[13] || undefined,
      expenseCategory: r[14] || undefined,
      notes: r[15] || '',
      recordedBy: r[16] || 'User',
      isVoided: r[17] === 'TRUE' || r[17] === 'true',
      voidedAt: r[18] || undefined,
      voidedBy: r[19] || undefined,
      voidReason: r[20] || undefined,
    }));

  const customers: Customer[] = (rangeMap.get('Customers') || [])
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      id: r[0],
      name: r[1] || 'Customer',
      email: r[2] || '',
      phone: r[3] || '',
      businessName: r[4] || undefined,
      creditLimit: Number(r[5]) || 0,
      creditBalance: Number(r[6]) || 0,
      loyaltyPoints: Number(r[7]) || 0,
      loyaltyTier: (r[8] as Customer['loyaltyTier']) || 'Bronze',
      totalSpent: Number(r[9]) || 0,
      orderCount: Number(r[10]) || 0,
      lastOrderDate: r[11] || '',
      notes: r[12] || undefined,
    }));

  const bankAccounts: BankAccount[] = (rangeMap.get('BankAccounts') || [])
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      id: r[0],
      name: r[1] || 'Account',
      institution: r[2] || 'Bank',
      type: (r[3] as BankAccount['type']) || 'bank',
      accountNumberMasked: r[4] || '',
      balance: Number(r[5]) || 0,
      updatedAt: r[6] || new Date().toISOString(),
    }));

  const stockMovements: StockMovement[] = (rangeMap.get('StockMovements') || [])
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      id: r[0],
      timestamp: r[1] || '',
      dateISO: r[2] || '',
      productId: r[3] || '',
      productName: r[4] || '',
      unitType: (r[5] as StockMovement['unitType']) || 'Unit',
      unitsPerPack: Number(r[6]) || 1,
      direction: (r[7] as 'in' | 'out') || 'out',
      quantity: Number(r[8]) || 0,
      reason: (r[9] as StockMovement['reason']) || 'Sale',
      referenceId: r[10] || '',
      recordedBy: r[11] || 'User',
    }));

  const users: AppUser[] = (rangeMap.get('Users') || [])
    .slice(1)
    .filter((r) => r[0])
    .map((r) => {
      const role = (r[3] as AppUser['role']) || 'staff';
      let permissions = getDefaultPermissionsForRole(role);
      try {
        if (r[4]) permissions = { ...permissions, ...JSON.parse(r[4]) };
      } catch {
        // ignore parse fallback
      }
      return {
        id: r[0],
        email: r[1] || '',
        name: r[2] || '',
        role,
        permissions,
        active: r[5] !== 'false',
        addedAt: r[6] || '',
        passcodeHash: r[7] || undefined,
      };
    });

  const settingsEntries = new Map<string, string>();
  for (const row of (rangeMap.get('Settings') || []).slice(1)) {
    if (row[0]) settingsEntries.set(row[0], row[1] || '');
  }

  let notifications = fallbackSettings.notifications;
  try {
    const rawNotif = settingsEntries.get('notifications');
    if (rawNotif) notifications = { ...notifications, ...JSON.parse(rawNotif) };
  } catch {
    // fallback
  }

  const settings: StoreSettings = {
    ...fallbackSettings,
    businessName: settingsEntries.get('businessName') || fallbackSettings.businessName,
    currencySymbol: settingsEntries.get('currencySymbol') || fallbackSettings.currencySymbol,
    currencyCode: settingsEntries.get('currencyCode') || fallbackSettings.currencyCode,
    autoSyncIntervalSec:
      Number(settingsEntries.get('autoSyncIntervalSec')) || fallbackSettings.autoSyncIntervalSec,
    defaultLowStockThreshold:
      Number(settingsEntries.get('defaultLowStockThreshold')) ||
      fallbackSettings.defaultLowStockThreshold,
    spreadsheetId: meta.spreadsheetId,
    spreadsheetUrl: meta.spreadsheetUrl,
    spreadsheetTitle: meta.title,
    notifications,
  };

  return {
    hasData: true,
    products,
    transactions,
    customers,
    bankAccounts,
    stockMovements,
    users,
    settings,
  };
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sendGmailNotification(
  accessToken: string,
  to: string,
  subject: string,
  bodyText: string
): Promise<void> {
  const mime = [
    `To: ${to}`,
    `Subject: ${subject}`,
    'Content-Type: text/plain; charset=UTF-8',
    'MIME-Version: 1.0',
    '',
    bodyText,
  ].join('\r\n');

  const raw = encodeBase64Url(mime);
  await googleFetch(GMAIL_SEND_URL, accessToken, {
    method: 'POST',
    body: JSON.stringify({ raw }),
  });
}
