// The few Node calls the worker and its tests make, so type-checking needs no packages.
declare module 'node:fs/promises' {
  export function access(path: string): Promise<void>
  export function mkdir(path: string, options?: { recursive: boolean }): Promise<unknown>
  export function rm(path: string, options: { recursive: boolean }): Promise<void>
  export function writeFile(path: string, text: string, options: { flag: 'a' }): Promise<void>
}
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: string[],
    options: { timeout: number },
    done: (error: Error | null, stdout: string, stderr: string) => void
  ): void
}
declare module 'node:os' {
  export function homedir(): string
}
declare module 'node:path' {
  export function dirname(path: string): string
  export function join(...parts: string[]): string
}
declare const process: {
  platform: string
  execPath: string
  resourcesPath?: string
  env: Record<string, string | undefined>
}
