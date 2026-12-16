/* Minimal structured logger — no external dependency. */
type Level = 'debug' | 'info' | 'warn' | 'error';

const colors: Record<Level, string> = {
  debug: '\x1b[90m',
  info: '\x1b[36m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
};
const reset = '\x1b[0m';

const shouldLog = (level: Level) => {
  if (process.env.NODE_ENV === 'test' && level !== 'error') return false;
  if (process.env.NODE_ENV === 'production' && level === 'debug') return false;
  if (process.env.LOG_LEVEL === 'silent') return false;
  return true;
};

function write(level: Level, message: string, meta?: unknown) {
  if (!shouldLog(level)) return;
  const time = new Date().toISOString();
  const line = `${colors[level]}${level.toUpperCase().padEnd(5)}${reset} ${time} ${message}`;
  // Library error objects can carry authorization headers or connection data.
  if (meta !== undefined && process.env.NODE_ENV !== 'production') {
    console[level === 'debug' ? 'log' : level](line, meta);
  } else {
    console[level === 'debug' ? 'log' : level](line);
  }
}

export const logger = {
  debug: (msg: string, meta?: unknown) => write('debug', msg, meta),
  info: (msg: string, meta?: unknown) => write('info', msg, meta),
  warn: (msg: string, meta?: unknown) => write('warn', msg, meta),
  error: (msg: string, meta?: unknown) => write('error', msg, meta),
};
