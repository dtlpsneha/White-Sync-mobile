/**
 * outstanding.ts — Total Outstanding, salesperson by salesperson. Read-only.
 *
 * The same source and sum as the Outstanding PDF: the "Tally Customer Bills" note in ERP, where
 * a customer's balance is the pending bills of ₹1 or more plus what is not set against a bill.
 */

import { listDocs, loadExecutiveMap, normKey } from '@/services/tallyData';
import { getOwnRestrictedExecutiveName } from '@/services/dailySalesReportApi';
import { onSessionEnd } from '@/utils/sessionCache';

export const UNASSIGNED = 'Unassigned';

export interface Bill {
    /** 'YYYY-MM-DD' */
    date: string;
    ref: string;
    pending: number;
    overdueDays: number;
}

export interface CustomerBills {
    key: string;
    name: string;
    salesperson: string;
    bills: Bill[];
    /** Balance not in the bills: negative = money on account, not yet adjusted. */
    onAccount: number;
}

export interface Outstanding {
    /** When the Tally figures were last written to ERP, 'YYYY-MM-DD'. */
    asOf: string;
    /** The salesperson this login is limited to; null = may see every customer. */
    ownName: string | null;
    rows: CustomerBills[];
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

// The last figures read, kept for this sign-in so reopening the screen is instant.
// Pull to refresh reads ERP again.
let cached: Outstanding | null = null;
onSessionEnd(() => { cached = null; });

export async function loadOutstanding(fresh = false): Promise<Outstanding> {
    if (cached && !fresh) return cached;
    // The Customer list is read once and used for both names and salespeople. If it cannot
    // be read the screen shows an error, rather than every customer as "Unassigned".
    const [notes, customers, ownName] = await Promise.all([
        listDocs('Note', ['content', 'modified'], [['title', '=', 'Tally Customer Bills']]),
        listDocs('Customer', ['name', 'customer_name', 'sales_executive', 'disabled']),
        getOwnRestrictedExecutiveName(),
    ]);
    const executives = await loadExecutiveMap(customers);
    if (!notes[0]?.content) throw new Error('The Tally pending bills are not in ERP, or this login cannot read them.');
    const records: Record<string, any> = JSON.parse(notes[0].content);

    const names: Record<string, string> = {};
    customers.forEach((c: any) => {
        const label = c.customer_name || c.name;
        names[normKey(c.name)] ??= label;
        names[normKey(label)] ??= label;
    });

    let rows: CustomerBills[] = Object.entries(records).map(([key, rec]) => ({
        key,
        name: names[key] || rec?.name || key.toUpperCase(),
        salesperson: executives[key] || UNASSIGNED,
        // [date, ref, opening amount, pending amount, overdue days, due on]
        bills: (rec?.bills || [])
            .filter((b: any[]) => Math.abs(b[3]) >= 1)
            .map((b: any[]) => ({ date: String(b[0]).slice(0, 10), ref: String(b[1]), pending: Number(b[3]), overdueDays: Number(b[4]) || 0 })),
        onAccount: round2(Number(rec?.diff || 0)),
    }));
    // A salesperson is given their own customers only; one with no match sees none, never all.
    if (ownName) rows = rows.filter(r => normKey(r.salesperson) === normKey(ownName));

    cached = { asOf: String(notes[0].modified || '').slice(0, 10), ownName, rows };
    return cached;
}

/** Indian financial year of a date: 2026-05-10 → '2026-27'. */
export function financialYear(date: string) {
    const y = Number(date.slice(0, 4));
    const start = Number(date.slice(5, 7)) >= 4 ? y : y - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Month numbers in financial-year order: April first. */
export const FY_MONTHS = ['04', '05', '06', '07', '08', '09', '10', '11', '12', '01', '02', '03'];
export const MONTH_NAMES: Record<string, string> = {
    '01': 'January', '02': 'February', '03': 'March', '04': 'April', '05': 'May', '06': 'June',
    '07': 'July', '08': 'August', '09': 'September', '10': 'October', '11': 'November', '12': 'December',
};
