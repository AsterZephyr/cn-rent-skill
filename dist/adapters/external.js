import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
export function resolveExecutable(name) {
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
            }
            catch {
                // continue
            }
        }
    }
    return null;
}
export function runJsonCli(binPath, args, timeoutMs = 90000) {
    return new Promise((resolve) => {
        execFile(binPath, args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
            const out = (stdout || "").trim();
            const codeNum = err && typeof err.code === "number"
                ? Number(err.code)
                : err
                    ? 1
                    : 0;
            if (err && err.killed) {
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
                const parsed = JSON.parse(out);
                if (typeof parsed.ok === "boolean") {
                    resolve({
                        exitCode: codeNum,
                        ok: parsed.ok,
                        data: parsed.data,
                        error: parsed.error,
                    });
                    return;
                }
                resolve({ exitCode: codeNum, ok: codeNum === 0, data: parsed });
            }
            catch (parseErr) {
                resolve({
                    exitCode: codeNum || 1,
                    ok: false,
                    error: {
                        code: "invalid_json",
                        message: `${parseErr instanceof Error ? parseErr.message : String(parseErr)}: ${out.slice(0, 180)}`,
                    },
                });
            }
        });
    });
}
