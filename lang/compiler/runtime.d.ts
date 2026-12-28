export interface Options {
  readonly maxFrames?: number;
  readonly print?: (line: string) => void;
}
export declare class Failure extends Error {
  readonly value: { readonly tag: string; readonly args: readonly unknown[] };
}
export declare class FrameLimit extends Error {}
export declare function show(value: unknown): string;
export declare function equal(a: unknown, b: unknown): boolean;
