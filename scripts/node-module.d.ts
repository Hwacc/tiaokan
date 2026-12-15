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
