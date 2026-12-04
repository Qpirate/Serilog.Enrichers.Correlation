export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs a process to completion. Throws only when the binary cannot be started. */
export async function exec(cmd: string[], cwd: string): Promise<ExecResult> {
  const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { exitCode, stdout, stderr };
}

/** Pulls the JSON document out of output that may carry restore warnings around it. */
export function extractJson(output: string, open: "{" | "[" = "{"): unknown {
  const close = open === "{" ? "}" : "]";
  const start = output.indexOf(open);
  const end = output.lastIndexOf(close);
  if (start < 0 || end < start) {
    throw new Error(`no JSON ${open}${close} found in output`);
  }
  return JSON.parse(output.slice(start, end + 1));
}
