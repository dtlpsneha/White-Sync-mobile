/**
 * One month of "Earned by month" on the Incentive risk screen: every invoice paid in time whose
 * invoice date falls in that month, most recently paid first. Read-only; the figures are the same
 * rows the month total is added up from.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';

import { dmy } from '@/components/orders/format';
import { money } from '@/components/credit/IncentiveRiskParts';
import { invoicesOfMonth, loadAllGains, monthLabel } from '@/components/credit/monthlyEarned';
import { BandStats } from '@/components/ui/Midnight';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Colors, Radius, Shadow, toneFor } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { GAIN_LEVEL, IncentiveGainRow } from '@/services/creditApi';

export default function EarnedMonthScreen() {
    const router = useRouter();
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    const earnTone = toneFor(theme, GAIN_LEVEL.hex);
    const params = useLocalSearchParams<{ month: string; person?: string }>();
    const month = (Array.isArray(params.month) ? params.month[0] : params.month) ?? '';
    const personParam = Array.isArray(params.person) ? params.person[0] : params.person;
    const person = personParam || 'All';

    const [rows, setRows] = useState<IncentiveGainRow[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    const load = useCallback(async () => {
        const all = await loadAllGains(person);
        setRefreshing(false);
        // A failed page would show a short list and a wrong total, so show the error instead.
        if (!all) { setFailed(true); return; }
        setFailed(false);
        setRows(invoicesOfMonth(all, month));
    }, [person, month]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const total = useMemo(() => (rows ?? []).reduce((s, r) => s + r.incentive_earned, 0), [rows]);
    const invoiceCount = useMemo(() => new Set((rows ?? []).map(r => `${r.invoice}|${r.customer}`)).size, [rows]);

    return (
        <View style={[styles.container, { backgroundColor: colors.background }]}>
            <ScreenHeader
                title={month ? monthLabel(month) : 'Earned'}
                subtitle="Invoices paid in time · by invoice date"
                align="left"
                onBack={() => (router.canGoBack() ? router.back() : router.replace('/credit-control/incentive-risk' as any))}
            >
                <BandStats items={[
                    { label: 'Earned', value: rows ? money(total) : '—', color: '#8FD3B6', flex: 1.4 },
                    { label: 'Invoices', value: rows ? String(invoiceCount) : '—' },
                ]} />
            </ScreenHeader>

            {failed ? (
                <View style={styles.empty}>
                    <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                        Could not load this month&apos;s invoices. Pull down to try again.
                    </Text>
                </View>
            ) : rows === null ? (
                <ActivityIndicator style={{ marginTop: 32 }} color={colors.primary} />
            ) : (
                <FlatList
                    data={rows}
                    keyExtractor={r => r.id}
                    contentContainerStyle={styles.list}
                    refreshControl={
                        <RefreshControl refreshing={refreshing} tintColor={colors.primary}
                            onRefresh={() => { setRefreshing(true); load(); }} />
                    }
                    ListEmptyComponent={
                        <View style={styles.empty}>
                            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>No invoices paid in time in this month.</Text>
                        </View>
                    }
                    renderItem={({ item: r }) => (
                        <View style={[styles.card, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
                            <View style={styles.top}>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>{r.invoice}</Text>
                                    <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>{r.customer}</Text>
                                </View>
                                <View style={{ alignItems: 'flex-end' }}>
                                    <Text style={[styles.amount, { color: earnTone }]}>{money(r.incentive_earned)}</Text>
                                    <Text style={[styles.meta, { color: colors.textSecondary }]}>incentive</Text>
                                </View>
                            </View>
                            <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={2}>
                                {`Sales ${money(r.sales)} · paid ${r.paid_on ? dmy(r.paid_on) : '-'} · ${r.days_to_pay} days`}
                                {r.product ? ` · ${r.product}` : ''}
                                {r.salesperson ? ` · ${r.salesperson}` : ''}
                            </Text>
                        </View>
                    )}
                />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1 },
    list: { padding: 14, gap: 10, paddingBottom: 40 },
    card: { borderWidth: 1, borderRadius: Radius.lg, padding: 14, gap: 6 },
    top: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    title: { fontSize: 14, fontWeight: '800' },
    amount: { fontSize: 15, fontWeight: '800' },
    meta: { fontSize: 11.5, fontWeight: '600' },
    empty: { padding: 32, alignItems: 'center' },
    emptyText: { fontSize: 13.5, fontWeight: '600', textAlign: 'center' },
});
