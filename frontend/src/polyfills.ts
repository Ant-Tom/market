// Run-first polyfills for the Solana stack. Importing this file as the very
// first thing in main.tsx (before any other import) ensures every transitive
// dependency that touches `Buffer`, `global`, or `process` at module load
// time finds them available.
import { Buffer } from "buffer";

const g = globalThis as unknown as {
  Buffer: typeof Buffer;
  global: typeof globalThis;
  process: { env: Record<string, string | undefined> };
};

if (!g.Buffer) g.Buffer = Buffer;
if (!g.global) g.global = globalThis;
if (!g.process) g.process = { env: {} };
