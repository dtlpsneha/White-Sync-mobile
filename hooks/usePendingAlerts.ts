/**
 * The bubbles on the home cards: how many messages wait in each module, and the latest one.
 * Team Chat is counted from SmartOps (services/teamUnread.ts); Quotation Created, Customer PO
 * and My Orders from their own lists (services/listUnread.ts). Any other module has only its
 * alerts still in the phone's tray. Opening a module's card clears it.
 */

import * as Notifications from 'expo-notifications';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { LIST_MODULES, ListModule, markListSeen, readListUnread } from '@/services/listUnread';
import { readTeamUnread } from '@/services/teamUnread';

export type Pending = { count: number; latest: string; ids: string[] };

/** The home card an alert belongs to, or null for one with no card. */
function moduleOf(data: Record<string, unknown>, title: string): string | null {
    if (data.teamJobId || data.directPersonId) return '/team';
    if (data.incentiveCustomer || data.incentiveRisk) return '/credit-control/incentive-risk';
    if (data.type === 'Sales Order') return '/sales-orders';
    if (data.type === 'Quotation' || data.type === 'quotation' || /quot/i.test(title)) return '/quotations';
    return null;
}

/** One alert can stand for several messages ("Sneha (3 messages)", "2 new posts"). */
function messagesIn(title: string, body: string): number {
    const found = /\((\d+) messages\)/.exec(title) ?? /(\d+) new (?:messages|posts)/.exec(body);
    return found ? Number(found[1]) : 1;
}

async function readTray(): Promise<Record<string, Pending>> {
    const shown = await Notifications.getPresentedNotificationsAsync().catch(() => []);
    const out: Record<string, Pending> = {};
    const seen = new Set<string>();
    for (const n of [...shown].sort((a, b) => b.date - a.date)) { // newest first
        const data = (n.request.content.data ?? {}) as Record<string, unknown>;
        const title = String(n.request.content.title || data.title || '');
        const body = String(n.request.content.body || data.message || '');
        const module = moduleOf(data, title);
        if (!module) continue;
        const card = (out[module] ??= { count: 0, latest: '', ids: [] });
        card.ids.push(n.request.identifier);
        // The same quotation alert can be drawn twice (system and persistent): count it once.
        const same = module === '/quotations' ? `${data.id || title}|${body}` : n.request.identifier;
        if (seen.has(same)) continue;
        seen.add(same);
        card.count += messagesIn(title, body);
        if (!card.latest) {
            const line = body.split('\n').filter(Boolean).pop() ?? '';
            const who = title.replace(/ \(\d+ messages\)$/, '');
            card.latest = !who || who === 'Team Chat' ? line : `${who}: ${line}`;
        }
    }
    return out;
}

type Counted = { count: number; latest: string };

export function usePendingAlerts() {
    const [tray, setTray] = useState<Record<string, Pending>>({});
    // Counts from the server; a module missing here (offline) falls back to the tray.
    const [counted, setCounted] = useState<Record<string, Counted>>({});

    useFocusEffect(useCallback(() => {
        let live = true;
        const take = (module: string) => (got: Counted | null) => {
            if (live && got) setCounted(c => ({ ...c, [module]: got }));
        };
        // Each answers in its own time, so a slow list does not hold back the others.
        const read = (again = false) => {
            readTray().then(t => { if (live) setTray(t); });
            readTeamUnread().then(take('/team')).catch(() => undefined);
            for (const module of LIST_MODULES) readListUnread(module, again).then(take(module)).catch(() => undefined);
        };
        read();
        const app = AppState.addEventListener('change', s => { if (s === 'active') read(); });
        // An alert arriving while the screen is open reaches the tray a moment later.
        const alerts = Notifications.addNotificationReceivedListener(() => { setTimeout(() => read(true), 600); });
        return () => { live = false; app.remove(); alerts.remove(); };
    }, []));

    const pending = useMemo(() => {
        const out: Record<string, Pending> = { ...tray };
        for (const [module, got] of Object.entries(counted)) {
            if (got.count) out[module] = { ...got, ids: tray[module]?.ids ?? [] };
            else delete out[module];
        }
        return out;
    }, [tray, counted]);

    const clear = useCallback((module: string) => {
        for (const id of tray[module]?.ids ?? []) Notifications.dismissNotificationAsync(id).catch(() => undefined);
        setTray(({ [module]: _gone, ...rest }) => rest);
        setCounted(({ [module]: _gone, ...rest }) => rest);
        if ((LIST_MODULES as readonly string[]).includes(module)) {
            markListSeen(module as ListModule).catch(() => undefined);
        }
    }, [tray]);

    return { pending, clear };
}
