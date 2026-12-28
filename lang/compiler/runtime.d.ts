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
declare const providerBrand: unique symbol;
export interface Provider<S extends string, N extends string = never> {
  readonly [providerBrand]: [S, N];
}
export type Supply<S extends string> = { [K in S]: Provider<K, string> };
export type Dependencies<T> = T[keyof T] extends Provider<string, infer N> ? N : never;
export declare const real_clock: Provider<"Clock">;
export declare const real_console: Provider<"Console">;
export declare const real_js: Provider<"Js">;
export declare class CrkCancelled extends Error {}
export declare class CrkStopped extends Error {}
export declare class CrkDefect extends Error {}
