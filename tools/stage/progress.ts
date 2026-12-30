// Shows what is being done and for how long. In a terminal, a live line; elsewhere, such as a log, a line per step.

const live = Deno.stderr.isTerminal() && !Deno.env.get("CI");
const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const BAR = 24;

interface Step {
  label: string;
  started: number;
  /** From 0 to 1, for work that can tell. */
  done?: number;
}

const active = new Set<Step>();
let timer: ReturnType<typeof setInterval> | undefined;
let turn = 0;

const write = (text: string) => Deno.stderr.writeSync(new TextEncoder().encode(text));
const clear = () => live && write("\r\x1b[2K");

function clock(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function draw() {
  // The step that takes longest to come is the one that started first.
  const [step] = active;
  if (!step) return;
  const others = active.size > 1 ? ` (+${active.size - 1})` : "";
  const full = Math.round((step.done ?? 0) * BAR);
  const bar = step.done === undefined ? "" : `  ${"█".repeat(full)}${"░".repeat(BAR - full)} ${Math.floor(step.done * 100)}%`;
  const text = `${SPINNER[turn++ % SPINNER.length]} ${step.label}${others}${bar}  ${clock(performance.now() - step.started)}`;
  // A line that wraps cannot be rewritten.
  write(`\r\x1b[2K${text.slice(0, Math.max(Deno.consoleSize().columns - 1, 20))}`);
}

/** Does `work` and shows it. Work that knows how far it is calls `tell` with 0 to 1. Quick steps leave no trace. */
export async function show<T>(label: string, work: (tell: (done: number) => void) => Promise<T>): Promise<T> {
  const step: Step = { label, started: performance.now() };
  active.add(step);
  if (live) timer ??= setInterval(draw, 100);
  const slow = live ? undefined : setTimeout(() => write(`… ${label}\n`), 2000);
  let ok = false;
  try {
    const result = await work((done) => step.done = Math.min(Math.max(done, 0), 1));
    ok = true;
    return result;
  } finally {
    clearTimeout(slow);
    active.delete(step);
    const took = performance.now() - step.started;
    clear();
    if (!ok) write(`✗ ${label}  ${clock(took)}\n`);
    else if (took > 1000) write(`✓ ${label}  ${clock(took)}\n`);
    if (!active.size) {
      clearInterval(timer);
      timer = undefined;
    }
  }
}
