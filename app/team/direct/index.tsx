/**
 * Private messages: my conversations, latest first, with what is unread, then everybody else in
 * the office by name, so one tap starts a chat. Only the two people in a conversation can see it.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator, AppState, FlatList, RefreshControl, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { Avatar } from '@/components/team/Avatar';
import { displayName } from '@/components/team/chatUi';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { checkDirect } from '@/services/directAlerts';
import { onSharedFile, setSharedFile, takeSharedFile } from '@/services/shareInbox';
import { DirectConversation, People, PickedFile, shortTime, team } from '@/services/teamApi';
import { onSessionEnd } from '@/utils/sessionCache';

// Coming back to the app refreshes at once, so a slower check costs little.
const POLL_MS = 15000;

/** One line of the list: a person, with our conversation if there is one. */
type Row = { person_id: string; name: string; chat: DirectConversation | null };

export function DirectPane({ embedded = false }: { embedded?: boolean }) {
    const router = useRouter();
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    const [rows, setRows] = useState<DirectConversation[] | null>(null);
    const [people, setPeople] = useState<People | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [q, setQ] = useState('');
    const [sharing, setSharing] = useState<PickedFile | null>(null); // shared from another app: who gets it?

    const peopleLoaded = useRef(false);
    // Asked again with each check until it arrives: without it only the conversations show.
    const loadPeople = useCallback(() => {
        if (peopleLoaded.current) return;
        team.people().then(r => { if (r.ok) { peopleLoaded.current = true; setPeople(r.data); } });
    }, []);

    const load = useCallback(async () => {
        loadPeople();
        const out = await checkDirect();
        if (out) { setRows(out.conversations); setError(null); }
        else setError('Could not load your messages. Pull down to try again.');
        setRefreshing(false);
    }, [loadPeople]);

    useEffect(() => onSessionEnd(() => { peopleLoaded.current = false; setRows(null); setPeople(null); setError(null); setSharing(null); }), []);

    useFocusEffect(useCallback(() => {
        load();
        const timer = setInterval(load, POLL_MS);
        const app = AppState.addEventListener('change', s => { if (s === 'active') load(); });
        return () => { clearInterval(timer); app.remove(); };
    }, [load]));

    useFocusEffect(useCallback(() => {
        const take = () => {
            const shared = takeSharedFile('dm');
            if (shared) setSharing(shared);
        };
        take();
        return onSharedFile(take);
    }, []));

    const open = (id: string, name: string) => {
        if (sharing) {
            setSharedFile(sharing, 'dmThread');
            setSharing(null);
        }
        router.push({ pathname: '/team/direct/[id]', params: { id, name } });
    };

    // Conversations in the server's order (latest first), then everyone without one, by name.
    const list = useMemo<Row[]>(() => {
        const chats = rows ?? [];
        const talking = new Set(chats.map(c => c.person_id));
        const rest = (people?.people ?? [])
            .filter(p => p.id !== people?.me.id && !talking.has(p.id))
            .sort((a, b) => displayName(a.name).localeCompare(displayName(b.name)))
            .map(p => ({ person_id: p.id, name: p.name, chat: null }));
        return [...chats.map(c => ({ person_id: c.person_id, name: c.name, chat: c })), ...rest];
    }, [rows, people]);

    const shown = useMemo(() => {
        const words = q.trim().toLowerCase();
        return words ? list.filter(r => displayName(r.name).toLowerCase().includes(words)) : list;
    }, [list, q]);

    return (
        <View style={[styles.container, { backgroundColor: colors.background }]}>
            {!embedded && (
                <ScreenHeader
                    title="Private messages"
                    subtitle="Only you and the other person see these"
                    align="left"
                    onBack={() => (router.canGoBack() ? router.back() : router.replace('/team'))}
                />
            )}
            {sharing && (
                <View style={[styles.sharing, { backgroundColor: colors.primarySoft }]}>
                    <Ionicons name="attach" size={20} color={colors.primary} />
                    <Text style={[styles.sharingText, { color: colors.text }]} numberOfLines={2}>
                        Choose who gets {sharing.name || 'this file'}
                    </Text>
                    <TouchableOpacity onPress={() => setSharing(null)} hitSlop={10}>
                        <Text style={[styles.sharingCancel, { color: colors.primary }]}>Cancel</Text>
                    </TouchableOpacity>
                </View>
            )}
            <View style={[styles.search, { backgroundColor: colors.surfaceSecondary }]}>
                <Ionicons name="search" size={18} color={colors.textSecondary} />
                <TextInput
                    value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor={colors.textSecondary}
                    style={[styles.searchText, { color: colors.text }]}
                    autoCorrect={false}
                />
                {!!q && (
                    <TouchableOpacity onPress={() => setQ('')} hitSlop={10} accessibilityLabel="Clear search">
                        <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                )}
            </View>
            <FlatList
                data={rows === null && !error ? [] : shown}
                keyboardShouldPersistTaps="handled"
                keyExtractor={c => c.person_id}
                contentContainerStyle={{ flexGrow: 1 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
                ListHeaderComponent={error && list.length ? <Text style={[styles.emptyText, styles.listError, { color: colors.textSecondary }]}>{error}</Text> : undefined}
                renderItem={({ item }) => {
                    const chat = item.chat;
                    const unread = chat?.unread ?? 0;
                    return (
                        <TouchableOpacity onPress={() => open(item.person_id, item.name)} activeOpacity={0.6}
                            style={[styles.row, { backgroundColor: colors.background }]}>
                            <Avatar name={item.name} size={52} round />
                            <View style={[styles.body, { borderBottomColor: colors.border }]}>
                                <View style={styles.line}>
                                    <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                                        {displayName(item.name)}
                                    </Text>
                                    {!!chat && (
                                        <Text style={[styles.when, unread > 0
                                            ? { color: colors.text, fontWeight: '800' }
                                            : { color: colors.textSecondary }]}>
                                            {shortTime(chat.last_at)}
                                        </Text>
                                    )}
                                </View>
                                <View style={styles.line}>
                                    {/* A tick before what I sent, a green pointer before what waits for me. */}
                                    {!!chat && chat.from_me && <Ionicons name="checkmark" size={16} color={colors.textSecondary} />}
                                    {unread > 0 && <Ionicons name="caret-forward" size={13} color={colors.success} />}
                                    <Text style={[styles.last, unread > 0
                                        ? { color: colors.text, fontWeight: '700' }
                                        : { color: colors.textSecondary }]} numberOfLines={1}>
                                        {chat ? chat.last_text || 'Attachment' : 'Tap to start a chat'}
                                    </Text>
                                    {unread > 0 && (
                                        <View style={[styles.count, { backgroundColor: colors.success }]}>
                                            <Text style={styles.countText}>{unread > 99 ? '99+' : unread}</Text>
                                        </View>
                                    )}
                                </View>
                            </View>
                        </TouchableOpacity>
                    );
                }}
                ListEmptyComponent={rows === null && !error
                    ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
                    : (
                        <View style={styles.empty}>
                            <View style={[styles.emptyIcon, { backgroundColor: colors.primarySoft }]}>
                                <Ionicons name={error ? 'alert-circle-outline' : 'chatbubble-ellipses'} size={34} color={colors.primary} />
                            </View>
                            <Text style={[styles.emptyTitle, { color: colors.text }]}>{error ?? (q ? 'Nobody matches.' : 'No one to message yet')}</Text>
                        </View>
                    )}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 16 },
    body: { flex: 1, paddingVertical: 14, paddingRight: 16, gap: 5, borderBottomWidth: StyleSheet.hairlineWidth },
    line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    name: { flex: 1, fontSize: 16, fontWeight: '700' },
    listError: { paddingHorizontal: 16, paddingVertical: 6 },
    last: { flex: 1, fontSize: 13.5 },
    when: { fontSize: 11.5, fontWeight: '500' },
    count: { minWidth: 22, height: 20, borderRadius: 4, paddingHorizontal: 6, justifyContent: 'center', alignItems: 'center' },
    countText: { color: '#FFF', fontSize: 11, fontWeight: '800' },
    empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 12, paddingVertical: 40 },
    emptyIcon: { width: 76, height: 76, borderRadius: 38, justifyContent: 'center', alignItems: 'center' },
    emptyTitle: { fontSize: 18, fontWeight: '900', textAlign: 'center' },
    emptyText: { fontSize: 14, lineHeight: 20, textAlign: 'center', fontWeight: '500' },
    search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 12, marginVertical: 10, borderRadius: 22, paddingHorizontal: 14 },
    sharing: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
    sharingText: { flex: 1, fontSize: 13.5, fontWeight: '700' },
    sharingCancel: { fontSize: 13.5, fontWeight: '800' },
    searchText: { flex: 1, paddingVertical: 9, fontSize: 15 },
});

/** Private messages as its own screen (the share flow and old links still open it). */
export default function DirectListScreen() {
    return <DirectPane />;
}
