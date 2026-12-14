/**
 * Dispatch Entry -- the ERPNext page of the same name, from the phone.
 *
 * ERPNext's own rules decide what is allowed (Server Scripts "Dispatch Entry Validate" and
 * "Dispatch Entry Before Submit"): one entry per submitted Sales Invoice, items taken from the
 * invoice, and a Stock Manager to submit when quantities differ. Their messages are shown as
 * they are, so the app never has its own, different copy of a rule.
 *
 * After a submit the order is marked Dispatched in My Orders and Team Chat is told, the same
 * as the "Mark as Dispatched" button there.
 */
import * as SecureStore from 'expo-secure-store';

import { tellTeamDispatched } from '@/components/orders/dispatchPost';
import { apiUrl } from '@/constants/config';
import { escapeLike } from '@/services/frappeSearch';
import { team } from '@/services/teamApi';
import { apiGet, apiPost, apiPut } from '@/utils/api';
import { parseFrappeError } from '@/utils/frappeError';

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export interface InvoiceHit { name: string; voucher_number?: string; customer_name?: string; posting_date: string; grand_total: number }
export interface DispatchLine { item_code: string; item_name: string; uom: string; expected_qty: number; dispatched_qty: number }
export interface DispatchDoc {
    name?: string;
    docstatus?: number;
    sales_invoice: string;
    voucher_number?: string;
    customer?: string;
    posting_date?: string;
    vehicle_no?: string;
    transporter?: string;
    lr_no?: string;
    remarks?: string;
    has_mismatch?: number;
    dispatched_by?: string;
    dispatched_on?: string;
    items: DispatchLine[];
}
export interface DispatchRow {
    name: string; docstatus: number; voucher_number?: string; customer?: string; vehicle_no?: string;
    total_expected: number; total_dispatched: number; has_mismatch: number; creation: string;
}

const cookies = () => SecureStore.getItemAsync('session_cookies');
const resource = (doctype: string, name?: string) =>
    apiUrl(`/api/resource/${encodeURIComponent(doctype)}${name ? `/${encodeURIComponent(name)}` : ''}`);
const query = (params: Record<string, unknown>) => Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(typeof v === 'string' ? v : JSON.stringify(v))}`).join('&');

function answer<T>(res: { ok: boolean; status: number; data: any }, pick: (d: any) => T): Result<T> {
    if (res.ok && res.data) return { ok: true, data: pick(res.data) };
    if (res.status === 0) return { ok: false, error: 'Cannot reach ERPNext — check the internet connection.' };
    return { ok: false, error: parseFrappeError(res.data, `ERPNext answered ${res.status}`) };
}

const list = async <T>(doctype: string, params: Record<string, unknown>): Promise<Result<T[]>> =>
    answer(await apiGet(`${resource(doctype)}?${query(params)}`, await cookies()), d => d.data as T[]);

export const dispatchApi = {
    entries: () => list<DispatchRow>('Dispatch Entry', {
        fields: ['name', 'docstatus', 'voucher_number', 'customer', 'vehicle_no', 'total_expected', 'total_dispatched', 'has_mismatch', 'creation'],
        filters: [['docstatus', '<', 2]], order_by: 'creation desc', limit_page_length: '50',
    }),

    searchInvoices: (text: string) => {
        const like = `%${escapeLike(text.trim())}%`;
        return list<InvoiceHit>('Sales Invoice', {
            fields: ['name', 'voucher_number', 'customer_name', 'posting_date', 'grand_total'],
            filters: [['docstatus', '=', 1], ['is_return', '=', 0]],
            ...(text.trim() ? { or_filters: [['voucher_number', 'like', like], ['customer_name', 'like', like], ['name', 'like', like]] } : {}),
            order_by: 'posting_date desc, creation desc', limit_page_length: '30',
        });
    },

    /** The entry an invoice already has, if any (ERPNext allows only one). */
    entryFor: async (invoice: string): Promise<Result<string | null>> => {
        const r = await list<{ name: string }>('Dispatch Entry', {
            fields: ['name'], filters: [['sales_invoice', '=', invoice], ['docstatus', '<', 2]], limit_page_length: '1',
        });
        return r.ok ? { ok: true, data: r.data[0]?.name ?? null } : r;
    },

    /** A new, unsaved entry for an invoice: its items, summed per item as ERPNext does. */
    fromInvoice: async (name: string): Promise<Result<DispatchDoc>> =>
        answer(await apiGet(resource('Sales Invoice', name), await cookies()), d => {
            const inv = d.data;
            const lines = new Map<string, DispatchLine>();
            for (const i of inv.items ?? []) {
                const line = lines.get(i.item_code)
                    ?? { item_code: i.item_code, item_name: i.item_name, uom: i.uom, expected_qty: 0, dispatched_qty: 0 };
                line.expected_qty += Number(i.qty || 0);
                lines.set(i.item_code, line);
            }
            return {
                sales_invoice: inv.name, voucher_number: inv.voucher_number, customer: inv.customer,
                posting_date: inv.posting_date, items: [...lines.values()],
            };
        }),

    entry: async (name: string): Promise<Result<DispatchDoc>> =>
        answer(await apiGet(resource('Dispatch Entry', name), await cookies()), d => d.data as DispatchDoc),

    /** Create or update the draft. */
    save: async (doc: DispatchDoc): Promise<Result<DispatchDoc>> => {
        const body = {
            sales_invoice: doc.sales_invoice,
            vehicle_no: doc.vehicle_no ?? '', transporter: doc.transporter ?? '',
            lr_no: doc.lr_no ?? '', remarks: doc.remarks ?? '',
            items: doc.items.map(l => ({ item_code: l.item_code, dispatched_qty: l.dispatched_qty })),
        };
        const res = doc.name
            ? await apiPut(resource('Dispatch Entry', doc.name), body, await cookies())
            : await apiPost(resource('Dispatch Entry'), body, await cookies());
        return answer(res, d => d.data as DispatchDoc);
    },

    submit: async (name: string): Promise<Result<DispatchDoc>> =>
        answer(await apiPut(resource('Dispatch Entry', name), { docstatus: 1 }, await cookies()), d => d.data as DispatchDoc),

    /** What a scanned label is: {} when ERPNext does not know it. */
    barcode: async (code: string): Promise<Result<{ item_code?: string; item_name?: string }>> =>
        answer(await apiGet(apiUrl(`/api/method/white_erp.barcodes.resolve_barcode?${query({ barcode: code })}`), await cookies()),
            d => d.message ?? {}),

    /**
     * Marks the order behind this Sales Invoice as Dispatched in My Orders and tells Team Chat.
     * Safe to run again: an order already Dispatched or Delivered is left alone, with no new post.
     * Returns what happened, in words for the person.
     */
    markOrderDispatched: async (invoice: string): Promise<Result<string>> => {
        const found = await list<{ name: string }>('External Sales Invoice', {
            fields: ['name'], filters: [['sales_invoice_linked', '=', invoice]], limit_page_length: '1',
        });
        if (!found.ok) return found;
        const esi = found.data[0]?.name;
        if (!esi) return { ok: false, error: 'This invoice has no Tally invoice linked, so My Orders cannot be updated.' };
        const now = await team.invoice(esi);
        if (!now.ok) return { ok: false, error: now.error };
        if (now.data.row.status !== 'invoice_generated') return { ok: true, data: 'My Orders already shows it as sent.' };
        const marked = await team.readyToDispatch(esi, true);
        if (!marked.ok) return { ok: false, error: marked.error };
        const told = await tellTeamDispatched(marked.data.row);
        return { ok: true, data: told ? 'My Orders is Dispatched and Team Chat is told.' : 'My Orders is Dispatched. The Team Chat message did not go.' };
    },
};
