import type { Plugin } from "vite";

export function liveLogFolder(projectRoot: string): string;
export function liveLogFile(folder: string, date?: Date): string;
export function liveLogDevPlugin(): Plugin;
