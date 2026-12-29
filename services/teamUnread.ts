/**
 * What has happened in Team Chat since this person last opened it, for the home card's bubble:
 * others' new posts, new replies on their jobs, and unread private messages. Counted from
 * SmartOps, not the notification tray, so it is right even after alerts are swiped away or
 * the phone was off. The "last opened" time is kept on the phone, one per user, and is the
 * server's own time of the newest thing shown (the phone's clock is not trusted).
 */

import * as SecureStore from 'expo-secure-store';

import { displayName } from '@/components/team/chatUi';
import { DirectConversation, Job, team, direct } from '@/services/teamApi';

export type TeamUnread = { count: number; latest: string };

const PAGES = 3; // of the feed, 50 posts each: more than that shows as 99+ anyway

const key = async () => {
    const user = (await SecureStore.getItemAsync('user_id')) || 'me';
    return `team_opened_at_${user.replace(/[^\w.-]/g, '_')}`;
};

const time = (iso?: string | null) => (iso ? Date.parse(iso) || 0 : 0);

/** The time of the newest thing among these posts and private conversations. */
function newest(jobs: Job[], chats: DirectConversation[]): number {
    return Math.max(0, ...jobs.map(j => Math.max(time(j.created_at), time(j.last_reply_at))), ...chats.map(c => time(c.last_at)));
}

let saving: Promise<void> = Promise.resolve(); // one save at a time, so an older one never wins

/** Team Chat was opened and showed these: they no longer count. Never moves backwards. */
export function markTeamSeen(jobs: Job[], chats: DirectConversation[] = []): Promise<void> {
    const at = newest(jobs, chats);
    saving = saving.catch(() => undefined).then(async () => {
        if (!at) return;
        const k = await key();
        if (at > Number(await SecureStore.getItemAsync(k) || 0)) await SecureStore.setItemAsync(k, String(at));
    });
    return saving;
}

/** Null when it cannot be worked out (offline, not signed in). */
export async function readTeamUnread(): Promise<TeamUnread | null> {
    const [first, dms, people] = await Promise.all([team.jobs('feed'), direct.conversations(), team.people()]);
    if (!first.ok || !dms.ok || !people.ok) return null;
    const chats = dms.data.conversations;
    const seen = Number(await SecureStore.getItemAsync(await key()) || 0);
    if (!seen) { // first time on this phone: start from here, no backlog
        await markTeamSeen(first.data.jobs, chats);
        return { count: 0, latest: '' };
    }

    const jobs = [...first.data.jobs];
    let before = first.data.next_before;
    for (let page = 1; page < PAGES && before && time(jobs[jobs.length - 1]?.created_at) > seen; page++) {
        const more = await team.jobs('feed', before);
        if (!more.ok) break;
        jobs.push(...more.data.jobs);
        before = more.data.next_before;
    }

    const me = people.data.me.id;
    let count = 0;
    let latest = { at: 0, line: '' };
    const add = (n: number, at: number, line: string) => {
        count += n;
        if (at > latest.at) latest = { at, line };
    };
    for (const j of jobs) {
        if (time(j.created_at) > seen && j.author.id !== me && !j.deleted) {
            add(1, time(j.created_at), `${displayName(j.author.name)}: ${j.body?.trim() || j.kind_label || 'New post'}`);
        }
        if (time(j.last_reply_at) > seen && (j.author.id === me || j.assignee?.id === me)) {
            add(1, time(j.last_reply_at), 'New reply on your job');
        }
    }
    for (const c of chats) {
        if (!c.from_me && c.unread > 0 && time(c.last_at) > seen) {
            add(c.unread, time(c.last_at), `${displayName(c.name)}: ${c.last_text || 'New message'}`);
        }
    }
    return { count, latest: latest.line };
}
