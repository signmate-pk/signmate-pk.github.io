import type { PersonalBaseline } from "../src/personal/evaluate";

export function personalBackupPath(): string | null;
export function baselinePath(backup: string): string;
export function readBackupBlob(backup: string): Promise<Blob>;
export function readBaseline(backup: string): Promise<PersonalBaseline | null>;
export function writeBaseline(backup: string, baseline: PersonalBaseline): Promise<string>;
