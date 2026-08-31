import "server-only";

// One place for server-side logging, replacing the fourteen bare `console.*`
// calls that were scattered across actions, routes, and the AI chain.
//
// Deliberately thin. There is no log aggregator wired up and no request-id
// plumbing, so a structured-logging dependency would be ceremony around
// `console` either way. What this buys is a seam: when a sink does arrive, it
// arrives here instead of in fourteen files.
//
// The shape is fixed — a scope, a message, and a context object — because the
// existing calls already settled into that shape by hand. `[unlinkGoogle]
// failed { status, code, message }` was written three separate times before
// anything asked for it.

type LogContext = Record<string, unknown>;

function emit(
  level: "info" | "warn" | "error",
  scope: string,
  message: string,
  context?: LogContext,
) {
  const line = `[${scope}] ${message}`;

  if (context && Object.keys(context).length > 0) {
    console[level](line, context);
    return;
  }

  console[level](line);
}

/**
 * A logger bound to one subsystem.
 *
 * Scoped rather than global so the prefix cannot drift: every call site in a
 * module shares one name, and renaming the subsystem is one edit.
 */
export function createLogger(scope: string) {
  return {
    info: (message: string, context?: LogContext) =>
      emit("info", scope, message, context),
    warn: (message: string, context?: LogContext) =>
      emit("warn", scope, message, context),
    error: (message: string, context?: LogContext) =>
      emit("error", scope, message, context),
  };
}

export type Logger = ReturnType<typeof createLogger>;
