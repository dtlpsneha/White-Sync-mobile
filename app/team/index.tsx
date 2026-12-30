/**
 * Team Chat — the office group, as the team knows it from WhatsApp, where every post is
 * also a job with a person and a status.
 *
 *   Chat     the group: every post, newest at the bottom, with the message box
 *   For me   open and given to me, oldest first (do the top one next)
 *   Open     everything still open, oldest first
 *   Sent     what I posted that is still open
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator, Alert, AppState, FlatList, KeyboardAvoidingView, Platform, RefreshControl, StyleSheet, Text,
    TouchableOpacity, View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';

import { DayDivider, JobBubble } from '@/components/team/Bubbles';
import { DirectPane } from '@/app/team/direct/index';
import { MediaPane } from '@/app/team/documents';
import Animated, { ReduceMotion, SlideInLeft, SlideInRight, SlideOutLeft, SlideOutRight } from 'react-native-reanimated';
import { JumpToBottom } from '@/components/team/JumpToBottom';
import { CHAT_BG, Quote, SwipeToReply } from '@/components/team/ReplyQuote';
import { onSharedFile, takeSharedFile } from '@/services/shareInbox';
import { dayLabel, displayName, sameDay } from '@/components/team/chatUi';
import { Composer, ComposerChip } from '@/components/team/Composer';
import { JobRow } from '@/components/team/JobRow';
import { SelectionBar } from '@/components/team/SelectionBar';
import { shareMessages } from '@/components/team/shareMessage';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Colors, Radius } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useResponsive } from '@/hooks/useResponsive';
import { checkDirect } from '@/services/directAlerts';
import { notificationService } from '@/services/NotificationService';
import { announceFeed } from '@/services/feedAlerts';
import { markTeamSeen } from '@/services/teamUnread';
import { onSessionEnd } from '@/utils/sessionCache';
import { age, erpSession, Filing, Job, JobView, People, PickedFile, PickedVoice, team } from '@/services/teamApi';
import * as Notifications from 'expo-notifications';
import { isTeamAlert } from '@/utils/notificationTarget';

type Tab = 'chat' | 'mine' | 'open' | 'sent';
const TABS: { tab: Tab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { tab: 'chat', label: 'Chat', icon: 'chatbubbles' },
    { tab: 'mine', label: 'For me', icon: 'person' },
    { tab: 'open', label: 'Open', icon: 'time' },
    { tab: 'sent', label: 'Sent', icon: 'paper-plane' },
];
/** What the page shows: one of the Team Chat tabs, or Direct / Media. */
type Slot = Tab | 'direct' | 'media';
const TAB_ORDER: Slot[] = ['chat', 'mine', 'open', 'sent', 'direct', 'media'];
// The chat checks for new posts this often while it is open. A Team alert, or coming back
// to the app, refreshes at once, so a slower check costs little and saves battery and data.
const POLL_MS = 15000;
const SEEN_KEY = 'team_seen_mine';
/** Posts by the same person this close together sit under one name, as in WhatsApp. */
const GROUP_GAP_MS = 10 * 60 * 1000;

type ChatItem = { type: 'job'; job: Job; showAuthor: boolean } | { type: 'day'; key: string; label: string };

/** What Team Chat showed last for the person signed in: reopening draws it at once, then refreshes. */
const warm: { chat: Job[]; mine: Job[] | null; people: People | null; directUnread: number } = {
    chat: [], mine: null, people: null, directUnread: 0,
};
onSessionEnd(() => { warm.chat = []; warm.mine = null; warm.people = null; warm.directUnread = 0; });

export default function TeamScreen() {
    const router = useRouter();
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    const { ms } = useResponsive();

    // My Orders' "Add LR": open the attach sheet with this invoice picked.
    const { lr, lrNumber } = useLocalSearchParams<{ lr?: string; lrNumber?: string }>();
    const startWith = useMemo<Filing | null>(
        () => (lr ? { doc_type: 'dispatch_lr', details: { invoices: String(lr), invoice_numbers: String(lrNumber || '') } } : null),
        [lr, lrNumber]);
    const [tab, setTab] = useState<Tab>('chat');
    const [chat, setChat] = useState<Job[]>(() => warm.chat);          // newest first
    const [older, setOlder] = useState<string | null>(null);
    const [list, setList] = useState<Job[]>([]);
    const [mine, setMine] = useState<Job[] | null>(() => warm.mine);
    const [people, setPeople] = useState<People | null>(() => warm.people);
    const [error, setError] = useState<string | null>(null);
    // Drawn at once when Team Chat was open before in this sign-in; the spinner only shows the first time.
    const [loading, setLoading] = useState(() => warm.chat.length === 0);
    const [refreshing, setRefreshing] = useState(false);
    const [loadingOlder, setLoadingOlder] = useState(false);
    const [directUnread, setDirectUnread] = useState(() => warm.directUnread);     // private messages waiting for me
    const tabRef = useRef<Tab>('chat'); // the tab a poll that is already running should fill
    const chatRef = useRef<FlatList<ChatItem>>(null);
    const me = people?.me.id;

    // Bumped on login and logout: answers still on their way from the old session are dropped.
    const session = useRef(0);
    const [sessionTick, setSessionTick] = useState(0);

    const peopleLoaded = useRef(false);
    const meRef = useRef<string | undefined>(undefined); // my id, for the feed alerts (no re-render needed)
    const focusedRef = useRef(false);                    // this screen is in focus
    const loadPeople = useCallback(() => {
        const gen = session.current;
        team.people().then(r => {
            if (r.ok && gen === session.current) { peopleLoaded.current = true; meRef.current = r.data.me.id; setPeople(r.data); warm.people = r.data; }
        });
    }, []);

    const loadChat = useCallback(async () => {
        const gen = session.current;
        const r = await team.jobs('feed');
        if (gen !== session.current) return null;
        if (!r.ok) return r.error;
        const fresh = r.data.jobs;
        // The chat is "on screen" only on the Chat tab, in focus, with the app in the foreground.
        const viewing = focusedRef.current && tabRef.current === 'chat' && AppState.currentState === 'active';
        announceFeed(fresh, meRef.current, viewing);
        // Team Chat is open in front of the person: the home bubble starts again from here.
        if (focusedRef.current && AppState.currentState === 'active') markTeamSeen(fresh).catch(() => undefined);
        setChat(prev => mergeNewestFirst(fresh, prev));
        warm.chat = fresh;
        setOlder(o => o ?? (fresh.length ? r.data.next_before ?? fresh[fresh.length - 1].created_at : null));
        return null;
    }, []);

    const loadList = useCallback(async (which: Exclude<Tab, 'chat'>) => {
        const gen = session.current;
        const r = await team.jobs(which as JobView);
        if (gen !== session.current) return null;
        if (!r.ok) return r.error;
        if (tabRef.current === which) setList(prev => (sameJobs(prev, r.data.jobs) ? prev : r.data.jobs));
        return null;
    }, []);

    const loadMine = useCallback(async () => {
        const gen = session.current;
        const r = await team.jobs('mine');
        if (gen === session.current && r.ok) {
            setMine(prev => (prev && sameJobs(prev, r.data.jobs) ? prev : r.data.jobs));
            warm.mine = r.data.jobs;
            // The "Mine" tab shows the same list: no second request for it.
            if (tabRef.current === 'mine') setList(prev => (sameJobs(prev, r.data.jobs) ? prev : r.data.jobs));
            await announceNew(r.data.jobs);
        }
    }, []);

    const refresh = useCallback(async () => {
        const which = tabRef.current;
        // Who I am: asked again until it arrives (a first try while offline must not leave
        // my own posts looking like other people's for the rest of the visit).
        if (!peopleLoaded.current) loadPeople();
        // The feed is read on every tab, so a new public post is announced even from "For me".
        const feed = loadChat();
        if (which === 'chat') feed.then(() => setLoading(false));
        const [feedErr, listErr, , direct] = await Promise.all([
            feed,
            which === 'chat' ? feed : which === 'mine' ? Promise.resolve(null) : loadList(which),
            loadMine(),
            checkDirect()]);
        const err = which === 'chat' ? feedErr : listErr;
        if (direct) { setDirectUnread(direct.unread); warm.directUnread = direct.unread; }
        if (direct && focusedRef.current && AppState.currentState === 'active') {
            markTeamSeen([], direct.conversations).catch(() => undefined);
        }
        setError(err);
        setLoading(false);
        setRefreshing(false);
    }, [loadChat, loadList, loadMine, loadPeople]);

    // Who I am comes from the people list: loaded again for each session, never kept from the last one.
    useEffect(() => { loadPeople(); }, [sessionTick, loadPeople]);

    useEffect(() => onSessionEnd(() => {
        session.current += 1;
        peopleLoaded.current = false;
        meRef.current = undefined;
        setChat([]); setOlder(null); setList([]); setMine(null); setPeople(null); setError(null); setDirectUnread(0);
        setLoading(true);
        setSessionTick(t => t + 1);
    }), []);

    useFocusEffect(useCallback(() => {
        focusedRef.current = true;
        refresh();
        const timer = setInterval(refresh, POLL_MS);
        // A Team alert, or coming back to the app, refreshes at once instead of
        // waiting for the next check.
        const alerts = Notifications.addNotificationReceivedListener(n => {
            if (isTeamAlert(n.request.content.data)) refresh();
        });
        const app = AppState.addEventListener('change', s => { if (s === 'active') refresh(); });
        return () => { focusedRef.current = false; clearInterval(timer); alerts.remove(); app.remove(); };
    }, [refresh]));

    // Which way the last switch went: a later tab comes in from the right, an earlier one from the left.
    const [forward, setForward] = useState(true);
    const [page, setPage] = useState<'team' | 'direct' | 'media'>('team');
    const slot: Slot = page === 'team' ? tab : page;
    // One place for every tab tap: Chat, Jobs, Direct and Media all move the same way.
    const go = (next: Slot) => {
        if (next === slot) return;
        setForward(TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(slot));
        if (next === 'direct' || next === 'media') { setPage(next); return; }
        setPage('team');
        switchTo(next);
    };
    const switchTo = (t: Tab) => {
        if (t === tab) return;
        setForward(TAB_ORDER.indexOf(t) > TAB_ORDER.indexOf(tab));
        setTab(t);
        tabRef.current = t;
        if (t !== 'chat') { setList([]); setLoading(true); }
        refresh();
    };

    const loadOlderPosts = async () => {
        if (!older || loadingOlder) return;
        setLoadingOlder(true);
        const r = await team.jobs('feed', older);
        setLoadingOlder(false);
        if (!r.ok) return;
        const page = r.data.jobs;
        setChat(prev => mergeNewestFirst(prev, page));
        setOlder(page.length ? r.data.next_before ?? page[page.length - 1].created_at : null);
    };

    const post = async (text: string, file: PickedFile | null, voice?: PickedVoice | null, filing?: Filing | null) => {
        const r = await team.post(text, file, voice, filing);
        if (!r.ok) {
            Alert.alert('Not posted', r.error);
            return false;
        }
        setChat(prev => mergeNewestFirst([r.data.job], prev));
        setQuote(null);
        chatRef.current?.scrollToOffset({ offset: 0, animated: true });
        return true;
    };

    const open = (id: string) => router.push({ pathname: '/team/[id]', params: { id } });

    const items = useMemo(() => chatItems(chat), [chat]);

    // Messages chosen for sharing: hold one to start, tap to add or remove, then Share.
    const [chosen, setChosen] = useState<string[]>([]);
    const [quote, setQuote] = useState<Quote | null>(null); // swiped post, quoted in the main box
    // A file shared into the app from another app: offered in the box, asking what it is first.
    const [incomingFile, setIncomingFile] = useState<PickedFile | null>(null);
    useFocusEffect(() => {
        const take = () => {
            const shared = takeSharedFile('team');
            if (shared) setIncomingFile(shared);
        };
        take();
        return onSharedFile(take);
    });
    const toggle = (id: string) => setChosen(c => (c.includes(id) ? c.filter(x => x !== id) : [...c, id]));
    // Delete: offered when every chosen message is my own and still there. Each one is
    // deleted for everyone and stays as "Message deleted".
    const chosenJobs = chat.filter(j => chosen.includes(j.id));
    const canDeleteChosen = !!me && chosenJobs.length > 0 && chosenJobs.every(j => !j.deleted && j.author.id === me);
    const deleteChosen = () => {
        const n = chosenJobs.length;
        Alert.alert(n === 1 ? 'Delete message?' : `Delete ${n} messages?`,
            'They are deleted for everyone and their jobs are cancelled. Replies stay.', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Delete', style: 'destructive', onPress: async () => {
                    let failed: string | null = null;
                    for (const j of chosenJobs) {
                        const r = await team.deletePost(j.id);
                        if (!r.ok) { failed = r.error; break; }
                        setChat(prev => mergeNewestFirst([r.data.job], prev));
                    }
                    setChosen([]);
                    loadMine();
                    if (failed) Alert.alert('Not deleted', failed);
                },
            },
        ]);
    };
    const shareChosen = async () => {
        // Oldest first, the way they read in the chat (the list is newest first).
        const picked = chat.filter(j => chosen.includes(j.id) && !j.deleted).reverse();
        await shareMessages(picked);
        setChosen([]);
    };

    const chips: ComposerChip[] = useMemo(() => (people?.people ?? [])
        .filter(p => p.id !== me)
        .map(p => {
            const first = displayName(p.name).split(' ')[0];
            return { label: `@${first}`, insert: `${first}, ` };
        }), [people, me]);

    const waiting = mine?.length ?? 0;
    const oldest = mine && mine.length ? Math.max(...mine.map(j => j.age_minutes)) : 0;

    return (
        <View style={[styles.container, { backgroundColor: colors.background }]}>
            <ScreenHeader
                title="Team Chat"
                subtitle={people ? `${people.people.length} people · ${waiting ? `${waiting} waiting for you` : 'nothing waiting for you'}` : 'Office team'}
                align="left"
                onBack={() => (router.canGoBack() ? router.back() : router.dismissTo('/home'))}
            >
                <View style={[styles.tabs, { backgroundColor: colors.ink2 }]}>
                    {/* For me, Open and Sent are grouped under Jobs, to leave the tabs some room. */}
                    {([['chat', 'Chat', 'chatbubbles'], ['mine', 'Jobs', 'briefcase']] as const).map(([to, label, icon]) => {
                        const active = page === 'team' && (to === 'chat' ? tab === 'chat' : tab !== 'chat');
                        const count = to === 'mine' && waiting ? waiting : null;
                        return (
                            <TouchableOpacity key={to} onPress={() => go(to)} activeOpacity={0.8}
                                style={[styles.tab, active && { backgroundColor: '#FFF' }]}>
                                <Ionicons name={active ? icon : `${icon}-outline`} size={17} color={active ? colors.primary : colors.onInk} />
                                <Text style={[styles.tabText, { color: active ? '#1F2421' : colors.onInk, fontSize: ms(10.5) }]} numberOfLines={1}>{label}</Text>
                                {count !== null && (
                                    <View style={[styles.count, styles.tabCount, { backgroundColor: colors.primary }]}>
                                        <Text style={[styles.countText, { color: '#FFF' }]}>{count}</Text>
                                    </View>
                                )}
                            </TouchableOpacity>
                        );
                    })}
                    {/* Private messages are their own screen: this tab opens it. */}
                    <TouchableOpacity onPress={() => go('direct')} activeOpacity={0.8}
                        style={[styles.tab, page === 'direct' && { backgroundColor: '#FFF' }]}>
                        <Ionicons name={page === 'direct' ? 'paper-plane' : 'paper-plane-outline'} size={17}
                            color={page === 'direct' ? colors.primary : colors.onInk} />
                        <Text style={[styles.tabText, { color: page === 'direct' ? '#1F2421' : colors.onInk, fontSize: ms(10.5) }]} numberOfLines={1}>Direct</Text>
                        {directUnread > 0 && (
                            <View style={[styles.count, styles.tabCount, { backgroundColor: colors.primary }]}>
                                <Text style={[styles.countText, { color: '#FFF' }]}>{directUnread > 99 ? '99+' : directUnread}</Text>
                            </View>
                        )}
                    </TouchableOpacity>
                    {/* The photos and documents shared in the chat: also their own screen. */}
                    <TouchableOpacity onPress={() => go('media')} activeOpacity={0.8}
                        style={[styles.tab, page === 'media' && { backgroundColor: '#FFF' }]}>
                        <Ionicons name={page === 'media' ? 'images' : 'images-outline'} size={17}
                            color={page === 'media' ? colors.primary : colors.onInk} />
                        <Text style={[styles.tabText, { color: page === 'media' ? '#1F2421' : colors.onInk, fontSize: ms(10.5) }]} numberOfLines={1}>Media</Text>
                    </TouchableOpacity>
                </View>
                {page === 'team' && tab !== 'chat' && (
                    <View style={styles.subTabs}>
                        {TABS.filter(t => t.tab !== 'chat').map(t => {
                            const active = t.tab === tab;
                            return (
                                <TouchableOpacity key={t.tab} onPress={() => go(t.tab)} activeOpacity={0.8} hitSlop={6}
                                    style={[styles.subTab, { borderColor: active ? '#FFF' : colors.ink2 },
                                        active && { backgroundColor: colors.ink2 }]}>
                                    <Text style={[styles.tabText, { color: colors.onInk, fontSize: ms(12) }]}>{t.label}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                )}
            </ScreenHeader>

            <Animated.View key={slot} style={{ flex: 1 }}
                entering={(forward ? SlideInRight : SlideInLeft).duration(220).reduceMotion(ReduceMotion.System)}
                exiting={(forward ? SlideOutLeft : SlideOutRight).duration(180).reduceMotion(ReduceMotion.System)}>
                {page === 'direct' ? <DirectPane embedded /> : page === 'media' ? <MediaPane embedded /> : error ? (
                    <View style={[styles.notice, { backgroundColor: colors.surface, borderColor: colors.danger }]}>
                        <Ionicons name="alert-circle-outline" size={22} color={colors.danger} />
                        <Text style={[styles.noticeText, { color: colors.text }]}>{error}</Text>
                        <TouchableOpacity onPress={() => { setLoading(true); refresh(); }}>
                            <Text style={{ color: colors.primary, fontWeight: '800' }}>Retry</Text>
                        </TouchableOpacity>
                    </View>
                ) : tab === 'chat' ? (
                    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: CHAT_BG[theme] }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}>
                        {chosen.length > 0 && (
                            <SelectionBar count={chosen.length} colors={colors} onShare={shareChosen} onClear={() => setChosen([])}
                                onDelete={canDeleteChosen ? deleteChosen : undefined} />
                        )}
                        {waiting > 0 && chosen.length === 0 && (
                            <TouchableOpacity onPress={() => switchTo('mine')} activeOpacity={0.85}
                                style={[styles.banner, { backgroundColor: colors.primarySoft, borderColor: `${colors.primary}40` }]}>
                                <Ionicons name="flag" size={16} color={colors.primary} />
                                <Text style={[styles.bannerText, { color: colors.primaryVariant }]} numberOfLines={1}>
                                    {waiting === 1 ? '1 job is waiting for you' : `${waiting} jobs are waiting for you`} · oldest {age(oldest)}
                                </Text>
                                <Ionicons name="chevron-forward" size={16} color={colors.primary} />
                            </TouchableOpacity>
                        )}
                        {loading ? (
                            <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
                        ) : items.length === 0 ? (
                            <EmptyChat colors={colors} />
                        ) : (
                            <JumpToBottom colors={colors} onPress={() => chatRef.current?.scrollToOffset({ offset: 0, animated: true })}>
                                {onScroll => (
                                    <FlatList
                                        ref={chatRef}
                                        initialNumToRender={12}
                                        maxToRenderPerBatch={8}
                                        windowSize={7}
                                        removeClippedSubviews={Platform.OS === 'android'}
                                        onScroll={onScroll}
                                        scrollEventThrottle={32}
                                        inverted
                                        data={items}
                                        keyExtractor={i => (i.type === 'job' ? i.job.id : i.key)}
                                        renderItem={({ item }) => item.type === 'day'
                                            ? <DayDivider label={item.label} colors={colors} />
                                            : <SwipeToReply enabled={!item.job.deleted && !chosen.length}
                                                onReply={() => setQuote({ name: item.job.author.name, text: item.job.body })}>
                                                <JobBubble job={item.job} mine={item.job.author.id === me} showAuthor={item.showAuthor}
                                                    meId={me} theme={theme} colors={colors}
                                                    selected={chosen.includes(item.job.id)}
                                                    onPress={() => (chosen.length && !item.job.deleted ? toggle(item.job.id) : open(item.job.id))}
                                                    onLongPress={item.job.deleted ? undefined : () => toggle(item.job.id)} />
                                            </SwipeToReply>}
                                        extraData={chosen}
                                        contentContainerStyle={{ paddingVertical: 10 }}
                                        onEndReached={loadOlderPosts}
                                        onEndReachedThreshold={0.4}
                                        ListFooterComponent={loadingOlder ? <ActivityIndicator style={{ margin: 16 }} color={colors.primary} /> : undefined}
                                        keyboardShouldPersistTaps="handled"
                                    />
                                )}
                            </JumpToBottom>
                        )}
                        <Composer
                            onSend={post}
                            quote={quote}
                            onClearQuote={() => setQuote(null)}
                            incomingFile={incomingFile}
                            onIncomingTaken={() => setIncomingFile(null)}
                            startWith={startWith}
                            onStarted={() => router.setParams({ lr: undefined, lrNumber: undefined } as any)}
                            placeholder="Name, then what's needed…"
                            chips={chips}
                            chipsTitle="To:"
                        />
                    </KeyboardAvoidingView>
                ) : (
                    <FlatList
                        data={list}
                        keyExtractor={j => j.id}
                        renderItem={({ item }) => <JobRow job={item} meId={me} colors={colors} onPress={() => open(item.id)} />}
                        contentContainerStyle={{ paddingVertical: 10, flexGrow: 1 }}
                        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); refresh(); }} />}
                        ListEmptyComponent={loading
                            ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
                            : <EmptyList tab={tab} colors={colors} onChat={() => switchTo('chat')} />}
                    />
                )}
            </Animated.View>
        </View>
    );
}

function EmptyChat({ colors }: { colors: typeof Colors.light }) {
    return (
        <View style={styles.empty}>
            <View style={[styles.emptyIcon, { backgroundColor: colors.primarySoft }]}>
                <Ionicons name="chatbubbles" size={34} color={colors.primary} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.text }]}>Post the first job</Text>
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                {'Start with the person\'s name and say what is needed — "Ravi, kindly send the pro-forma to …". Add a photo of the PO with the camera. SmartOps works out the job and who it is for.'}
            </Text>
        </View>
    );
}

function EmptyList({ tab, colors, onChat }: { tab: Tab; colors: typeof Colors.light; onChat: () => void }) {
    const text = tab === 'mine' ? 'Nothing is waiting for you.' : tab === 'sent' ? 'Nothing you posted is still open.' : 'No open jobs.';
    return (
        <View style={styles.empty}>
            <View style={[styles.emptyIcon, { backgroundColor: `${colors.success}22` }]}>
                <Ionicons name="checkmark-done" size={34} color={colors.success} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.text }]}>{text}</Text>
            <TouchableOpacity onPress={onChat} style={[styles.emptyBtn, { borderColor: colors.primary }]}>
                <Text style={{ color: colors.primary, fontWeight: '800' }}>Go to the chat</Text>
            </TouchableOpacity>
        </View>
    );
}

/** Newest first, no duplicates; a job in `a` wins over the same job in `b` (it is fresher). */
/**
 * `a` is the newest page from the server, `b` what is on screen (it may hold older pages).
 * Posts in the newest page's time window that the server no longer sends were deleted, so
 * they go; older posts (outside that window) stay. `complete` = the server sent everything.
 */
function mergeNewestFirst(a: Job[], b: Job[], complete = false): Job[] {
    const fresh = new Set(a.map(j => j.id));
    const oldest = a.length ? a[a.length - 1].created_at : null;
    const byId = new Map<string, Job>();
    for (const j of b) {
        const inWindow = complete || (oldest !== null && j.created_at >= oldest) || a.length === 0;
        if (inWindow && !fresh.has(j.id)) continue; // deleted on the server
        byId.set(j.id, j);
    }
    for (const j of a) byId.set(j.id, j);
    return [...byId.values()].sort((x, y) => (x.created_at < y.created_at ? 1 : -1));
}

/** Same jobs, same content: keep the list on screen as it is. */
function sameJobs(a: Job[], b: Job[]): boolean {
    return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

/** The inverted list's rows: posts newest first, a day label after each day's oldest post. */
function chatItems(jobs: Job[]): ChatItem[] {
    const items: ChatItem[] = [];
    jobs.forEach((job, i) => {
        const prev = jobs[i + 1]; // the post just before it in time
        const grouped = !!prev && prev.author.id === job.author.id && sameDay(prev.created_at, job.created_at)
            && new Date(job.created_at).getTime() - new Date(prev.created_at).getTime() < GROUP_GAP_MS;
        items.push({ type: 'job', job, showAuthor: !grouped });
        if (!prev || !sameDay(prev.created_at, job.created_at)) {
            items.push({ type: 'day', key: `day-${job.created_at.slice(0, 10)}-${job.id}`, label: dayLabel(job.created_at) });
        }
    });
    return items;
}

/**
 * A local alert for each job newly given to me since the list was last read — covers the
 * app being open or in the background. What has been seen is kept per ERPNext session, so a
 * different person logging in on this phone is not alerted to someone else's backlog.
 */
let lastAnnounced = '';
onSessionEnd(() => { lastAnnounced = ''; });
async function announceNew(mineJobs: Job[]): Promise<void> {
    // Same jobs as the last check: nothing new, so no secure-storage reads or writes.
    const key = mineJobs.map(j => j.id).join(',');
    if (key === lastAnnounced) return;
    try {
        const [raw, sid] = await Promise.all([SecureStore.getItemAsync(SEEN_KEY), erpSession()]);
        const ids = mineJobs.map(j => j.id);
        const kept = parseSeen(raw);
        if (!kept || kept.sid !== sid) { // first look for this login: remember, do not announce the backlog
            await SecureStore.setItemAsync(SEEN_KEY, JSON.stringify({ sid, ids }));
            return;
        }
        const seen = new Set<string>(kept.ids);
        // A job the server already pushed to this phone is in the tray: do not say it twice.
        const pushed = new Set<string>(
            (await Notifications.getPresentedNotificationsAsync().catch(() => []))
                .map(n => n.request.content.data?.teamJobId)
                .filter((id): id is string => typeof id === 'string'));
        for (const job of mineJobs.filter(j => !seen.has(j.id) && !pushed.has(j.id))) {
            await notificationService.postLocalNotification(
                `${job.kind_label} — from ${displayName(job.author.name)}`,
                job.body || job.customer_hint || 'A new job for you', { teamJobId: job.id });
        }
        await SecureStore.setItemAsync(SEEN_KEY, JSON.stringify({ sid, ids: ids.slice(0, 200) }));
        lastAnnounced = key;
    } catch {
        // an alert that could not be shown is not a reason to break the list
    }
}

function parseSeen(raw: string | null): { sid: string | null; ids: string[] } | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw);
        return v && Array.isArray(v.ids) ? v : null;
    } catch {
        return null;
    }
}

const styles = StyleSheet.create({
    container: { flex: 1 },
    tabs: { flexDirection: 'row', borderRadius: 12, padding: 3, marginTop: 2, gap: 3 },
    tab: {
        flex: 1, alignItems: 'center', justifyContent: 'center', gap: 1,
        paddingVertical: 4, borderRadius: 10,
    },
    subTabs: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 8 },
    subTab: { paddingHorizontal: 16, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
    tabText: { fontWeight: '700' },
    count: { minWidth: 18, height: 17, borderRadius: 9, paddingHorizontal: 5, justifyContent: 'center', alignItems: 'center' },
    tabCount: { position: 'absolute', top: 1, left: '55%' },
    countText: { fontSize: 10, fontWeight: '800' },
    banner: {
        flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 12, marginTop: 10,
        paddingHorizontal: 14, paddingVertical: 10, borderRadius: Radius.md, borderWidth: 1,
    },
    bannerText: { flex: 1, fontSize: 13.5, fontWeight: '800' },
    notice: { margin: 16, padding: 16, borderRadius: 16, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
    noticeText: { flex: 1, fontSize: 14, fontWeight: '600' },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 12, paddingVertical: 40 },
    emptyIcon: { width: 76, height: 76, borderRadius: 38, justifyContent: 'center', alignItems: 'center' },
    emptyTitle: { fontSize: 18, fontWeight: '900', textAlign: 'center' },
    emptyText: { fontSize: 14, lineHeight: 20, textAlign: 'center', fontWeight: '500' },
    emptyBtn: { borderWidth: 1.5, borderRadius: Radius.pill, paddingHorizontal: 18, paddingVertical: 9, marginTop: 4 },
});
