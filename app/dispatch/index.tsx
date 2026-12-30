/** Dispatch -- the dispatch entries, newest first, and a button for a new one. */
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { dmy } from '@/components/orders/format';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Colors, Radius, Shadow } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { dispatchApi, DispatchRow } from '@/services/dispatchApi';

export default function DispatchListScreen() {
    const router = useRouter();
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    const insets = useSafeAreaInsets();
    const [rows, setRows] = useState<DispatchRow[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);

    const load = useCallback(async () => {
        const r = await dispatchApi.entries();
        setRefreshing(false);
        if (!r.ok) { setError(r.error); return; }
        setError(null);
        setRows(r.data);
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    return (
        <View style={[styles.page, { backgroundColor: colors.background }]}>
            <ScreenHeader title="Dispatch" subtitle="Goods sent out against invoices" align="left"
                onBack={() => (router.canGoBack() ? router.back() : router.dismissTo('/home'))} />
            {!!error && (
                <TouchableOpacity onPress={load} style={[styles.error, { borderColor: colors.danger, backgroundColor: colors.surface }]}>
                    <Text style={{ color: colors.text, fontWeight: '600' }}>{error}</Text>
                    <Text style={{ color: colors.primary, fontWeight: '800' }}>Retry</Text>
                </TouchableOpacity>
            )}
            {rows === null && !error ? <ActivityIndicator style={{ marginTop: 40 }} size="large" color={colors.primary} /> : (
                <FlatList
                    data={rows ?? []}
                    keyExtractor={r => r.name}
                    contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 110 + insets.bottom }}
                    refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.primary}
                        onRefresh={() => { setRefreshing(true); load(); }} />}
                    ListEmptyComponent={error ? undefined : <Text style={[styles.empty, { color: colors.textSecondary }]}>No dispatch entries yet.</Text>}
                    renderItem={({ item }) => {
                        const sent = item.docstatus === 1;
                        const tint = sent ? colors.success : colors.warning;
                        return (
                            <TouchableOpacity activeOpacity={0.85}
                                onPress={() => router.push({ pathname: '/dispatch/entry', params: { name: item.name } } as any)}
                                style={[styles.card, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
                                <View style={styles.between}>
                                    <Text style={[styles.title, { color: colors.text }]}>{item.voucher_number || item.name}</Text>
                                    <Text style={[styles.pill, { color: tint, backgroundColor: `${tint}22` }]}>{sent ? 'Submitted' : 'Draft'}</Text>
                                </View>
                                <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>{item.customer}</Text>
                                <Text style={[styles.meta, { color: item.has_mismatch ? colors.danger : colors.textSecondary }]}>
                                    {[`${item.total_dispatched} of ${item.total_expected}`, item.vehicle_no, dmy(item.creation)].filter(Boolean).join(' · ')}
                                </Text>
                            </TouchableOpacity>
                        );
                    }}
                />
            )}
            <TouchableOpacity activeOpacity={0.9} onPress={() => router.push('/dispatch/entry' as any)}
                style={[styles.fab, { backgroundColor: colors.primary, bottom: insets.bottom + 20 }]}>
                <Ionicons name="add" size={22} color="#FFF" />
                <Text style={styles.fabText}>New dispatch</Text>
            </TouchableOpacity>
        </View>
    );
}

const styles = StyleSheet.create({
    page: { flex: 1 },
    card: { borderWidth: 1, borderRadius: Radius.lg, padding: 14, gap: 4 },
    between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
    title: { fontSize: 15.5, fontWeight: '800', flexShrink: 1 },
    pill: { fontSize: 11.5, fontWeight: '800', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden' },
    meta: { fontSize: 12.5, fontWeight: '600' },
    empty: { textAlign: 'center', marginTop: 60, fontWeight: '600' },
    error: { margin: 16, marginBottom: 0, padding: 14, borderWidth: 1, borderRadius: Radius.md, gap: 6 },
    fab: { position: 'absolute', right: 16, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 999, paddingHorizontal: 20, height: 52 },
    fabText: { color: '#FFF', fontSize: 15, fontWeight: '800' },
});
