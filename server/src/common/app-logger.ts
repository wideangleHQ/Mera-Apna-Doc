import { ConsoleLogger, LogLevel, Logger } from '@nestjs/common';

const LEVELS: LogLevel[] = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'];

/**
 * The process logger for the API and the worker (Phase 16). Read straight from process.env because it is needed
 * before Nest's ConfigModule exists; values are also validated by envSchema.
 *  - LOG_FORMAT=json  → one JSON object per line (level, timestamp, context, message, pid): what CloudWatch / Loki /
 *                       any log shipper ingests. Default "text" (coloured, for development).
 *  - LOG_LEVEL        → minimum level: fatal | error | warn | log (default) | debug | verbose.
 * The application never logs request bodies, tokens or personal data (see request-context.ts).
 */
export function createAppLogger(): ConsoleLogger {
  const json = (process.env.LOG_FORMAT ?? 'text') === 'json';
  const min = (process.env.LOG_LEVEL ?? 'log') as LogLevel;
  const cut = LEVELS.indexOf(LEVELS.includes(min) ? min : 'log');
  return new ConsoleLogger({ json, colors: !json, logLevels: LEVELS.slice(0, cut + 1) });
}

/** Last-resort handlers: log, then let the platform restart the process on an uncaught exception. */
export function installProcessHandlers(name: string): void {
  const logger = new Logger(name);
  process.on('unhandledRejection', (reason) => {
    logger.error(`Unhandled promise rejection: ${reason instanceof Error ? reason.stack : String(reason)}`);
  });
  process.on('uncaughtException', (err) => {
    logger.fatal(`Uncaught exception: ${err.stack ?? err.message}`);
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 100).unref();
  });
}
