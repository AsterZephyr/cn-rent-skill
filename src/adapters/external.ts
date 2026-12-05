import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

export function resolveExecutable(name: string): string | null {
  const isWin = process.platform === "win32";
  const exts = isWin ? [".exe", ".cmd", ".bat", ""] : [""];
  const pathDirs = (process.env.PATH || "").split(delimiter).filter(Boolean);
  const extraDirs = isWin
    ? [join(homedir(), ".kimi-webbridge", "bin")]
    : [
        join(homedir(), ".local", "bin"),
        join(homedir(), ".kimi-webbridge", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
      ];

  for (const dir of [...pathDirs, ...extraDirs]) {
    for (const ext of exts) {
      const full = join(dir, `${name}${ext}`);
      try {
        accessSync(full, isWin ? constants.F_OK : constants.X_OK);
        return full;
      } catch {
        // continue
      }
    }
  }
  return null;
}

export interface JsonCliResult {
  exitCode: number;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
}

export function runJsonCli(
  binPath: string,
  args: string[],
  timeoutMs = 90000,
): Promise<JsonCliResult> {
  return new Promise((resolve) => {
    execFile(
      binPath,
      args,
      { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = (stdout || "").trim();
        const codeNum =
          err && typeof (err as NodeJS.ErrnoException).code === "number"
            ? Number((err as NodeJS.ErrnoException).code)
            : err
              ? 1
              : 0;
        if (err && (err as { killed?: boolean }).killed) {
          resolve({
            exitCode: 124,
            ok: false,
            error: { code: "timeout", message: `command timed out after ${timeoutMs / 1000}s` },
          });
          return;
        }
        if (!out) {
          resolve({
            exitCode: codeNum || 1,
            ok: false,
            error: {
              code: "empty_output",
              message: (stderr || "").trim() || `exit code ${codeNum} with empty stdout`,
            },
          });
          return;
        }
        try {
          const parsed = JSON.parse(out) as Record<string, unknown>;
          if (typeof parsed.ok === "boolean") {
            resolve({
              exitCode: codeNum,
              ok: parsed.ok,
              data: parsed.data as Record<string, unknown> | undefined,
              error: parsed.error as { code: string; message: string } | undefined,
            });
            return;
          }
          resolve({ exitCode: codeNum, ok: codeNum === 0, data: parsed });
        } catch (parseErr) {
          resolve({
            exitCode: codeNum || 1,
            ok: false,
            error: {
              code: "invalid_json",
              message: `${parseErr instanceof Error ? parseErr.message : String(parseErr)}: ${out.slice(0, 180)}`,
            },
          });
        }
      },
    );
  });
}
