import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Home,
  LogOut,
  Plus,
  RefreshCw,
  Settings,
  Users,
} from 'lucide-react';
import { ActionModal, type ActionSubmission } from './components/ActionModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { CustomersView } from './components/CustomersView';
import { HomeView } from './components/HomeView';
import { InventoryView } from './components/InventoryView';
import { LoginScreen } from './components/LoginScreen';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallControls';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { createBlankStoreState, createInitialSeedState } from './data/seedData';
import {
  getWorkspaceAccessToken,
  initGoogleAuth,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
} from './services/googleAuth';
import {
  connectExistingDayBookSpreadsheet,
  createNewDayBookSpreadsheet,
  getSpreadsheetMetadata,
  getSpreadsheetModifiedTime,
  pullStateFromSheets,
  pushStateToSheets,
  sendGmailNotification,
} from './services/googleWorkspace';
import type {
  AppUser,
  BankAccount,
  ConfirmPromptState,
  Customer,
  GoogleLoginOptions,
  PageId,
  Product,
  RolePermissions,
  StockMovement,
  StoreSettings,
  StoreState,
  Transaction,
  TransactionType,
  UserRole,
} from './types';
import {
  calculateLoyaltyTier,
  calculatePointsEarned,
  getDefaultPermissionsForRole,
  getTodayISO,
  hashPasscode,
  resolveRestoredUser,
  verifyUserPasscode,
} from './utils/ledger';

const LOCAL_STORAGE_KEY = 'daybook_store_state_v1';
const ACTIVE_SESSION_KEY = 'daybook_active_user_id_v1';
const LAST_AUTH_PREFS_KEY = 'daybook_last_auth_prefs_v1';

interface LastAuthPrefs {
  method: 'google' | 'password';
  identifier?: string;
}

function loadLastAuthPrefs(): LastAuthPrefs {
  try {
    const raw = localStorage.getItem(LAST_AUTH_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LastAuthPrefs;
      if (parsed && (parsed.method === 'google' || parsed.method === 'password')) {
        return parsed;
      }
    }
  } catch {
    // ignore storage parse failure
  }
  return { method: 'google' };
}

function saveLastAuthPrefs(prefs: LastAuthPrefs) {
  try {
    localStorage.setItem(LAST_AUTH_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

function loadInitialState(): StoreState {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoreState;
      if (parsed && Array.isArray(parsed.products) && Array.isArray(parsed.bankAccounts)) {
        const users = (parsed.users || []).map((u) => {
          if (u.passcodeHash) return u;
          const fallbackPass =
            u.role === 'admin' ? 'admin123' : u.role === 'manager' ? 'manager123' : 'staff123';
          return { ...u, passcodeHash: hashPasscode(fallbackPass) };
        });
        return { ...parsed, users };
      }
    }
  } catch {
    // ignore corrupted local storage
  }
  return createInitialSeedState();
}

export default function App() {
  const [state, setState] = useState<StoreState>(() => loadInitialState());
  const [activePage, setActivePage] = useState<PageId>('home');
  const [lastAuthPrefs, setLastAuthPrefs] = useState<LastAuthPrefs>(() => loadLastAuthPrefs());

  // A fresh app session always requires the user to authenticate again.
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [isGoogleConnected, setIsGoogleConnected] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{ text: string; tone: 'ok' | 'err' } | null>(
    null
  );

  // Action modal state
  const [actionModal, setActionModal] = useState<{
    open: boolean;
    type: TransactionType;
    productId?: string;
    customerId?: string;
  }>({ open: false, type: 'sale' });

  // Confirmation modal for Workspace mutations & deletions
  const [confirmPrompt, setConfirmPrompt] = useState<ConfirmPromptState>({
    open: false,
    title: '',
    description: '',
    confirmLabel: 'Confirm',
    onConfirm: () => {},
  });
  const [confirmBusy, setConfirmBusy] = useState(false);
  const pendingSyncState = useRef<StoreState | null>(null);
  const syncQueueRunning = useRef(false);
  const spreadsheetModifiedTime = useRef<string | null>(null);

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToastMessage({ text, tone });
    window.setTimeout(() => {
      setToastMessage((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  // Persist local cache whenever store state updates
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota error
    }
  }, [state]);

  // Monitor Firebase Auth state
  useEffect(() => {
    const unsub = initGoogleAuth(
      (user, token) => {
        if (token && user.email) {
          setIsGoogleConnected(true);
        }
      },
      () => {
        setIsGoogleConnected(false);
      }
    );
    return () => unsub();
  }, []);

  const syncDownFromGoogle = useCallback(
    async (token: string, spreadsheetId: string, preserveLocalIfDirty = false) => {
      const hasPendingLocalChanges = syncQueueRunning.current || pendingSyncState.current !== null;
      if (hasPendingLocalChanges && !preserveLocalIfDirty) return;
      setIsSyncing(true);
      try {
        const pulled = await pullStateFromSheets(token, spreadsheetId, state.settings);
        if (pulled.hasData && hasPendingLocalChanges) {
          // A deliberate manual pull refreshes the conflict baseline but preserves the local snapshot.
          spreadsheetModifiedTime.current = await getSpreadsheetModifiedTime(token, spreadsheetId);
          showToast('Your local unsynced changes were preserved. Press Sync Sheets if you want this device’s version to replace the spreadsheet.', 'err');
        } else if (pulled.hasData) {
          setState((prev) => ({
            ...prev,
            products: pulled.products || prev.products,
            transactions: pulled.transactions || prev.transactions,
            customers: pulled.customers || prev.customers,
            bankAccounts: pulled.bankAccounts || prev.bankAccounts,
            stockMovements: pulled.stockMovements || prev.stockMovements,
            users: pulled.users && pulled.users.length > 0 ? pulled.users : prev.users,
            settings: pulled.settings || prev.settings,
          }));
          spreadsheetModifiedTime.current = await getSpreadsheetModifiedTime(token, spreadsheetId);
          setLastSyncedAt(new Date().toLocaleTimeString());
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [state.settings, showToast]
  );

  // Real-time background pull interval when Google Sheets is connected
  useEffect(() => {
    if (!isGoogleConnected || !state.settings.spreadsheetId) return;
    const intervalSec = state.settings.autoSyncIntervalSec;
    if (!intervalSec || intervalSec <= 0) return;

    const timer = window.setInterval(async () => {
      const token = getWorkspaceAccessToken();
      if (!token || !state.settings.spreadsheetId) return;
      try {
        await syncDownFromGoogle(token, state.settings.spreadsheetId);
      } catch {
        // silent background retry next tick
      }
    }, intervalSec * 1000);

    return () => window.clearInterval(timer);
  }, [isGoogleConnected, state.settings.spreadsheetId, state.settings.autoSyncIntervalSec, syncDownFromGoogle]);

  const handleGoogleLogin = async (options: GoogleLoginOptions = { mode: 'existing' }) => {
    setAuthError(null);
    setIsAuthenticating(true);
    try {
      const result = await signInWithGoogleWorkspace();
      if (!result) return;
      const { user, accessToken } = result;
      const email = (user.email || 'user@daybook.local').toLowerCase();
      const displayName = user.displayName || email.split('@')[0];

      setIsGoogleConnected(true);

      let targetSheetId = '';
      let targetUrl = '';
      let targetTitle = '';
      let createdNew = false;

      if (options.mode === 'new') {
        const created = await createNewDayBookSpreadsheet(
          accessToken,
          options.newSheetTitle || 'DayBook Store Database'
        );
        targetSheetId = created.spreadsheetId;
        targetUrl = created.spreadsheetUrl;
        targetTitle = created.title;
        createdNew = true;
      } else {
        const sheetInput = options.spreadsheetInput || state.settings.spreadsheetId;
        const connected = await connectExistingDayBookSpreadsheet(accessToken, sheetInput);
        targetSheetId = connected.spreadsheetId;
        targetUrl = connected.spreadsheetUrl;
        targetTitle = connected.title;
        createdNew = false;
      }

      if (createdNew) {
        const baseState =
          options.seedStarterData === false
            ? createBlankStoreState(email, displayName, targetTitle)
            : createInitialSeedState(email);

        let adminUser = baseState.users.find((u) => u.email.toLowerCase() === email);
        if (!adminUser) {
          adminUser = {
            id: `usr-${Date.now()}`,
            email,
            name: displayName,
            role: 'admin',
            permissions: getDefaultPermissionsForRole('admin'),
            active: true,
            addedAt: new Date().toISOString(),
            passcodeHash: hashPasscode('admin123'),
          };
          baseState.users = [adminUser, ...baseState.users];
        }

        const nextState: StoreState = {
          ...baseState,
          settings: {
            ...baseState.settings,
            businessName: targetTitle,
            currencySymbol: options.currencySymbol || baseState.settings.currencySymbol,
            currencyCode: options.currencyCode || baseState.settings.currencyCode,
            spreadsheetId: targetSheetId,
            spreadsheetUrl: targetUrl,
            spreadsheetTitle: targetTitle,
          },
        };

        setState(nextState);
        spreadsheetModifiedTime.current = await getSpreadsheetModifiedTime(accessToken, targetSheetId);
        setCurrentUser(adminUser);
        try {
          localStorage.setItem(ACTIVE_SESSION_KEY, adminUser.id);
        } catch {
          // ignore
        }
        const prefs: LastAuthPrefs = { method: 'google', identifier: email };
        setLastAuthPrefs(prefs);
        saveLastAuthPrefs(prefs);

        setConfirmPrompt({
          open: true,
          title: 'Initialize New Google Sheet?',
          description: `Created "${targetTitle}" in your Google Drive. Write the 7-tab DayBook structure (${nextState.products.length} products, ${nextState.customers.length} customers) into it now?`,
          confirmLabel: 'Initialize Google Sheet',
          details: [
            `Spreadsheet: ${targetTitle}`,
            options.seedStarterData === false
              ? 'Clean blank ledger ready for your store'
              : `${nextState.products.length} starter products, ${nextState.bankAccounts.length} accounts`,
          ],
          onConfirm: async () => {
            setConfirmBusy(true);
            try {
              spreadsheetModifiedTime.current = await pushStateToSheets(accessToken, targetSheetId, nextState, spreadsheetModifiedTime.current || undefined);
              setLastSyncedAt(new Date().toLocaleTimeString());
              showToast(`Initialized "${targetTitle}" on Google Drive.`);
            } catch (err: any) {
              showToast(err?.message || 'Failed to write to Google Sheets.', 'err');
            } finally {
              setConfirmBusy(false);
              setConfirmPrompt((p) => ({ ...p, open: false }));
            }
          },
        });
        return;
      }

      spreadsheetModifiedTime.current = await getSpreadsheetModifiedTime(accessToken, targetSheetId);
      const pendingLocalState = pendingSyncState.current;
      const pulled = pendingLocalState
        ? { hasData: true, ...pendingLocalState }
        : await pullStateFromSheets(accessToken, targetSheetId, {
            ...state.settings,
            spreadsheetId: targetSheetId,
            spreadsheetUrl: targetUrl,
            spreadsheetTitle: targetTitle,
          });

      let resolvedUsers = state.users;
      if (pulled.hasData && pulled.users && pulled.users.length > 0) {
        resolvedUsers = pulled.users;
      }

      // Match existing user role, or make the initializer Admin on an unpopulated sheet
      let matchedUser = resolvedUsers.find((u) => u.email.toLowerCase() === email);
      if (!matchedUser) {
        const isSheetInitializer = !pulled.hasData || email === 'tesfa127ss@gmail.com';
        const role: UserRole = isSheetInitializer ? 'admin' : 'staff';
        matchedUser = {
          id: `usr-${Date.now()}`,
          email,
          name: displayName,
          role,
          permissions: getDefaultPermissionsForRole(role),
          active: true,
          addedAt: new Date().toISOString(),
          passcodeHash: hashPasscode(isSheetInitializer ? 'admin123' : 'staff123'),
        };
        resolvedUsers = isSheetInitializer ? [matchedUser, ...resolvedUsers] : [...resolvedUsers, matchedUser];
      }

      const baseSettings = pulled.hasData && pulled.settings ? pulled.settings : state.settings;
      const nextState: StoreState = {
        ...state,
        products: pulled.hasData && pulled.products ? pulled.products : state.products,
        transactions:
          pulled.hasData && pulled.transactions ? pulled.transactions : state.transactions,
        customers: pulled.hasData && pulled.customers ? pulled.customers : state.customers,
        bankAccounts:
          pulled.hasData && pulled.bankAccounts ? pulled.bankAccounts : state.bankAccounts,
        stockMovements:
          pulled.hasData && pulled.stockMovements ? pulled.stockMovements : state.stockMovements,
        users: resolvedUsers,
        settings: {
          ...baseSettings,
          spreadsheetId: targetSheetId,
          spreadsheetUrl: targetUrl,
          spreadsheetTitle: targetTitle,
          notifications: !pulled.hasData
            ? { ...baseSettings.notifications, alertRecipientEmail: email }
            : baseSettings.notifications,
        },
      };

      setState(nextState);
      if (pendingLocalState) pendingSyncState.current = nextState;
      setCurrentUser(matchedUser);
      try {
        localStorage.setItem(ACTIVE_SESSION_KEY, matchedUser.id);
      } catch {
        // ignore
      }
      const prefs: LastAuthPrefs = { method: 'google', identifier: email };
      setLastAuthPrefs(prefs);
      saveLastAuthPrefs(prefs);
      setLastSyncedAt(new Date().toLocaleTimeString());

      if (pendingLocalState) {
        showToast('Your offline changes were kept on this device. Press Sync Sheets to upload them.');
      } else if (!pulled.hasData) {
        setConfirmPrompt({
          open: true,
          title: 'Populate Empty Google Sheet?',
          description: `Opened "${targetTitle}", which does not yet have DayBook tables. Save your current local tables into this Google Sheet now?`,
          confirmLabel: 'Initialize Google Sheet',
          details: [
            `Spreadsheet: ${targetTitle}`,
            `${nextState.products.length} products, ${nextState.customers.length} customers`,
          ],
          onConfirm: async () => {
            setConfirmBusy(true);
            try {
              spreadsheetModifiedTime.current = await pushStateToSheets(accessToken, targetSheetId, nextState, spreadsheetModifiedTime.current || undefined);
              setLastSyncedAt(new Date().toLocaleTimeString());
              showToast('Google Sheets database initialized on Google Drive.');
            } catch (err: any) {
              showToast(err?.message || 'Failed to write to Google Sheets.', 'err');
            } finally {
              setConfirmBusy(false);
              setConfirmPrompt((p) => ({ ...p, open: false }));
            }
          },
        });
      } else {
        showToast(`Connected to "${targetTitle}" on Google Drive.`);
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Google Sign-In failed. Check popup permissions and try again.');
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handlePasswordLogin = (identifier: string, passcode: string) => {
    setAuthError(null);
    const check = verifyUserPasscode(state.users, identifier, passcode);
    if (check.index === -1) {
      setAuthError(check.error || 'Invalid credentials.');
      return;
    }
    const loggedInUser = state.users[check.index];
    setCurrentUser(loggedInUser);
    try {
      localStorage.setItem(ACTIVE_SESSION_KEY, loggedInUser.id);
    } catch {
      // ignore
    }
    const prefs: LastAuthPrefs = { method: 'password', identifier: loggedInUser.email };
    setLastAuthPrefs(prefs);
    saveLastAuthPrefs(prefs);
    setActivePage('home');
  };

  const handleLogout = async () => {
    if (isGoogleConnected) {
      await signOutGoogleWorkspace();
    }
    try {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
    } catch {
      // ignore
    }
    setIsGoogleConnected(false);
    spreadsheetModifiedTime.current = null;
    pendingSyncState.current = null;
    setCurrentUser(null);
    setActivePage('home');
  };

  const promptPushToSheets = useCallback(
    (nextState: StoreState, reasonSummary: string) => {
      const token = getWorkspaceAccessToken();
      const spreadsheetId = nextState.settings.spreadsheetId;
      if (!spreadsheetId) return;

      // Keep a local dirty snapshot even while offline or awaiting Google authorization.
      pendingSyncState.current = nextState;
      if (!isGoogleConnected || !token) {
        showToast('Saved on this device. Reconnect Google and press Sync Sheets to upload it.');
        return;
      }

      // Coalesce rapid edits and serialize writes. The newest local snapshot wins.
      if (syncQueueRunning.current) return;
      syncQueueRunning.current = true;
      setIsSyncing(true);

      void (async () => {
        let failedSnapshot: StoreState | null = null;
        try {
          while (pendingSyncState.current) {
            const snapshot = pendingSyncState.current;
            failedSnapshot = snapshot;
            pendingSyncState.current = null;
            const latestToken = getWorkspaceAccessToken();
            if (!latestToken) throw new Error('Google authorization expired. Reconnect Google to sync.');
            const expected = spreadsheetModifiedTime.current || undefined;
            const modifiedTime = await pushStateToSheets(
              latestToken,
              snapshot.settings.spreadsheetId,
              snapshot,
              expected
            );
            spreadsheetModifiedTime.current = modifiedTime;
            setLastSyncedAt(new Date().toLocaleTimeString());
          }
          showToast('Changes saved to Google Sheets.');
        } catch (err: any) {
          // Keep the failed snapshot locally; never silently discard changes that did not reach Sheets.
          if (!pendingSyncState.current && failedSnapshot) pendingSyncState.current = failedSnapshot;
          const message = err?.message || 'Google Sheets sync failed.';
          if (message.includes('SYNC_CONFLICT')) {
            showToast('Sync paused: Google Sheets changed elsewhere. Pull the latest data before making more changes.', 'err');
          } else {
            showToast(message, 'err');
          }
        } finally {
          syncQueueRunning.current = false;
          setIsSyncing(false);
        }
      })();
    },
    [isGoogleConnected, showToast]
  );

  const triggerGmailWithConfirm = useCallback(
    (to: string, subject: string, bodyText: string, trigger: string) => {
      const recipient = to.trim();
      if (!recipient) {
        showToast('No recipient email address specified.', 'err');
        return;
      }
      const token = getWorkspaceAccessToken();
      setConfirmPrompt({
        open: true,
        title: 'Send Email via Gmail?',
        description: `Review and confirm sending this email to ${recipient}.`,
        confirmLabel: 'Send Email',
        details: [`To: ${recipient}`, `Subject: ${subject}`, `Trigger: ${trigger}`],
        onConfirm: async () => {
          setConfirmBusy(true);
          try {
            if (isGoogleConnected && token) {
              await sendGmailNotification(token, recipient, subject, bodyText);
              showToast(`Email sent to ${recipient} via Gmail.`);
            } else {
              showToast(
                `Email queued locally for ${recipient} (connect Google account to send via Gmail).`
              );
            }
            setState((prev) => ({
              ...prev,
              emailLogs: [
                {
                  id: `em-${Date.now()}`,
                  sentAt: new Date().toISOString(),
                  to: recipient,
                  subject,
                  trigger,
                  status: isGoogleConnected && token ? 'sent' : 'queued',
                },
                ...prev.emailLogs,
              ],
            }));
          } catch (err: any) {
            showToast(err?.message || 'Failed to send Gmail message.', 'err');
          } finally {
            setConfirmBusy(false);
            setConfirmPrompt((p) => ({ ...p, open: false }));
          }
        },
      });
    },
    [isGoogleConnected, showToast]
  );

  // Core Transaction Handler (Sale / Restock / Expense / Credit Repayment)
  const handleRecordAction = (payload: ActionSubmission) => {
    if (!currentUser) return;
    const now = new Date();
    const todayISO = getTodayISO(now);
    const txId = `tx-${Date.now()}`;

    const product = payload.productId
      ? state.products.find((p) => p.id === payload.productId)
      : undefined;
    const customer = payload.customerId
      ? state.customers.find((c) => c.id === payload.customerId)
      : undefined;
    const account = payload.bankAccountId
      ? state.bankAccounts.find((b) => b.id === payload.bankAccountId)
      : undefined;

    const newTx: Transaction = {
      id: txId,
      timestamp: now.toISOString(),
      dateISO: todayISO,
      type: payload.type,
      productId: product?.id,
      productName: product?.name,
      quantity: payload.quantity,
      unitPrice: payload.unitPrice,
      totalAmount: payload.totalAmount,
      paymentMethod: payload.paymentMethod,
      bankAccountId: account?.id,
      bankAccountName: account?.name,
      customerId: customer?.id,
      customerName: customer?.name,
      expenseCategory: payload.expenseCategory,
      notes: payload.notes,
      recordedBy: currentUser.name,
    };

    let nextProducts = state.products;
    let nextMovements = state.stockMovements;
    let nextAccounts = state.bankAccounts;
    let nextCustomers = state.customers;

    // 1. Inventory & Stock Movement updates
    if ((payload.type === 'sale' || payload.type === 'restock') && product && payload.quantity) {
      const delta = payload.type === 'sale' ? -payload.quantity : payload.quantity;
      nextProducts = state.products.map((p) =>
        p.id === product.id
          ? {
              ...p,
              stockQty: Math.max(0, p.stockQty + delta),
              updatedAt: now.toISOString(),
            }
          : p
      );

      const movement: StockMovement = {
        id: `mov-${Date.now()}`,
        timestamp: now.toISOString(),
        dateISO: todayISO,
        productId: product.id,
        productName: product.name,
        unitType: product.unitType,
        unitsPerPack: product.unitsPerPack,
        direction: payload.type === 'sale' ? 'out' : 'in',
        quantity: payload.quantity,
        reason: payload.type === 'sale' ? 'Sale' : 'Restock',
        referenceId: txId,
        recordedBy: currentUser.name,
      };
      nextMovements = [movement, ...state.stockMovements];
    }

    // 2. Bank Account Balance updates
    if (account && payload.paymentMethod !== 'credit') {
      const cashDelta =
        payload.type === 'sale' || payload.type === 'credit_payment'
          ? payload.totalAmount
          : -payload.totalAmount;
      nextAccounts = state.bankAccounts.map((acc) =>
        acc.id === account.id
          ? {
              ...acc,
              balance: Math.round((acc.balance + cashDelta) * 100) / 100,
              updatedAt: now.toISOString(),
            }
          : acc
      );
    }

    // 3. Customer Credit & Loyalty updates
    if (customer) {
      nextCustomers = state.customers.map((c) => {
        if (c.id !== customer.id) return c;
        if (payload.type === 'sale') {
          const earned = calculatePointsEarned(payload.totalAmount);
          const nextPoints = c.loyaltyPoints + earned;
          const nextCredit =
            payload.paymentMethod === 'credit'
              ? Math.round((c.creditBalance + payload.totalAmount) * 100) / 100
              : c.creditBalance;
          return {
            ...c,
            creditBalance: nextCredit,
            loyaltyPoints: nextPoints,
            loyaltyTier: calculateLoyaltyTier(nextPoints),
            totalSpent: Math.round((c.totalSpent + payload.totalAmount) * 100) / 100,
            orderCount: c.orderCount + 1,
            lastOrderDate: todayISO,
          };
        }
        if (payload.type === 'credit_payment') {
          return {
            ...c,
            creditBalance: Math.max(
              0,
              Math.round((c.creditBalance - payload.totalAmount) * 100) / 100
            ),
          };
        }
        return c;
      });
    }

    const nextState: StoreState = {
      ...state,
      products: nextProducts,
      transactions: [newTx, ...state.transactions],
      customers: nextCustomers,
      bankAccounts: nextAccounts,
      stockMovements: nextMovements,
    };

    setState(nextState);
    setActionModal((m) => ({ ...m, open: false }));
    showToast('Entry recorded.');

    // Check low-stock automated alert
    if (payload.type === 'sale' && product && payload.quantity) {
      const updatedProd = nextProducts.find((p) => p.id === product.id);
      if (
        updatedProd &&
        updatedProd.stockQty <= updatedProd.reorderLevel &&
        state.settings.notifications.lowStockAlerts &&
        state.settings.notifications.alertRecipientEmail &&
        isGoogleConnected
      ) {
        triggerGmailWithConfirm(
          state.settings.notifications.alertRecipientEmail,
          `Low Stock Alert: ${updatedProd.name} (${updatedProd.stockQty} ${updatedProd.unitType}s left)`,
          `Hello,\n\n${updatedProd.name} (SKU: ${updatedProd.sku}) dropped to ${updatedProd.stockQty} ${updatedProd.unitType}(s), which is at or below your reorder level of ${updatedProd.reorderLevel}.\n\nPlease schedule a restock.`,
          'Low Stock Threshold'
        );
        return;
      }
    }

    promptPushToSheets(nextState, 'A new transaction was recorded.');
  };

  // Product Management Handlers
  const handleSaveProduct = (
    data: Omit<Product, 'id' | 'updatedAt'>,
    existingId?: string
  ) => {
    const now = new Date().toISOString();
    let nextProducts: Product[];
    if (existingId) {
      nextProducts = state.products.map((p) =>
        p.id === existingId ? { ...p, ...data, updatedAt: now } : p
      );
    } else {
      const created: Product = {
        ...data,
        id: `prod-${Date.now()}`,
        updatedAt: now,
      };
      nextProducts = [created, ...state.products];
    }

    const nextState = { ...state, products: nextProducts };
    setState(nextState);
    showToast(existingId ? 'Product updated.' : 'Product added to inventory.');
    promptPushToSheets(nextState, existingId ? 'Product updated.' : 'New product added.');
  };

  const handleDeleteProduct = (product: Product) => {
    setConfirmPrompt({
      open: true,
      title: `Delete "${product.name}"?`,
      description:
        'Removing this product deletes it from your active catalog. Existing historical sales records will remain intact.',
      confirmLabel: 'Delete Product',
      tone: 'danger',
      details: [`SKU: ${product.sku}`, `Current Stock: ${product.stockQty} ${product.unitType}s`],
      onConfirm: async () => {
        setConfirmBusy(true);
        const nextState: StoreState = {
          ...state,
          products: state.products.filter((p) => p.id !== product.id),
        };
        setState(nextState);
        const token = getWorkspaceAccessToken();
        if (isGoogleConnected && token && nextState.settings.spreadsheetId) {
          try {
            await pushStateToSheets(token, nextState.settings.spreadsheetId, nextState);
            setLastSyncedAt(new Date().toLocaleTimeString());
          } catch (err: any) {
            showToast(err?.message || 'Google Sheets delete sync failed.', 'err');
          }
        }
        setConfirmBusy(false);
        setConfirmPrompt((p) => ({ ...p, open: false }));
        showToast(`Deleted "${product.name}".`);
      },
    });
  };

  // Customer Management Handlers
  const handleAddCustomer = (
    data: Omit<
      Customer,
      | 'id'
      | 'loyaltyPoints'
      | 'loyaltyTier'
      | 'totalSpent'
      | 'orderCount'
      | 'lastOrderDate'
      | 'creditBalance'
    > & { openingBalance: number }
  ) => {
    const { openingBalance, ...customerData } = data;
    const created: Customer = {
      ...customerData,
      id: `cust-${Date.now()}`,
      creditBalance: Math.max(0, openingBalance),
      loyaltyPoints: 0,
      loyaltyTier: 'Bronze',
      totalSpent: 0,
      orderCount: 0,
      lastOrderDate: '',
    };
    const openingTransaction: Transaction | null = created.creditBalance > 0 ? {
      id: `tx-opening-${created.id}`,
      timestamp: new Date().toISOString(),
      dateISO: getTodayISO(),
      type: 'opening_balance',
      totalAmount: created.creditBalance,
      paymentMethod: 'credit',
      customerId: created.id,
      customerName: created.name,
      notes: 'Existing debt recorded when customer was added.',
      recordedBy: currentUser?.name || 'User',
    } : null;
    const nextState = {
      ...state,
      customers: [created, ...state.customers],
      transactions: openingTransaction ? [openingTransaction, ...state.transactions] : state.transactions,
    };
    setState(nextState);
    showToast(openingTransaction ? `Added ${created.name} with opening debt recorded.` : `Added customer ${created.name}.`);
    promptPushToSheets(nextState, `Added customer ${created.name}.`);
  };

  const handleCancelSale = (transaction: Transaction) => {
    if (!currentUser || transaction.type !== 'sale' || transaction.isVoided) return;
    setConfirmPrompt({
      open: true,
      title: 'Cancel this sale?',
      description: `This will mark sale ${transaction.id} as cancelled and reverse its inventory, account balance, customer debt and loyalty totals. The original transaction remains in the audit history.`,
      confirmLabel: 'Cancel Sale',
      tone: 'danger',
      details: [
        `${transaction.productName || 'Sale'} · ${transaction.quantity || 0} units`,
        `Amount: ${state.settings.currencySymbol}${transaction.totalAmount.toFixed(2)}`,
        transaction.customerName ? `Customer: ${transaction.customerName}` : 'No customer linked',
      ],
      onConfirm: async () => {
        setConfirmBusy(true);
        const now = new Date();
        const product = state.products.find((p) => p.id === transaction.productId);
        const customer = state.customers.find((c) => c.id === transaction.customerId);
        const account = state.bankAccounts.find((a) => a.id === transaction.bankAccountId);
        const updatedTransaction: Transaction = {
          ...transaction,
          isVoided: true,
          voidedAt: now.toISOString(),
          voidedBy: currentUser.name,
          voidReason: 'Cancelled by authorized user',
        };
        const nextProducts = product && transaction.quantity
          ? state.products.map((p) => p.id === product.id ? { ...p, stockQty: p.stockQty + transaction.quantity!, updatedAt: now.toISOString() } : p)
          : state.products;
        const reversalMovement: StockMovement | null = product && transaction.quantity ? {
          id: `mov-void-${transaction.id}`,
          timestamp: now.toISOString(),
          dateISO: getTodayISO(now),
          productId: product.id,
          productName: product.name,
          unitType: product.unitType,
          unitsPerPack: product.unitsPerPack,
          direction: 'in',
          quantity: transaction.quantity,
          reason: 'Return',
          referenceId: transaction.id,
          recordedBy: currentUser.name,
        } : null;
        const nextAccounts = account && transaction.paymentMethod !== 'credit'
          ? state.bankAccounts.map((a) => a.id === account.id ? { ...a, balance: Math.round((a.balance - transaction.totalAmount) * 100) / 100, updatedAt: now.toISOString() } : a)
          : state.bankAccounts;
        const nextCustomers = customer ? state.customers.map((c) => {
          if (c.id !== customer.id) return c;
          const remainingSales = state.transactions.filter((t) => t.id !== transaction.id && !t.isVoided && t.type === 'sale' && t.customerId === c.id);
          const reversedPoints = calculatePointsEarned(transaction.totalAmount);
          return {
            ...c,
            creditBalance: transaction.paymentMethod === 'credit' ? Math.max(0, Math.round((c.creditBalance - transaction.totalAmount) * 100) / 100) : c.creditBalance,
            loyaltyPoints: Math.max(0, c.loyaltyPoints - reversedPoints),
            loyaltyTier: calculateLoyaltyTier(Math.max(0, c.loyaltyPoints - reversedPoints)),
            totalSpent: Math.max(0, Math.round((c.totalSpent - transaction.totalAmount) * 100) / 100),
            orderCount: Math.max(0, c.orderCount - 1),
            lastOrderDate: remainingSales.sort((a, b) => b.dateISO.localeCompare(a.dateISO))[0]?.dateISO || '',
          };
        }) : state.customers;
        const nextState: StoreState = {
          ...state,
          products: nextProducts,
          transactions: state.transactions.map((t) => t.id === transaction.id ? updatedTransaction : t),
          customers: nextCustomers,
          bankAccounts: nextAccounts,
          stockMovements: reversalMovement ? [reversalMovement, ...state.stockMovements] : state.stockMovements,
        };
        setState(nextState);
        setConfirmBusy(false);
        setConfirmPrompt((p) => ({ ...p, open: false }));
        showToast('Sale cancelled and balances reversed.');
        promptPushToSheets(nextState, `Sale ${transaction.id} cancelled.`);
      },
    });
  };

  const handleUpdateCreditLimit = (customerId: string, newLimit: number) => {
    const nextState: StoreState = {
      ...state,
      customers: state.customers.map((c) =>
        c.id === customerId ? { ...c, creditLimit: newLimit } : c
      ),
    };
    setState(nextState);
    showToast('Customer credit limit updated.');
    promptPushToSheets(nextState, 'Customer credit limit updated.');
  };

  const handleAddBankAccount = (accData: Omit<BankAccount, 'id' | 'updatedAt'>) => {
    const created: BankAccount = {
      ...accData,
      id: `acc-${Date.now()}`,
      updatedAt: new Date().toISOString(),
    };
    const nextState: StoreState = {
      ...state,
      bankAccounts: [...state.bankAccounts, created],
    };
    setState(nextState);
    showToast(`Added account "${created.name}".`);
    promptPushToSheets(nextState, `Added bank account ${created.name}.`);
  };

  const handleRemoveBankAccount = (acc: BankAccount) => {
    setConfirmPrompt({
      open: true,
      title: `Remove "${acc.name}"?`,
      description:
        'This removes the account from your active balance breakdown. Past transactions remain in history.',
      confirmLabel: 'Remove Account',
      tone: 'danger',
      onConfirm: async () => {
        setConfirmBusy(true);
        const nextState: StoreState = {
          ...state,
          bankAccounts: state.bankAccounts.filter((b) => b.id !== acc.id),
        };
        setState(nextState);
        setConfirmBusy(false);
        setConfirmPrompt((p) => ({ ...p, open: false }));
        showToast(`Removed "${acc.name}".`);
      },
    });
  };

  // Show LoginScreen if not authenticated
  if (!currentUser) {
    return (
      <LoginScreen
        onGoogleLogin={handleGoogleLogin}
        onPasswordLogin={handlePasswordLogin}
        isAuthenticating={isAuthenticating}
        authError={authError}
        savedSpreadsheetId={state.settings.spreadsheetId}
        savedSpreadsheetTitle={state.settings.spreadsheetTitle}
        defaultAuthTab={lastAuthPrefs.method}
        defaultIdentifier={lastAuthPrefs.identifier}
      />
    );
  }

  const todayISO = getTodayISO();
  const permissions = currentUser.permissions;

  const navItems: Array<{ id: PageId; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <Home className="h-5 w-5" aria-hidden="true" /> },
    { id: 'reports', label: 'Reports', icon: <BarChart3 className="h-5 w-5" aria-hidden="true" /> },
    { id: 'inventory', label: 'Inventory', icon: <Boxes className="h-5 w-5" aria-hidden="true" /> },
    { id: 'customers', label: 'Customers', icon: <Users className="h-5 w-5" aria-hidden="true" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="h-5 w-5" aria-hidden="true" /> },
  ];

  const pageTitles: Record<PageId, string> = {
    home: "Today's Ledger & Balances",
    reports: 'Sales & Credit Analytics',
    inventory: 'Inventory & Warehouse',
    customers: 'Customer Profiles & Credit',
    settings: 'Roles, Sheets Sync & Preferences',
  };

  return (
    <div className="min-h-screen bg-[#f4f6f9] pb-28">
      <OfflineIndicator />

      {/* Compact Sticky Header: 3 clean zones */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
          {/* Left Zone: Brand & Page Context */}
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setActivePage('home')}
              className="flex items-center gap-2 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              <img
                src="/icon.svg"
                alt=""
                className="h-8 w-8 shrink-0 rounded-lg shadow-xs"
              />
              <span className="font-display text-base font-bold tracking-tight text-slate-900">
                DayBook
              </span>
            </button>

            <span className="hidden h-4 w-px bg-slate-200 md:block" aria-hidden="true" />
            <div className="hidden min-w-0 items-center gap-2 md:flex">
              <h1 className="truncate text-sm font-semibold text-slate-800">
                {pageTitles[activePage]}
              </h1>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-xs font-medium text-slate-500 capitalize whitespace-nowrap">
                {currentUser.role}
                {isGoogleConnected ? ' · Google Synced' : ''}
              </span>
            </div>
          </div>

          {/* Right Zone: Actions */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <PWAInstallButton />

            {state.settings.spreadsheetId &&
              (isGoogleConnected ? (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => promptPushToSheets(state, 'Manual sync requested.')}
                  aria-label={isSyncing ? 'Syncing to Google Sheets' : 'Sync to Google Sheets'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">{isSyncing ? 'Syncing...' : 'Sync Sheets'}</span>
                  <span className="sm:hidden">{isSyncing ? 'Sync...' : 'Sync'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isAuthenticating}
                  onClick={() =>
                    handleGoogleLogin({
                      mode: 'existing',
                      spreadsheetInput: state.settings.spreadsheetId,
                    })
                  }
                  aria-label="Reconnect Google Sheet"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Reconnect Sheet</span>
                  <span className="sm:hidden">Reconnect</span>
                </button>
              ))}

            <button
              type="button"
              disabled={!permissions.canRecordSales}
              onClick={() => setActionModal({ open: true, type: 'sale' })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap sm:px-3"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Quick Sale</span>
              <span className="sm:hidden">Sale</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              title="Sign Out"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Toast Feedback */}
      {toastMessage && (
        <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-6 lg:px-8">
          <div
            role="status"
            className={`rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xs ${
              toastMessage.tone === 'err'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-teal-200 bg-teal-50 text-teal-900'
            }`}
          >
            {toastMessage.text}
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        {activePage === 'home' && (
          <HomeView
            todayISO={todayISO}
            bankAccounts={state.bankAccounts}
            transactions={state.transactions}
            currencySymbol={state.settings.currencySymbol}
            permissions={permissions}
            onOpenAction={(type) => setActionModal({ open: true, type })}
            onAddBankAccount={handleAddBankAccount}
            onRemoveBankAccount={handleRemoveBankAccount}
            onCancelTransaction={handleCancelSale}
            onChangeCurrency={(symbol, code) => {
              const nextState: StoreState = {
                ...state,
                settings: {
                  ...state.settings,
                  currencySymbol: symbol,
                  currencyCode: code,
                },
              };
              setState(nextState);
              showToast(`Store currency switched to ${code}.`);
              promptPushToSheets(nextState, `Updated store currency to ${code}.`);
            }}
          />
        )}

          {activePage === 'reports' && (
            <ReportsView
              transactions={state.transactions}
              customers={state.customers}
              currencySymbol={state.settings.currencySymbol}
              permissions={permissions}
              onCancelSale={handleCancelSale}
              onEmailReport={(subject, body) =>
                triggerGmailWithConfirm(
                  state.settings.notifications.alertRecipientEmail,
                  subject,
                  body,
                  'Scheduled / On-Demand Report'
                )
              }
            />
          )}

          {activePage === 'inventory' && (
            <InventoryView
              products={state.products}
              stockMovements={state.stockMovements}
              currencySymbol={state.settings.currencySymbol}
              permissions={permissions}
              onSaveProduct={handleSaveProduct}
              onDeleteProduct={handleDeleteProduct}
              onQuickRestock={(productId) =>
                setActionModal({ open: true, type: 'restock', productId })
              }
            />
          )}

          {activePage === 'customers' && (
            <CustomersView
              customers={state.customers}
              transactions={state.transactions}
              currencySymbol={state.settings.currencySymbol}
              permissions={permissions}
              onAddCustomer={handleAddCustomer}
              onUpdateCreditLimit={handleUpdateCreditLimit}
              onRecordCreditPayment={(customerId) =>
                setActionModal({ open: true, type: 'credit_payment', customerId })
              }
              onEmailCustomer={(customer) =>
                triggerGmailWithConfirm(
                  customer.email,
                  `${state.settings.businessName}: Account & Credit Summary`,
                  `Hello ${customer.name},\n\nHere is your current account standing with ${state.settings.businessName}:\n- Outstanding Credit Balance: ${state.settings.currencySymbol}${customer.creditBalance.toFixed(
                    2
                  )}\n- Approved Credit Limit: ${state.settings.currencySymbol}${customer.creditLimit.toFixed(
                    2
                  )}\n- Loyalty Tier: ${customer.loyaltyTier} (${customer.loyaltyPoints} points)\n\nThank you for your continued business.`,
                  'Customer Statement'
                )
              }
            />
          )}

          {activePage === 'settings' && (
            <SettingsView
              currentUser={currentUser}
              isGoogleConnected={isGoogleConnected}
              isSyncing={isSyncing}
              lastSyncedAt={lastSyncedAt}
              users={state.users}
              bankAccounts={state.bankAccounts}
              settings={state.settings}
              emailLogs={state.emailLogs}
              onConnectGoogle={() => handleGoogleLogin({ mode: 'existing' })}
              onPushToSheets={() => promptPushToSheets(state, 'Manual full sync to Google Sheets.')}
              onPullFromSheets={async () => {
                const token = getWorkspaceAccessToken();
                if (!token || !state.settings.spreadsheetId) return;
                try {
                  await syncDownFromGoogle(token, state.settings.spreadsheetId, true);
                  if (!pendingSyncState.current) showToast('Pulled latest data from Google Sheets.');
                } catch (err: any) {
                  showToast(err?.message || 'Failed to pull from Google Sheets.', 'err');
                }
              }}
              onLinkSpreadsheetId={async (newId) => {
                const token = getWorkspaceAccessToken();
                if (!token) return;
                try {
                  const meta = await getSpreadsheetMetadata(token, newId);
                  setState((prev) => ({
                    ...prev,
                    settings: {
                      ...prev.settings,
                      spreadsheetId: meta.spreadsheetId,
                      spreadsheetUrl: meta.spreadsheetUrl,
                      spreadsheetTitle: meta.title,
                    },
                  }));
                  await syncDownFromGoogle(token, meta.spreadsheetId);
                  showToast(`Switched to "${meta.title}".`);
                } catch (err: any) {
                  showToast(err?.message || 'Could not open that Spreadsheet ID.', 'err');
                }
              }}
              onUpdateSettings={(nextSettings) => {
                const nextState = { ...state, settings: nextSettings };
                setState(nextState);
                showToast('Preferences updated.');
              }}
              onAddUser={(u) => {
                const created: AppUser = {
                  ...u,
                  id: `usr-${Date.now()}`,
                  addedAt: new Date().toISOString(),
                };
                const nextState = { ...state, users: [...state.users, created] };
                setState(nextState);
                showToast(`Added ${created.name} (${created.role}).`);
                promptPushToSheets(nextState, `Added user ${created.email}.`);
              }}
              onUpdateUserPermissions={(userId, role, perms) => {
                const nextState = {
                  ...state,
                  users: state.users.map((u) =>
                    u.id === userId ? { ...u, role, permissions: perms } : u
                  ),
                };
                setState(nextState);
                if (currentUser.id === userId) {
                  setCurrentUser((c) => (c ? { ...c, role, permissions: perms } : c));
                }
                showToast('User permissions updated.');
              }}
              onUpdateUserPassword={(userId, newPasscode) => {
                const hashed = hashPasscode(newPasscode);
                const nextState = {
                  ...state,
                  users: state.users.map((u) =>
                    u.id === userId ? { ...u, passcodeHash: hashed } : u
                  ),
                };
                setState(nextState);
                if (currentUser.id === userId) {
                  setCurrentUser((c) => (c ? { ...c, passcodeHash: hashed } : c));
                }
                showToast('Store password updated.');
                promptPushToSheets(nextState, 'Updated user store password.');
              }}
              onRemoveUser={(userId) => {
                const target = state.users.find((u) => u.id === userId);
                if (!target) return;
                setConfirmPrompt({
                  open: true,
                  title: `Revoke access for ${target.name}?`,
                  description: `${target.email} will be removed from authorized store users.`,
                  confirmLabel: 'Remove User',
                  tone: 'danger',
                  onConfirm: async () => {
                    setConfirmBusy(true);
                    const nextState = {
                      ...state,
                      users: state.users.filter((u) => u.id !== userId),
                    };
                    setState(nextState);
                    setConfirmBusy(false);
                    setConfirmPrompt((p) => ({ ...p, open: false }));
                    showToast(`Removed ${target.name}.`);
                  },
                });
              }}
              onAddBankAccount={handleAddBankAccount}
              onRemoveBankAccount={handleRemoveBankAccount}
              onSendTestEmail={(recipient) => {
                const totalSales = state.transactions
                  .filter((t) => t.dateISO === todayISO && t.type === 'sale')
                  .reduce((s, t) => s + t.totalAmount, 0);
                triggerGmailWithConfirm(
                  recipient,
                  `${state.settings.businessName} — Daily Digest (${todayISO})`,
                  `Daily Digest for ${todayISO}:\n- Today's Sales: ${state.settings.currencySymbol}${totalSales.toFixed(
                    2
                  )}\n- Active SKUs: ${state.products.length}\n- Total Customers: ${state.customers.length}`,
                  'Manual Digest'
                );
              }}
              onSwitchDemoRole={(role) => {
                const target = state.users.find((u) => u.role === role);
                setCurrentUser(
                  target || {
                    id: `demo-${role}`,
                    email: `${role}@daybook.example`,
                    name: role === 'admin' ? 'Store Owner (Admin)' : 'Showroom Cashier',
                    role,
                    permissions: getDefaultPermissionsForRole(role),
                    active: true,
                    addedAt: new Date().toISOString(),
                  }
                );
                showToast(
                  role === 'admin'
                    ? 'Switched to Admin Workspace.'
                    : 'Switched to Staff Limited Access.'
                );
              }}
            />
          )}
      </main>

      {/* Twitter / YouTube Style Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Main navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/90 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md shadow-[0_-4px_20px_-4px_rgba(15,23,42,0.06)]"
      >
        <div className="mx-auto grid h-16 max-w-3xl grid-cols-5 items-center px-1 sm:px-4">
          {navItems.map((item) => {
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex h-full min-h-[44px] flex-col items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                  active ? 'text-teal-700' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 h-0.5 w-10 rounded-full bg-teal-600"
                  />
                )}
                <span className={active ? 'scale-105 transition-transform' : ''}>{item.icon}</span>
                <span
                  className={`text-[11px] leading-none tracking-tight ${
                    active ? 'font-bold' : 'font-medium'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Action Modal */}
      <ActionModal
        open={actionModal.open}
        initialType={actionModal.type}
        initialProductId={actionModal.productId}
        initialCustomerId={actionModal.customerId}
        products={state.products}
        customers={state.customers}
        bankAccounts={state.bankAccounts}
        currencySymbol={state.settings.currencySymbol}
        permissions={permissions}
        onClose={() => setActionModal((m) => ({ ...m, open: false }))}
        onSubmit={handleRecordAction}
      />

      {/* Explicit Workspace Mutation Confirmation Dialog */}
      <ConfirmDialog
        prompt={confirmPrompt}
        isLoading={confirmBusy}
        onClose={() => setConfirmPrompt((p) => ({ ...p, open: false }))}
      />
    </div>
  );
}
