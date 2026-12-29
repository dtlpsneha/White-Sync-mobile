/**
 * The home bubbles for Quotation Created, Customer PO and My Orders: how many records are new,
 * or have changed status, since this person last opened the card. Read from the same lists the
 * screens show, so permissions are the server's. What was seen is kept in a file per user (the
 * lists are too long for secure storage). The first read on a phone only learns what is there.
 */

import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';

import { apiUrl } from '@/constants/config';
import { team } from '@/services/teamApi';
import { apiPost } from '@/utils/api';

export const LIST_MODULES = ['/quotations', '/sales-orders', '/my-orders'] as const;
export type ListModule = (typeof LIST_MODULES)[number];
export type ListUnread = { count: number; latest: string };

type Item = { id: string; state: string; owner?: string; label: string };

/** The quotation and order lists are large: not downloaded again within this time. */
const FRESH_MS = 2 * 60 * 1000;
const cache = new Map<string, { at: number; items: Item[] }>();

async function erpList(method: string): Promise<Item[] | null> {
    const res = await apiPost<any>(apiUrl(`/api/method/${method}`), {}, await SecureStore.getItemAsync('session_cookies'));
    const rows = res.data?.message?.data;
    if (!res.ok || !res.data?.message?.success || !Array.isArray(rows)) return null;
    return rows.filter(r => r?.name).map(r => {
        const state = String(r.workflow_state || r.status || '');
        return { id: r.name, state, owner: r.owner, label: `${r.customer_name || r.customer || r.name} · ${state}` };
    });
}

async function fetchItems(module: ListModule): Promise<Item[] | null> {
    if (module === '/quotations') return erpList('get_quote_resource');
    if (module === '/sales-orders') return erpList('get_sales_order_resource');
    const r = await team.myOrders();
    if (!r.ok) return null;
    return r.data.rows.map(o => ({
        id: `${o.kind}:${o.name}`,
        state: `${o.status}|${o.lr_count}`,
        label: `${o.customer_name || o.customer} · ${o.status_label}`,
    }));
}

const userId = async () => ((await SecureStore.getItemAsync('user_id')) || 'me').toLowerCase();

async function seenFile(module: ListModule): Promise<string> {
    const safe = `${await userId()}${module}`.replace(/[^\w.-]/g, '_');
    return `${FileSystem.documentDirectory}seen_${safe}.json`;
}

async function readSeen(file: string): Promise<Record<string, string> | null> {
    try {
        return JSON.parse(await FileSystem.readAsStringAsync(file));
    } catch {
        return null; // not written yet
    }
}

async function save(file: string, seen: Record<string, string> | null, items: Item[]): Promise<void> {
    const next = { ...seen, ...Object.fromEntries(items.map(i => [i.id, i.state])) };
    await FileSystem.writeAsStringAsync(file, JSON.stringify(next));
}

async function itemsOf(module: ListModule, again: boolean): Promise<Item[] | null> {
    const key = `${await userId()}${module}`;
    const had = cache.get(key);
    if (had && !again && Date.now() - had.at < FRESH_MS) return had.items;
    const items = await fetchItems(module);
    if (items) cache.set(key, { at: Date.now(), items });
    return items;
}

/** Null when it cannot be worked out (offline, not signed in, no access). */
export async function readListUnread(module: ListModule, again = false): Promise<ListUnread | null> {
    const items = await itemsOf(module, again);
    if (!items) return null;
    const file = await seenFile(module);
    const seen = await readSeen(file);
    if (!seen) {
        await save(file, null, items);
        return { count: 0, latest: '' };
    }
    const me = await userId();
    // Something I created myself is not news to me; a change to its status is.
    const news = items.filter(i => (i.id in seen ? seen[i.id] !== i.state : i.owner?.toLowerCase() !== me));
    return { count: news.length, latest: news[0]?.label ?? '' };
}

/** The card was opened: what is in its list now no longer counts. */
export async function markListSeen(module: ListModule): Promise<void> {
    const items = await itemsOf(module, false);
    if (!items) return;
    const file = await seenFile(module);
    await save(file, await readSeen(file), items);
}
