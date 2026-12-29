/**
 * A file shared into White Sync from another app (WhatsApp, Gallery, Files). The app asks where
 * it goes, then the file waits here until that screen takes it: Team Chat offers it in the message
 * box, Customer PO attaches it to a new order. A private message goes in two steps: the list asks
 * who ('dm'), then that conversation's message box takes it ('dmThread').
 */

import type { PickedFile } from './teamApi';

export type ShareTarget = 'team' | 'po' | 'quote' | 'dm' | 'dmThread';

let pending: { file: PickedFile; target: ShareTarget } | null = null;
const listeners = new Set<() => void>();

/** Offers the file to the chosen screen; a screen already open takes it straight away. */
export function setSharedFile(file: PickedFile, target: ShareTarget): void {
    pending = { file, target };
    listeners.forEach(tell => tell());
}

/** True while no screen has taken the file yet (so the app has to open one). */
export function hasSharedFile(): boolean {
    return pending !== null;
}

/** Hands the shared file over once, and only to the screen it was meant for. */
export function takeSharedFile(target: ShareTarget): PickedFile | null {
    if (pending?.target !== target) return null;
    const { file } = pending;
    pending = null;
    return file;
}

/** A screen in front listens for a file arriving while it is open. Returns the way to stop. */
export function onSharedFile(tell: () => void): () => void {
    listeners.add(tell);
    return () => { listeners.delete(tell); };
}
