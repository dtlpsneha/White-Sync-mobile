/**
 * A file shared into White Sync from another app (WhatsApp, Gallery, Files). It waits here until
 * the Team Chat screen opens and offers it in the message box, asking what it is first.
 */

import type { PickedFile } from './teamApi';

let pending: PickedFile | null = null;

export function setSharedFile(file: PickedFile | null): void {
    pending = file;
}

/** Hands the shared file over once; a second call gives nothing. */
export function takeSharedFile(): PickedFile | null {
    const file = pending;
    pending = null;
    return file;
}
