import type { Plugin } from "vite";

export function isSafeRelativePath(relative: string): boolean;
export function datasetsRoot(projectRoot: string): string;
export function datasetsDevPlugin(): Plugin;
