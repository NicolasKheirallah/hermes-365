/**
 * Shared CLI-argument guards. Kept in a leaf module (audit ARCH-8) so the
 * ops bridges no longer import values from hermes-cli-bridge.ts while it
 * imports them — the former mutual value-import cycle only worked because
 * function declarations hoist.
 */

export function assertSafeSlug(slug: string): void {
  // First char may not be "-": a leading dash turns the value into an option
  // for argparse/git instead of the intended positional.
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(slug)) {
    throw new Error(`Unsafe Hermes identifier rejected: ${slug}`);
  }
}

/** Rejects values a CLI would parse as flags instead of positional text. */
export function assertNoLeadingDash(value: string, label: string): void {
  if (value.startsWith("-")) {
    throw new Error(`Unsafe ${label} rejected: values must not start with "-"`);
  }
}
