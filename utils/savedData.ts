/**
 * What a screen showed last time, kept on the phone so a cold start can show it at
 * once while ERPNext is still answering. Each file records whose data it is and is
 * only read back for that person; signing out deletes them all.
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';

export type SavedKey = 'home' | 'quotations' | 'sales_orders' | 'my_orders';
const KEYS: SavedKey[] = ['home', 'quotations', 'sales_orders', 'my_orders'];

const file = (key: SavedKey) => `${FileSystem.documentDirectory}last_${key}.json`;
const userId = async () => ((await SecureStore.getItemAsync('user_id')) || '').toLowerCase();

export async function saveData<T>(key: SavedKey, data: T): Promise<void> {
    try {
        const user = await userId();
        if (!user) return; // signed out while the data was on its way
        await FileSystem.writeAsStringAsync(file(key), JSON.stringify({ user, savedAt: Date.now(), data }));
    } catch { /* only a shortcut for next time */ }
}

export async function readData<T>(key: SavedKey): Promise<{ savedAt: number; data: T } | null> {
    try {
        const user = await userId();
        const saved = JSON.parse(await FileSystem.readAsStringAsync(file(key)));
        return user && saved.user === user ? saved : null;
    } catch {
        return null; // nothing saved yet
    }
}

export async function clearSavedData(): Promise<void> {
    await Promise.all(KEYS.map(k => FileSystem.deleteAsync(file(k), { idempotent: true }).catch(() => undefined)));
}

/** "14:05" for today, "29 Dec, 14:05" for older data. */
export function savedLabel(at: number): string {
    const when = new Date(at);
    const time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (when.toDateString() === new Date().toDateString()) return time;
    return `${when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
}
