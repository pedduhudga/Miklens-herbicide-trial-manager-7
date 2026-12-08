/**
 * Lightweight dev-gated logger.
 * Debug/log messages only emit when `import.meta.env?.DEV` is truthy.
 * Warnings and errors always pass through.
 */
const isDev = () => {
  try {
    return Boolean(import.meta.env?.DEV);
  } catch {
    return false;
  }
};

export const logger = {
  log: (...args) => {
    if (isDev()) console.log(...args);
  },
  debug: (...args) => {
    if (isDev()) console.debug(...args);
  },
  info: (...args) => {
    if (isDev()) console.info(...args);
  },
  warn: (...args) => {
    console.warn(...args);
  },
  error: (...args) => {
    console.error(...args);
  },
};

export default logger;
