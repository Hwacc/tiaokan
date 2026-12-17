declare module 'node:module' {
  export function registerHooks(hooks: {
    resolve: (
      specifier: string,
      context: { parentURL?: string },
      nextResolve: (
        specifier: string,
        context?: { parentURL?: string },
      ) => { url: string } | Promise<{ url: string }>,
    ) => { url: string } | Promise<{ url: string }>;
  }): void;
}

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
};

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readdirSync(path: string): string[];
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function writeFileSync(path: string, data: string, encoding: 'utf8'): void;
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}

declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { encoding: 'utf8'; cwd?: string; stdio?: string[] }): string;
}
