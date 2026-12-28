/**
 * Expo Router calls this for every incoming link. A file shared into the app from another app
 * arrives as a link with "dataUrl" in it: send it to Team Chat, where the file is picked up.
 * Other links are left as they are.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
    return path.includes('dataUrl') ? '/team' : path;
}
