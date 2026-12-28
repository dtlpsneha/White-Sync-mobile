/**
 * Public Team Chat posts while the app is open: each check compares the feed with the one before,
 * and tells the phone about a post from someone else that is new since then.
 *
 * The first check of a login only learns what is already there (no flood of old posts). Posts
 * the server pushes are not sent again here: the phone already has them in its tray. Only a
 * polling screen can do this, so an alert arrives while Team Chat is polling (the app is open).
 */

import { displayName } from '@/components/team/chatUi';
import { notificationService } from '@/services/NotificationService';
import { Job } from '@/services/teamApi';
import { onSessionEnd } from '@/utils/sessionCache';

const SNIPPET = 140;
const TEAM_THREAD = 'team-chat';

let known: Set<string> | null = null; // post ids in the previous check (null: no check yet this login)

onSessionEnd(() => { known = null; });

/**
 * Announces the posts in this check that are new and from someone else.
 * `meId` is me: without it (people not loaded yet) nothing is announced, so my own posts never are.
 * `viewing`: the chat is on screen, so the new post is already in front of me and gets no alert.
 */
export function announceFeed(jobs: Job[], meId: string | undefined, viewing: boolean): void {
    const before = known;
    known = new Set(jobs.map(j => j.id));
    if (!before || !meId || viewing) return; // first look, unknown me, or on screen: learn only
    // WhatsApp style: one "Team Chat" group, each post as "Name: text", so the tray stacks them.
    for (const j of jobs) {
        if (before.has(j.id) || j.deleted || j.author.id === meId) continue;
        const text = j.body?.trim() || j.kind_label || 'New post';
        const shown = text.length > SNIPPET ? `${text.slice(0, SNIPPET)}…` : text;
        notificationService.postLocalNotification(
            'Team Chat',
            `${displayName(j.author.name)}: ${shown}`,
            { teamJobId: j.id },
            'default',
            TEAM_THREAD,
        ).catch(() => undefined);
    }
}
