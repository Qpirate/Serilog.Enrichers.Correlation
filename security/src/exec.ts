export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ExecRawResult {
  exitCode: number;
  stdout: Uint8Array;
  stderr: string;
}

/** Runs a process to completion with raw stdout. Throws only when the binary cannot be started. */
export async function execRaw(cmd: string[], cwd: string, stdin?: string): Promise<ExecRawResult> {
  const proc = Bun.spawn(cmd, {
    cwd,
    stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { exitCode, stdout: new Uint8Array(stdout), stderr };
}

/** Runs a process to completion with text stdout. Throws only when the binary cannot be started. */
export async function exec(cmd: string[], cwd: string, stdin?: string): Promise<ExecResult> {
  const result = await execRaw(cmd, cwd, stdin);
  return { ...result, stdout: new TextDecoder().decode(result.stdout) };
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
