// Minimal type declarations for bun:test so `bun run typecheck` doesn't
// complain about missing module. Bun's runtime exposes these for free; the
// types just aren't shipped in the default install. This is sufficient for
// the test API we use (describe / it / expect / beforeEach + matchers).

declare module "bun:test" {
  type AnyFn = (...args: never[]) => unknown;

  export function describe(name: string, fn: () => void): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
  export function beforeEach(fn: () => void | Promise<void>): void;
  export function afterEach(fn: () => void | Promise<void>): void;
  export function beforeAll(fn: () => void | Promise<void>): void;
  export function afterAll(fn: () => void | Promise<void>): void;

  type Expectation<T> = {
    toBe(expected: T): void;
    toEqual(expected: unknown): void;
    toBeNull(): void;
    toBeUndefined(): void;
    toBeDefined(): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toContain(expected: unknown): void;
    toHaveLength(length: number): void;
    toBeGreaterThan(n: number): void;
    toBeGreaterThanOrEqual(n: number): void;
    toBeLessThan(n: number): void;
    toBeLessThanOrEqual(n: number): void;
    toMatch(re: RegExp | string): void;
    toThrow(message?: string | RegExp): void;
    toHaveBeenCalled(): void;
    toHaveBeenCalledTimes(n: number): void;
    not: Expectation<T>;
    rejects: {
      toThrow(message?: string | RegExp): Promise<void>;
    };
    resolves: Expectation<T>;
  };

  export function expect<T = unknown>(actual: T): Expectation<T>;
}

// Minimal Bun runtime globals used by tests (Bun.spawn, Bun.file).
// The full Bun types ship via @types/bun; we keep just what tests use.
type BunSpawnStdio = "pipe" | "ignore" | "inherit";
interface BunSpawnOptions {
  stdin?: BunSpawnStdio;
  stdout?: BunSpawnStdio;
  stderr?: BunSpawnStdio;
}
interface BunSubprocess {
  stdin: { write(chunk: Uint8Array | string): void; end(): Promise<void> };
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
  exitCode: number | null;
}
interface BunFileHandle {
  exists(): Promise<boolean>;
}
declare const Bun: {
  spawn(cmd: string[], opts?: BunSpawnOptions): BunSubprocess;
  file(path: string): BunFileHandle;
};
