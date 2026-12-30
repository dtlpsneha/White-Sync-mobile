/**
 * Total Outstanding -- what customers owe, drilled down: salesperson, then their customers, then
 * a customer's pending bills. A salesperson starts at their own customers; everyone else starts
 * at the salespeople. A financial year or month narrows every level to the bills dated in it.
 */

import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, RefreshControl, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { dmy, inr } from '@/components/orders/format';
import { PickerSheet } from '@/components/team/PickerSheet';
import { BandStats } from '@/components/ui/Midnight';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Colors, Radius, Shadow } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
    FY_MONTHS, MONTH_NAMES, Outstanding, financialYear, loadOutstanding, round2,
} from '@/services/outstanding';

const ALL = 'all';
const money = (n: number) => inr(Math.abs(n)).replace('.00', '') + (n < 0 ? ' Cr' : '');

/** A card of the list: a salesperson, a customer or a bill. */
type Item = {
    key: string; name: string; sub: string; amount: number; overdue?: number;
    /** Days overdue: a bill's own, or a customer's longest-overdue pending bill. */
    days?: number;
    /** Absent on a bill, which is the last level. */
    onPress?: () => void;
};

type Picking = 'person' | 'year' | 'month' | null;

export default function TotalOutstandingScreen() {
    const router = useRouter();
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];

    const [data, setData] = useState<Outstanding | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [person, setPerson] = useState(ALL);
    const [customerKey, setCustomerKey] = useState<string | null>(null);
    /** No of Days sort in the tables: true = most days first (the default). Tap the header to flip it. */
    const [daysDesc, setDaysDesc] = useState(true);
    // The salesperson/customer list and a customer's bills are searched apart.
    const [query, setQuery] = useState('');
    const [billQuery, setBillQuery] = useState('');
    const [year, setYear] = useState(ALL);
    const [month, setMonth] = useState(ALL);
    const [picking, setPicking] = useState<Picking>(null);

    const load = useCallback(async (fresh = false) => {
        try {
            const d = await loadOutstanding(fresh);
            setData(d);
            setError(null);
        } catch (e: any) {
            setError(e?.message || 'Could not read the outstanding figures.');
        }
        setRefreshing(false);
    }, []);

    useFocusEffect(useCallback(() => { load(); }, [load]));

    const mine = !!data?.ownName;
    const inPeriod = year !== ALL || month !== ALL;
    const rows = useMemo(() => data?.rows ?? [], [data]);
    const people = useMemo(() => [...new Set(rows.map(r => r.salesperson))].sort(), [rows]);

    // Each customer's figures. All time matches the Outstanding PDF's net balance; a year or
    // month counts the pending bills dated in it (money on account belongs to no bill).
    const figures = useMemo(() => rows.map(r => {
        const bills = r.bills.filter(b =>
            (year === ALL || financialYear(b.date) === year) && (month === ALL || b.date.slice(5, 7) === month));
        const pending = bills.reduce((s, b) => s + b.pending, 0);
        return {
            ...r,
            bills,
            onAccount: inPeriod ? 0 : r.onAccount,
            outstanding: round2(pending + (inPeriod ? 0 : r.onAccount)),
            overdue: round2(bills.reduce((s, b) => s + (b.overdueDays > 0 ? b.pending : 0), 0)),
        };
    }).filter(r => Math.abs(r.outstanding) >= 1), [rows, year, month, inPeriod]);

    // The level on screen.
    const level: 'people' | 'customers' | 'bills' = customerKey ? 'bills' : !mine && person === ALL ? 'people' : 'customers';
    const scoped = useMemo(() => figures.filter(r => person === ALL || r.salesperson === person), [figures, person]);
    const customer = customerKey ? figures.find(r => r.key === customerKey) : undefined;
    const customerName = rows.find(r => r.key === customerKey)?.name ?? '';

    // A short slide, from the right going deeper and from the left coming back. Position only
    // (no fade or zoom), so it stays light on low-end phones.
    const slide = useSharedValue(0);
    const depth = level === 'people' ? 0 : level === 'customers' ? 1 : 2;
    const lastDepth = useRef<number | null>(null);
    const loaded = !!data;
    useLayoutEffect(() => {
        // The first page after loading is simply there.
        if (!loaded) return;
        const from = lastDepth.current;
        lastDepth.current = depth;
        if (from === null || from === depth) return;
        slide.set(depth > from ? 24 : -24);
        slide.set(withTiming(0, { duration: 180, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System }));
    }, [depth, loaded, slide]);
    const slideStyle = useAnimatedStyle(() => ({ transform: [{ translateX: slide.get() }] }));

    const shown = level === 'bills' ? (customer ? [customer] : []) : scoped;
    const total = shown.reduce((s, r) => s + r.outstanding, 0);
    const overdue = shown.reduce((s, r) => s + r.overdue, 0);

    /** One level up; false when already at the top. */
    const goBack = useCallback(() => {
        if (customerKey) { setCustomerKey(null); setBillQuery(''); return true; }
        if (!mine && person !== ALL) { setPerson(ALL); setQuery(''); return true; }
        return false;
    }, [mine, person, customerKey]);
    useFocusEffect(useCallback(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', goBack);
        return () => sub.remove();
    }, [goBack]));

    // Salespeople, or one salesperson's customers; biggest first.
    const items: Item[] = useMemo(() => {
        const q = query.trim().toLowerCase();
        const byPeople = !mine && person === ALL;
        const list: Item[] = byPeople
            ? people.map(p => {
                const own = figures.filter(r => r.salesperson === p);
                return {
                    key: p,
                    name: p,
                    sub: `${own.length} ${own.length === 1 ? 'customer' : 'customers'}`,
                    amount: own.reduce((s, r) => s + r.outstanding, 0),
                    overdue: own.reduce((s, r) => s + r.overdue, 0),
                    onPress: () => { setQuery(''); setPerson(p); },
                };
            }).filter(i => Math.abs(i.amount) >= 1)
            : scoped.map(r => ({
                key: r.key,
                name: r.name,
                sub: `${r.bills.length} ${r.bills.length === 1 ? 'bill' : 'bills'}`,
                amount: r.outstanding,
                overdue: r.overdue,
                days: Math.max(0, ...r.bills.map(b => b.overdueDays)),
                onPress: () => { setBillQuery(''); setCustomerKey(r.key); },
            }));
        // Salespeople: biggest amount first. Customers: most days overdue first (default), then amount.
        const byDays = (a: Item, b: Item) => (daysDesc ? (b.days ?? 0) - (a.days ?? 0) : (a.days ?? 0) - (b.days ?? 0)) || b.amount - a.amount;
        return list
            .filter(i => !q || i.name.toLowerCase().includes(q))
            .sort(byPeople ? (a, b) => b.amount - a.amount : byDays);
    }, [mine, person, people, figures, scoped, query, daysDesc]);

    // The opened customer's pending bills, then what is not set against a bill.
    const billItems: Item[] = useMemo(() => {
        if (!customer) return [];
        const q = billQuery.trim().toLowerCase();
        const list: Item[] = customer.bills.map((b, i) => ({
            key: `${b.ref}-${b.date}-${i}`,
            name: b.ref,
            sub: dmy(b.date),
            amount: b.pending,
            days: b.overdueDays,
        }));
        if (Math.abs(customer.onAccount) >= 1) {
            list.push({
                key: 'on-account',
                name: customer.onAccount < 0 ? 'On account (not adjusted)' : 'Balance not in bills',
                sub: 'Not set against a bill',
                amount: customer.onAccount,
            });
        }
        // Most days overdue first (default), then amount; "not set against a bill" rows have no days.
        return list
            .filter(i => !q || i.name.toLowerCase().includes(q))
            .sort((a, b) => (daysDesc ? (b.days ?? 0) - (a.days ?? 0) : (a.days ?? 0) - (b.days ?? 0)) || b.amount - a.amount);
    }, [customer, billQuery, daysDesc]);

    const years = useMemo(
        () => [...new Set(rows.flatMap(r => r.bills.map(b => financialYear(b.date))))].sort().reverse(),
        [rows],
    );

    const chip = (label: string, on: boolean, onPress: () => void) => (
        <TouchableOpacity
            onPress={onPress}
            activeOpacity={0.8}
            style={[styles.chip, { backgroundColor: on ? colors.ink : colors.surface, borderColor: on ? colors.ink : colors.border }]}
        >
            <Text style={[styles.chipText, { color: on ? '#FFF' : colors.text }]} numberOfLines={1}>{label}</Text>
            <Ionicons name="chevron-down" size={13} color={on ? '#FFF' : colors.textSecondary} />
        </TouchableOpacity>
    );

    const card = (item: Item) => (
        <TouchableOpacity
            activeOpacity={0.85}
            onPress={item.onPress}
            disabled={!item.onPress}
            accessibilityRole={item.onPress ? 'button' : undefined}
            style={[styles.card, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={2}>{item.name}</Text>
                <Text style={[styles.sub, { color: colors.textSecondary }]}>{item.sub}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.amount, { color: item.amount < 0 ? colors.success : colors.text }]}>{money(item.amount)}</Text>
                {!!item.overdue && item.overdue > 0 && <Text style={[styles.sub, { color: colors.danger }]}>{money(item.overdue)} overdue</Text>}
            </View>
            {!!item.onPress && <Ionicons name="chevron-forward" size={17} color={colors.textSecondary} />}
        </TouchableOpacity>
    );

    // One salesperson's customers, and one customer's bills, as tables.
    const table = !!mine || person !== ALL;
    const tableHead = (nameLabel: string) => (
        <View style={[styles.tableRow, styles.tableHead, { backgroundColor: colors.ink }]}>
            <Text style={[styles.colNo, styles.headText]}>S.No</Text>
            <Text style={[styles.colName, styles.headText]}>{nameLabel}</Text>
            <Text style={[styles.colAmount, styles.headText]}>O/S</Text>
            <TouchableOpacity onPress={() => setDaysDesc(v => !v)} hitSlop={8} accessibilityRole="button"
                accessibilityLabel={`No of days, ${daysDesc ? 'most first' : 'least first'}. Tap to change`}
                style={[styles.colDays, styles.daysHead]}>
                <Text style={styles.headText}>No of Days</Text>
                <Ionicons name={daysDesc ? 'arrow-down' : 'arrow-up'} size={12} color="#FFF" />
            </TouchableOpacity>
        </View>
    );
    const tableRow = (item: Item, index: number, showSub?: boolean) => (
        <TouchableOpacity
            activeOpacity={0.7}
            onPress={item.onPress}
            disabled={!item.onPress}
            accessibilityRole={item.onPress ? 'button' : undefined}
            style={[styles.tableRow, { backgroundColor: index % 2 ? colors.surfaceSecondary : colors.surface, borderColor: colors.border }]}
        >
            <Text style={[styles.colNo, styles.cell, { color: colors.textSecondary }]}>{index + 1}</Text>
            <View style={styles.colName}>
                <Text style={[styles.cell, { color: colors.text }]}>{item.name}</Text>
                {showSub && <Text style={[styles.sub, { color: colors.textSecondary }]}>{item.sub}</Text>}
            </View>
            <Text style={[styles.colAmount, styles.cell, styles.strong, { color: item.amount < 0 ? colors.success : colors.text }]}
                numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                {money(item.amount)}
            </Text>
            <Text style={[styles.colDays, styles.cell, styles.strong, { color: item.days ? colors.danger : colors.textSecondary }]}>
                {item.days ?? '-'}
            </Text>
        </TouchableOpacity>
    );

    const refresh = (
        <RefreshControl refreshing={refreshing} tintColor={colors.primary}
            onRefresh={() => { setRefreshing(true); load(true); }} />
    );
    const empty = <Text style={[styles.note, styles.empty, { color: colors.textSecondary }]}>Nothing outstanding here.</Text>;

    const title = level === 'bills' ? customerName : level === 'customers' && !mine ? person : 'Total Outstanding';
    const who = level === 'people' ? 'All salespeople' : level === 'bills' ? 'Pending bills' : mine ? data?.ownName : 'Customers';

    return (
        <View style={[styles.container, { backgroundColor: colors.background }]}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader
                title={title}
                subtitle={data ? `${who} · as of ${dmy(data.asOf)}` : 'Salesperson wise'}
                align="left"
                onBack={() => { if (!goBack()) { if (router.canGoBack()) router.back(); else router.dismissTo('/home'); } }}
            >
                <BandStats items={[
                    { label: 'Outstanding', value: data ? money(total) : '—', flex: 1.4 },
                    { label: 'Overdue', value: data ? money(overdue) : '—', color: colors.amber, flex: 1.4 },
                    {
                        label: level === 'bills' ? 'Bills' : 'Customers',
                        value: data ? String(level === 'bills' ? customer?.bills.length ?? 0 : scoped.length) : '—',
                        flex: 0.8,
                    },
                ]} />
            </ScreenHeader>

            <Animated.View style={[styles.page, slideStyle]}>
                <View style={styles.top}>
                    <View style={styles.chips}>
                        {!mine && level !== 'bills' && chip(person === ALL ? 'All salespeople' : person, person !== ALL, () => setPicking('person'))}
                        {chip(year === ALL ? 'All years' : `FY ${year}`, year !== ALL, () => setPicking('year'))}
                        {chip(month === ALL ? 'All months' : MONTH_NAMES[month], month !== ALL, () => setPicking('month'))}
                    </View>
                    <View style={[styles.search, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
                        <Ionicons name="search" size={18} color={colors.textSecondary} />
                        <TextInput
                            style={[styles.searchInput, { color: colors.text }]}
                            value={level === 'bills' ? billQuery : query}
                            onChangeText={level === 'bills' ? setBillQuery : setQuery}
                            placeholder={level === 'bills' ? 'Bill number' : level === 'people' ? 'Salesperson name' : 'Customer name'}
                            placeholderTextColor={colors.placeholder}
                            autoCorrect={false}
                        />
                    </View>
                </View>

                {error ? (
                    <View style={styles.state}>
                        <Text style={[styles.note, { color: colors.danger }]}>{error}</Text>
                        <TouchableOpacity onPress={() => load(true)}>
                            <Text style={{ color: colors.primary, fontWeight: '800' }}>Retry</Text>
                        </TouchableOpacity>
                    </View>
                ) : !data ? (
                    <View style={styles.state}>
                        <ActivityIndicator size="large" color={colors.primary} />
                    </View>
                ) : (
                    <>
                        {/* Kept mounted under a customer's bills, so coming back keeps the scroll position. */}
                        <FlatList
                            key={person}
                            style={level === 'bills' ? styles.hidden : undefined}
                            data={items}
                            keyExtractor={i => i.key}
                            contentContainerStyle={table ? styles.table : styles.list}
                            ListHeaderComponent={table ? tableHead('Customer Name') : undefined}
                            stickyHeaderIndices={table ? [0] : undefined}
                            // On by default on Android; with searching and a hidden list it
                            // crashes with "addViewAt: failed to insert view".
                            removeClippedSubviews={false}
                            keyboardShouldPersistTaps="handled"
                            refreshControl={refresh}
                            ListEmptyComponent={empty}
                            renderItem={({ item, index }) => (table ? tableRow(item, index) : card(item))}
                        />
                        {level === 'bills' && (
                            <FlatList
                                data={billItems}
                                keyExtractor={i => i.key}
                                contentContainerStyle={styles.table}
                                ListHeaderComponent={tableHead('Invoice No.')}
                                stickyHeaderIndices={[0]}
                                removeClippedSubviews={false}
                                keyboardShouldPersistTaps="handled"
                                refreshControl={refresh}
                                ListEmptyComponent={empty}
                                renderItem={({ item, index }) => tableRow(item, index, true)}
                            />
                        )}
                    </>
                )}
            </Animated.View>

            <PickerSheet
                visible={picking === 'person'}
                title="Salesperson"
                selected={person}
                options={[{ value: ALL, label: 'All salespeople' }, ...people.map(p => ({ value: p, label: p }))]}
                onPick={v => { setQuery(''); setPerson(v); }}
                onClose={() => setPicking(null)}
            />
            <PickerSheet
                visible={picking === 'year'}
                title="Financial year"
                selected={year}
                options={[{ value: ALL, label: 'All years' }, ...years.map(y => ({ value: y, label: `FY ${y}` }))]}
                onPick={setYear}
                onClose={() => setPicking(null)}
            />
            <PickerSheet
                visible={picking === 'month'}
                title="Bill month"
                selected={month}
                options={[{ value: ALL, label: 'All months' }, ...FY_MONTHS.map(m => ({ value: m, label: MONTH_NAMES[m] }))]}
                onPick={setMonth}
                onClose={() => setPicking(null)}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, overflow: 'hidden' },
    page: { flex: 1 },
    top: { paddingHorizontal: 16, paddingTop: 12, gap: 10 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: Radius.pill, paddingVertical: 8, paddingHorizontal: 13 },
    chipText: { fontSize: 13, fontWeight: '800', maxWidth: 190 },
    search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: Radius.md, paddingHorizontal: 12 },
    searchInput: { flex: 1, fontSize: 14, paddingVertical: 10 },
    note: { fontSize: 12.5, fontWeight: '600', textAlign: 'center' },
    state: { alignItems: 'center', gap: 12, padding: 32 },
    list: { padding: 16, paddingBottom: 40, gap: 10 },
    hidden: { display: 'none' },
    table: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 40 },
    tableRow: {
        flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, paddingHorizontal: 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    tableHead: { borderTopLeftRadius: Radius.sm, borderTopRightRadius: Radius.sm, borderBottomWidth: 0 },
    headText: { fontSize: 11, fontWeight: '800', color: '#FFF' },
    colNo: { width: 34 },
    colName: { flex: 1 },
    colAmount: { width: 94, textAlign: 'right' },
    colDays: { width: 64, textAlign: 'right' },
    daysHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 3 },
    cell: { fontSize: 12.5, fontWeight: '600' },
    strong: { fontWeight: '800' },
    empty: { paddingVertical: 32 },
    card: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: Radius.lg, padding: 14 },
    name: { fontSize: 14.5, fontWeight: '800' },
    sub: { fontSize: 11.5, fontWeight: '600', marginTop: 2 },
    amount: { fontSize: 16, fontWeight: '800' },
});
