import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';

const ConfirmDialogContext = createContext(null);

// Module-level imperative bridge wired to the mounted ConfirmDialogProvider
let imperativeBridge = null;

function normalizeConfirmOptions(messageOrOptions, maybeOptions = {}) {
  if (typeof messageOrOptions === 'string') {
    return {
      title: maybeOptions.title || (maybeOptions.variant === 'danger' ? 'Confirm Action' : 'Confirm'),
      message: messageOrOptions,
      confirmLabel: maybeOptions.confirmLabel || (maybeOptions.variant === 'danger' ? 'Delete' : 'Confirm'),
      cancelLabel: maybeOptions.cancelLabel || 'Cancel',
      variant: maybeOptions.variant || 'default',
    };
  }
  const opts = messageOrOptions || {};
  const variant = opts.variant || 'default';
  return {
    title: opts.title || (variant === 'danger' ? 'Confirm Action' : 'Confirm'),
    message: opts.message || '',
    confirmLabel: opts.confirmLabel || (variant === 'danger' ? 'Delete' : 'Confirm'),
    cancelLabel: opts.cancelLabel || 'Cancel',
    variant,
  };
}

function normalizePromptOptions(messageOrOptions, defaultValueOrOptions = '', maybeOptions = {}) {
  if (typeof messageOrOptions === 'string') {
    const opts = typeof defaultValueOrOptions === 'object' && defaultValueOrOptions !== null
      ? defaultValueOrOptions
      : maybeOptions;
    const defaultValue = typeof defaultValueOrOptions === 'string' || typeof defaultValueOrOptions === 'number'
      ? String(defaultValueOrOptions)
      : (opts.defaultValue != null ? String(opts.defaultValue) : '');
    return {
      title: opts.title || 'Input Required',
      message: messageOrOptions,
      defaultValue,
      placeholder: opts.placeholder || '',
      inputType: opts.inputType || 'text',
      confirmLabel: opts.confirmLabel || 'OK',
      cancelLabel: opts.cancelLabel || 'Cancel',
      variant: opts.variant || 'default',
      validate: typeof opts.validate === 'function' ? opts.validate : null,
      required: Boolean(opts.required),
    };
  }
  const opts = messageOrOptions || {};
  return {
    title: opts.title || 'Input Required',
    message: opts.message || '',
    defaultValue: opts.defaultValue != null ? String(opts.defaultValue) : '',
    placeholder: opts.placeholder || '',
    inputType: opts.inputType || 'text',
    confirmLabel: opts.confirmLabel || 'OK',
    cancelLabel: opts.cancelLabel || 'Cancel',
    variant: opts.variant || 'default',
    validate: typeof opts.validate === 'function' ? opts.validate : null,
    required: Boolean(opts.required),
  };
}

export function confirmDialog(messageOrOptions, maybeOptions) {
  if (imperativeBridge?.confirm) {
    return imperativeBridge.confirm(messageOrOptions, maybeOptions);
  }
  console.warn('[ConfirmDialog] confirmDialog called before ConfirmDialogProvider mounted.');
  return Promise.resolve(false);
}

export function promptDialog(messageOrOptions, defaultValueOrOptions, maybeOptions) {
  if (imperativeBridge?.prompt) {
    return imperativeBridge.prompt(messageOrOptions, defaultValueOrOptions, maybeOptions);
  }
  console.warn('[ConfirmDialog] promptDialog called before ConfirmDialogProvider mounted.');
  return Promise.resolve(null);
}

export function useConfirm() {
  const ctx = useContext(ConfirmDialogContext);
  if (!ctx) {
    throw new Error('useConfirm must be used within a ConfirmDialogProvider');
  }
  return ctx;
}

export function ConfirmDialogProvider({ children }) {
  const [activeRequest, setActiveRequest] = useState(null);
  const [inputValue, setInputValue] = useState('');
  const [validationError, setValidationError] = useState('');
  const queueRef = useRef([]);
  const activeRef = useRef(null);
  const inputRef = useRef(null);
  const confirmBtnRef = useRef(null);
  const idCounterRef = useRef(0);

  useEffect(() => {
    activeRef.current = activeRequest;
  }, [activeRequest]);

  const showNextOrClear = useCallback(() => {
    const next = queueRef.current.shift() || null;
    activeRef.current = next;
    setActiveRequest(next);
    setValidationError('');
    setInputValue(next?.mode === 'prompt' ? (next.defaultValue ?? '') : '');
  }, []);

  const enqueueRequest = useCallback((request) => {
    return new Promise((resolve) => {
      const entry = {
        ...request,
        id: ++idCounterRef.current,
        resolve,
      };
      if (!activeRef.current) {
        activeRef.current = entry;
        setActiveRequest(entry);
        setValidationError('');
        setInputValue(entry.mode === 'prompt' ? (entry.defaultValue ?? '') : '');
      } else {
        queueRef.current.push(entry);
      }
    });
  }, []);

  const confirm = useCallback((messageOrOptions, maybeOptions) => {
    const opts = normalizeConfirmOptions(messageOrOptions, maybeOptions);
    return enqueueRequest({ mode: 'confirm', ...opts });
  }, [enqueueRequest]);

  const prompt = useCallback((messageOrOptions, defaultValueOrOptions, maybeOptions) => {
    const opts = normalizePromptOptions(messageOrOptions, defaultValueOrOptions, maybeOptions);
    return enqueueRequest({ mode: 'prompt', ...opts });
  }, [enqueueRequest]);

  useEffect(() => {
    imperativeBridge = { confirm, prompt };
    return () => {
      if (imperativeBridge?.confirm === confirm) {
        imperativeBridge = null;
      }
      // Resolve any pending dialogs on unmount so promises never hang
      if (activeRef.current) {
        activeRef.current.resolve(activeRef.current.mode === 'prompt' ? null : false);
        activeRef.current = null;
      }
      while (queueRef.current.length > 0) {
        const pending = queueRef.current.shift();
        pending.resolve(pending.mode === 'prompt' ? null : false);
      }
    };
  }, [confirm, prompt]);

  const handleCancel = useCallback(() => {
    const current = activeRef.current;
    if (!current) return;
    current.resolve(current.mode === 'prompt' ? null : false);
    showNextOrClear();
  }, [showNextOrClear]);

  const handleConfirm = useCallback(() => {
    const current = activeRef.current;
    if (!current) return;
    if (current.mode === 'prompt') {
      if (current.required && !inputValue.trim()) {
        setValidationError('This field is required.');
        inputRef.current?.focus();
        return;
      }
      if (current.validate) {
        const check = current.validate(inputValue);
        if (check === false) {
          setValidationError('Please enter a valid value.');
          inputRef.current?.focus();
          return;
        }
        if (typeof check === 'string' && check.length > 0) {
          setValidationError(check);
          inputRef.current?.focus();
          return;
        }
      }
      current.resolve(inputValue);
      showNextOrClear();
    } else {
      current.resolve(true);
      showNextOrClear();
    }
  }, [inputValue, showNextOrClear]);

  useEffect(() => {
    if (!activeRequest) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeRequest, handleCancel]);

  useEffect(() => {
    if (!activeRequest) return;
    const timer = setTimeout(() => {
      if (activeRequest.mode === 'prompt') {
        inputRef.current?.focus();
        if (activeRequest.defaultValue) {
          inputRef.current?.select();
        }
      } else {
        confirmBtnRef.current?.focus();
      }
    }, 20);
    return () => clearTimeout(timer);
  }, [activeRequest]);

  const contextValue = useMemo(() => ({ confirm, prompt }), [confirm, prompt]);
  const isDanger = activeRequest?.variant === 'danger';

  return (
    <ConfirmDialogContext.Provider value={contextValue}>
      {children}
      {activeRequest && (
        <div
          className="fixed inset-0 z-[10050] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
          onClick={handleCancel}
          role="presentation"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            aria-describedby="confirm-dialog-message"
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 p-5 pb-3">
              <div
                className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center ${
                  isDanger
                    ? 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-400'
                    : 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-400'
                }`}
              >
                {isDanger ? <AlertTriangle className="w-5 h-5" /> : <HelpCircle className="w-5 h-5" />}
              </div>
              <div className="flex-1 min-w-0">
                <h3
                  id="confirm-dialog-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug"
                >
                  {activeRequest.title}
                </h3>
                <p
                  id="confirm-dialog-message"
                  className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line break-words leading-relaxed"
                >
                  {activeRequest.message}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCancel}
                aria-label="Close dialog"
                className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeRequest.mode === 'prompt' && (
              <div className="px-5 pb-3">
                <input
                  ref={inputRef}
                  type={activeRequest.inputType || 'text'}
                  value={inputValue}
                  placeholder={activeRequest.placeholder}
                  onChange={(e) => {
                    setInputValue(e.target.value);
                    if (validationError) setValidationError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConfirm();
                    }
                  }}
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                {validationError && (
                  <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400" role="alert">
                    {validationError}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 py-4 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={handleCancel}
                className="min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                {activeRequest.cancelLabel}
              </button>
              <button
                ref={confirmBtnRef}
                type="button"
                onClick={handleConfirm}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold text-white transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 ${
                  isDanger
                    ? 'bg-red-600 hover:bg-red-700 focus:ring-red-500'
                    : 'bg-emerald-600 hover:bg-emerald-700 focus:ring-emerald-500'
                }`}
              >
                {activeRequest.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmDialogContext.Provider>
  );
}

export default ConfirmDialogProvider;
