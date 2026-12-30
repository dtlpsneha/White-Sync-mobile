/**
 * Expo Router calls this for every incoming link. A file shared into the app from another app
 * arrives as a link with "dataUrl" in it. It is not a page: the root layout asks where the file
 * goes. A cold start opens the usual first screen; a running app stays where it is.
 * Other links are left as they are.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
    if (!path.includes('dataUrl')) return path;
    return initial ? '/' : '';
}
