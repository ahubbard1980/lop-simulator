// One place for "something broke that shouldn't have": the page's own errors,
// a drawing that failed (ErrorBoundary.tsx), a move the rules couldn't take
// (engine/reducer.ts). It's written to the console, and passed on to whoever
// is listening: net/errorLog.ts keeps a record of them in the database.

type Sink = (where: string, error: unknown) => void;
let sink: Sink | null = null;

export function setReportSink(next: Sink | null) {
  sink = next;
}

export function reportError(where: string, error: unknown) {
  console.error(`[${where}]`, error);
  try {
    sink?.(where, error);
  } catch {
    /* reporting a problem must never be one */
  }
}

/** Runs `f`; if it throws, that's reported and goes no further. For effects that only draw or play something. */
export function safely<A extends unknown[]>(where: string, f: (...args: A) => void): (...args: A) => void {
  return (...args) => {
    try {
      f(...args);
    } catch (error) {
      reportError(where, error);
    }
  };
}
