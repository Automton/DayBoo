import React, { useState } from 'react';
import {
  Eye,
  EyeOff,
  FilePlus2,
  FolderOpen,
  KeyRound,
  Lock,
} from 'lucide-react';
import type { GoogleLoginOptions } from '../types';
import { CURRENCY_OPTIONS, resolveCurrencyOption } from '../utils/ledger';

interface LoginScreenProps {
  onGoogleLogin: (options: GoogleLoginOptions) => Promise<void>;
  onPasswordLogin: (identifier: string, passcode: string) => void;
  isAuthenticating: boolean;
  authError: string | null;
  savedSpreadsheetId?: string;
  savedSpreadsheetTitle?: string;
  defaultAuthTab?: 'google' | 'password';
  defaultIdentifier?: string;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onGoogleLogin,
  onPasswordLogin,
  isAuthenticating,
  authError,
  savedSpreadsheetId,
  savedSpreadsheetTitle,
  defaultAuthTab,
  defaultIdentifier,
}) => {
  const [authTab, setAuthTab] = useState<'google' | 'password'>(defaultAuthTab || 'google');
  const [sheetMode, setSheetMode] = useState<'existing' | 'new'>('existing');
  const [existingSheetInput, setExistingSheetInput] = useState(savedSpreadsheetId || '');
  const [newSheetTitle, setNewSheetTitle] = useState('DayBook Store Database');
  const [newCurrencySymbol, setNewCurrencySymbol] = useState('ETB ');
  const [seedStarterData, setSeedStarterData] = useState(true);

  // Store Password Sign-In state
  const [identifier, setIdentifier] = useState(defaultIdentifier || '');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onPasswordLogin(identifier, passcode);
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#f4f6f9] px-4 py-8">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
        {/* Compact Brand Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img
              src="/icon.svg"
              alt="DayBook app icon"
              className="h-9 w-9 rounded-xl shadow-xs"
            />
            <div>
              <h1 className="font-display text-lg font-bold tracking-tight text-slate-900">
                DayBook
              </h1>
              <p className="text-xs text-slate-500">Sign in to store workspace</p>
            </div>
          </div>
          <Lock className="h-4 w-4 text-slate-400" aria-hidden="true" />
        </div>

        {/* Auth Method Tabs */}
        <div
          role="tablist"
          aria-label="Sign in method"
          className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={authTab === 'google'}
            onClick={() => setAuthTab('google')}
            className={`rounded-lg px-2 py-2 text-[11px] font-semibold transition-colors whitespace-nowrap sm:px-3 sm:text-xs ${
              authTab === 'google'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Google Sheet Sync
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authTab === 'password'}
            onClick={() => setAuthTab('password')}
            className={`rounded-lg px-2 py-2 text-[11px] font-semibold transition-colors whitespace-nowrap sm:px-3 sm:text-xs ${
              authTab === 'password'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Store Password Sign-In
          </button>
        </div>

        {authError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
          >
            {authError}
          </div>
        )}

        {authTab === 'google' ? (
          <div className="mt-4 space-y-3.5">
            {/* Compact Existing vs New Sheet Toggle */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSheetMode('existing')}
                aria-pressed={sheetMode === 'existing'}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2.5 text-center text-[11px] leading-tight font-semibold transition-colors sm:gap-2 sm:px-3 sm:text-xs ${
                  sheetMode === 'existing'
                    ? 'border-teal-700 bg-teal-50/70 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <FolderOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Continue Existing Sheet</span>
              </button>

              <button
                type="button"
                onClick={() => setSheetMode('new')}
                aria-pressed={sheetMode === 'new'}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2.5 text-center text-[11px] leading-tight font-semibold transition-colors sm:gap-2 sm:px-3 sm:text-xs ${
                  sheetMode === 'new'
                    ? 'border-teal-700 bg-teal-50/70 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <FilePlus2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Create New Sheet</span>
              </button>
            </div>

            {sheetMode === 'existing' ? (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                {savedSpreadsheetTitle && savedSpreadsheetId && (
                  <div className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                    Saved sheet ready: <strong>{savedSpreadsheetTitle}</strong>
                  </div>
                )}
                <div>
                  <label
                    htmlFor="existing-sheet-input"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Spreadsheet ID or Link (optional)
                  </label>
                  <input
                    id="existing-sheet-input"
                    type="text"
                    value={existingSheetInput}
                    onChange={(e) => setExistingSheetInput(e.target.value)}
                    placeholder="Auto-opens saved Drive sheet, or paste ID / URL"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="new-sheet-title"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Spreadsheet Name
                    </label>
                    <input
                      id="new-sheet-title"
                      type="text"
                      value={newSheetTitle}
                      onChange={(e) => setNewSheetTitle(e.target.value)}
                      placeholder="DayBook Store Database"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-sheet-currency"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Currency
                    </label>
                    <select
                      id="new-sheet-currency"
                      value={newCurrencySymbol}
                      onChange={(e) => setNewCurrencySymbol(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                    >
                      {CURRENCY_OPTIONS.map((opt) => (
                        <option key={opt.code} value={opt.symbol}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={seedStarterData}
                    onChange={(e) => setSeedStarterData(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                  />
                  <span>Include starter catalog &amp; bank accounts</span>
                </label>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const chosenCurrency = resolveCurrencyOption(newCurrencySymbol);
                onGoogleLogin({
                  mode: sheetMode,
                  spreadsheetInput: existingSheetInput.trim() || undefined,
                  newSheetTitle: newSheetTitle.trim() || 'DayBook Store Database',
                  seedStarterData,
                  currencySymbol: chosenCurrency.symbol,
                  currencyCode: chosenCurrency.code,
                });
              }}
              disabled={isAuthenticating}
              className="gsi-material-button"
            >
              <div className="gsi-material-button-state" />
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {isAuthenticating
                    ? 'Connecting Google...'
                    : sheetMode === 'existing'
                    ? 'Continue Existing Sheet with Google'
                    : 'Create New Sheet with Google'}
                </span>
              </div>
            </button>
          </div>
        ) : (
          <form onSubmit={handlePasswordSubmit} className="mt-4 space-y-3.5">
            <div>
              <label
                htmlFor="login-identifier"
                className="block text-xs font-medium text-slate-700"
              >
                Account Email or Name
              </label>
              <input
                id="login-identifier"
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="tesfa127ss@gmail.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="login-passcode"
                className="block text-xs font-medium text-slate-700"
              >
                Store Password
              </label>
              <div className="relative mt-1">
                <input
                  id="login-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter password"
                  className="w-full rounded-lg border border-slate-300 py-2 pr-10 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide password' : 'Show password'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"
                >
                  {showPasscode ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              Sign In with Password
            </button>

            <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <summary className="cursor-pointer font-medium text-slate-700">
                First-time starter passwords
              </summary>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIdentifier('tesfa127ss@gmail.com');
                    setPasscode('admin123');
                  }}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:border-teal-600"
                >
                  <div className="font-semibold text-slate-900">Admin</div>
                  <div className="font-mono text-[11px] text-slate-500">admin123</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIdentifier('cashier@daybook.example');
                    setPasscode('staff123');
                  }}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:border-teal-600"
                >
                  <div className="font-semibold text-slate-900">Staff</div>
                  <div className="font-mono text-[11px] text-slate-500">staff123</div>
                </button>
              </div>
            </details>
          </form>
        )}
      </div>
    </div>
  );
};
