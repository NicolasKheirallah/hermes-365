/**
 * Windows shell-shim spawn helpers shared by the CLI bridge and the kanban
 * watch bridge. Node >= 20 refuses to spawn .bat/.cmd shims without a shell
 * (CVE-2024-27980 hardening); a real .exe spawns directly either way, so only
 * shim paths pay the shell. Args reaching spawn are internal literals plus
 * slug/id values validated upstream (assertSafeSlug and friends).
 */
export function needsWindowsShell(bin: string): boolean {
  return process.platform === "win32" && /\.(bat|cmd)$/i.test(bin);
}

/**
 * Quoting for the win32 shell path: `shell: true` joins argv with spaces and
 * no escaping, so any argument containing a space would split, and cmd
 * metacharacters (& | < > ( ) ^ %), quotes, or newlines would be parsed by
 * cmd.exe instead of reaching the CLI as data. Fail closed on those (an
 * authenticated collaborator's free-text title/body must never become shell
 * syntax); wrap everything else in double quotes. Internal literals and
 * slug/id args never trip the rejection.
 */
export function quoteWindowsShellArgs(args: string[]): string[] {
  return args.map((arg) => {
    if (/[&|<>()^%"\r\n]/.test(arg)) {
      throw new Error(
        'Refusing to spawn the Hermes CLI through a Windows shell shim: an argument contains characters that cannot be quoted safely (& | < > ( ) ^ % " or newline). Use a native hermes.exe install or remove those characters.',
      );
    }
    return `"${arg}"`;
  });
}
