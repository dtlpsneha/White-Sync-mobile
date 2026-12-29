/**
 * Private messages while the app is open: one check reads the conversations, tells the person
 * about anyone whose unread count went up, and hands back the total for the badge.
 *
 * With the app closed, SmartOps' own push tells the phone (its `push.enabled` setting). When that
 * push is already in the tray, this does not announce the same person a second time.
 */

import * as Notifications from 'expo-notifications';

import { displayName } from '@/components/team/chatUi';
import { notificationService } from '@/services/NotificationService';
import { direct, DirectConversations } from '@/services/teamApi';
import { onSessionEnd } from '@/utils/sessionCache';

let last: Record<string, number> | null = null; // unread per person at the previous check
let watching: string | null = null;              // the conversation on screen: no alert for it

onSessionEnd(() => { last = null; watching = null; });

/** The thread screen says which conversation it shows, so a message in it is not also announced. */
export function watchConversation(personId: string | null): void {
    watching = personId;
}

/** Reads the conversations, announces what is new, and returns them (null if the call failed). */
export async function checkDirect(): Promise<DirectConversations | null> {
    const r = await direct.conversations();
    if (!r.ok) return null;
    const now: Record<string, number> = {};
    // People the server has already pushed to this phone's tray.
    const pushed = new Set((await Notifications.getPresentedNotificationsAsync().catch(() => []))
        .filter(n => (n.request.trigger as { type?: string } | null)?.type === 'push')
        .map(n => n.request.content.data?.directPersonId));
    for (const c of r.data.conversations) {
        now[c.person_id] = c.unread;
        if (last && c.unread > (last[c.person_id] ?? 0) && c.person_id !== watching && !pushed.has(c.person_id)) {
            // One alert per person, as WhatsApp does: a newer message replaces the earlier one.
            const text = c.last_text || 'New message';
            notificationService.postLocalNotification(
                displayName(c.name), c.unread > 1 ? `${c.unread} new messages · ${text}` : text,
                { directPersonId: c.person_id }, 'default', undefined, `dm-${c.person_id}`).catch(() => undefined);
        }
    }
    last = now; // the first check only learns what is already waiting: no flood of old alerts
    return r.data;
}
