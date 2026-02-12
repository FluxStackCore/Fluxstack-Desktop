/**
 * TypeScript type definitions for Bun APIs used in FluxStack Desktop
 */

declare global {
  const Bun: {
    version: string;
    env: Record<string, string | undefined>;
    write: (path: string, data: string | Buffer | ArrayBuffer) => Promise<number>;
    file: (path: string) => {
      text: () => Promise<string>;
      json: () => Promise<unknown>;
      exists: () => Promise<boolean>;
      size: number;
    };
  };
}

export {};