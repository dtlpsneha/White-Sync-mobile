import { CustomerVisit, loadVisits, syncPendingVisits } from '@/services/visitExtras';
import { Colors, Radius, Shadow } from '@/constants/theme';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { BandStats, StatusPill } from '@/components/ui/Midnight';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useResponsive } from '@/hooks/useResponsive';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import React, { useCallback, useMemo, useState } from 'react';
import { BackHandler, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { NEW_CUSTOMER_PLACEHOLDER } from '@/services/quotationRequest';
import { listDocs } from '@/services/tallyData';

/** A Maintenance Visit as ERP returns it. */
interface ErpVisit {
    name: string;
    mntc_date?: string;
    creation?: string;
    customer_name?: string;
    completion_status?: string;
    maintenance_type?: string;
    customer_planned?: string;
    custom_new_customer?: string;
    along_with?: string;
}

/** Every customer planned on the visit, else the ERP customer, else the new customer's name. */
function erpVisitTitle(v: ErpVisit) {
    const customer = v.customer_name === NEW_CUSTOMER_PLACEHOLDER ? '' : v.customer_name;
    return v.customer_planned || customer || v.custom_new_customer || 'No customer';
}

export default function MaintenanceScreen() {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const colorScheme = useColorScheme();
    const theme = colorScheme ?? 'light';
    const colors = Colors[theme];
    const { s, vs, ms } = useResponsive();
    const styles = getStyles({ s, vs, ms });

    const [erpVisits, setErpVisits] = useState<ErpVisit[] | null>(null);
    const [erpError, setErpError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);

    // ERP decides which visits this login may read.
    const loadErpVisits = useCallback(async () => {
        try {
            // Only the fields the cards show, not every field of every visit.
            const rows: ErpVisit[] = await listDocs('Maintenance Visit', ['name', 'mntc_date', 'creation', 'customer_name',
                'completion_status', 'maintenance_type', 'customer_planned', 'custom_new_customer', 'along_with']);
            const when = (v: ErpVisit) => `${v.mntc_date || ''} ${v.creation || ''}`;
            setErpVisits(rows.sort((a, b) => when(b).localeCompare(when(a))));
            setErpError(null);
        } catch (e: any) {
            setErpError(e?.message || 'Could not read the visits from ERP.');
        }
        setRefreshing(false);
    }, []);

    // Android's hardware back button goes to Home, like the on-screen arrow.
    useFocusEffect(
        useCallback(() => {
            const onBackPress = () => {
                router.dismissTo('/home');
                return true;
            };
            const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
            return () => subscription.remove();
        }, [router])
    );

    const [savedVisits, setSavedVisits] = useState<CustomerVisit[]>([]);
    useFocusEffect(
        useCallback(() => {
            // ERP is read after the sync, so a visit just sent is already in its list.
            syncPendingVisits().then(loadVisits).then(setSavedVisits).finally(loadErpVisits);
        }, [loadErpVisits])
    );

    // One list: this phone's visits, plus the ERP visits that are not already among them.
    const rows = useMemo(() => {
        const onPhone = new Set(savedVisits.map(v => v.erp_name).filter(Boolean));
        return [
            ...savedVisits.map(v => ({ date: v.date_of_visit || '', synced: !!v.erp_name, phone: v as CustomerVisit | null, erp: null as ErpVisit | null })),
            ...(erpVisits || []).filter(v => !onPhone.has(v.name))
                .map(v => ({ date: v.mntc_date || '', synced: true, phone: null as CustomerVisit | null, erp: v as ErpVisit | null })),
        ].sort((a, b) => b.date.localeCompare(a.date));
    }, [savedVisits, erpVisits]);
    const syncedCount = rows.filter(r => r.synced).length;
    const notSynced = rows.length - syncedCount;
    const [show, setShow] = useState<'all' | 'synced' | 'pending'>('all');
    const shown = rows.filter(r => (show === 'all' ? true : show === 'synced' ? r.synced : !r.synced));

    const dateTile = (iso?: string) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
        return (
            <View style={[styles.dateTile, { backgroundColor: colors.ink }]}>
                <Text style={styles.dateDay}>{m ? Number(m[3]) : '—'}</Text>
                <Text style={[styles.dateMon, { color: colors.amber }]}>{m ? MONTHS[Number(m[2]) - 1] : ''}</Text>
            </View>
        );
    };

    const erpCard = (v: ErpVisit) => {
        const full = v.completion_status === 'Fully Completed';
        const edge = full ? colors.success : colors.warning;
        const year = (v.mntc_date || '').slice(0, 4);
        return (
            <View key={v.name} style={[styles.visitCard, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <View style={[styles.edge, { backgroundColor: edge }]} />
                <View style={styles.visitHead}>
                    {dateTile(v.mntc_date)}
                    <View style={{ flex: 1 }}>
                        <Text style={[styles.visitTitle, { color: colors.text }]} numberOfLines={2}>{erpVisitTitle(v)}</Text>
                        <Text style={[styles.visitSub, { color: colors.textSecondary }]} numberOfLines={1}>
                            {[v.name, year, v.maintenance_type].filter(Boolean).join(' · ')}
                        </Text>
                        {!!v.along_with && (
                            <Text style={[styles.visitSub, { color: colors.textSecondary }]} numberOfLines={1}>with {v.along_with}</Text>
                        )}
                    </View>
                </View>
                <View style={{ flexDirection: 'row' }}>
                    <StatusPill text={v.completion_status || 'Pending'} color={edge} />
                </View>
            </View>
        );
    };

    return (
        <View style={[styles.container, { backgroundColor: colors.background }]}>
            <Stack.Screen options={{ headerShown: false }} />

            <ScreenHeader
                title="Customer Visit"
                subtitle="Planned and completed visits"
                align="left"
                onBack={() => router.dismissTo('/home')}
            >
                <BandStats
                    items={[
                        { label: 'Visits', value: String(rows.length), note: 'in all' },
                        { label: 'In ERP', value: String(syncedCount), note: 'synced', color: colors.mint },
                        { label: 'Not synced', value: String(notSynced), note: 'retry on open', color: colors.amber },
                    ]}
                />
            </ScreenHeader>

            <ScrollView
                style={styles.scrollContent}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollInner}
                refreshControl={
                    <RefreshControl refreshing={refreshing} tintColor={colors.primary}
                        onRefresh={() => { setRefreshing(true); loadErpVisits(); }} />
                }
            >
                <View style={styles.chips}>
                    {([
                        ['all', 'All', rows.length],
                        ['synced', 'Synced', syncedCount],
                        ['pending', 'Not synced', notSynced],
                    ] as const).map(([key, text, n]) => {
                        const on = show === key;
                        return (
                            <TouchableOpacity
                                key={key}
                                onPress={() => setShow(key)}
                                style={[styles.chip, { backgroundColor: on ? colors.ink : colors.surface, borderColor: on ? colors.ink : colors.border }]}
                            >
                                <Text style={[styles.chipText, { color: on ? '#FFF' : colors.text }]}>{text}</Text>
                                <Text style={[styles.chipCount, { color: on ? '#FFF' : colors.textSecondary }]}>{n}</Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>

                {erpError ? (
                    <TouchableOpacity onPress={loadErpVisits}>
                        <Text style={[styles.erpNote, { color: colors.danger }]}>{erpError} Tap to retry.</Text>
                    </TouchableOpacity>
                ) : !erpVisits ? (
                    <Text style={[styles.erpNote, { color: colors.textSecondary }]}>Loading visits from ERP…</Text>
                ) : null}

                {shown.length === 0 ? (
                    <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                        {rows.length === 0 ? 'No visits yet. Tap + to add a visit.' : 'No visits in this list.'}
                    </Text>
                ) : shown.map(({ phone: v, erp, synced }) => {
                    if (!v) return erpCard(erp!);
                    const edge = synced ? colors.success : colors.danger;
                    const who = [v.executive || '-', v.along_with.length ? `with ${v.along_with.join(', ')}` : ''].filter(Boolean).join(' · ');
                    return (
                        <View key={v.id} style={[styles.visitCard, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
                            <View style={[styles.edge, { backgroundColor: edge }]} />
                            <View style={styles.visitHead}>
                                {dateTile(v.date_of_visit)}
                                <View style={{ flex: 1 }}>
                                    <Text style={[styles.visitTitle, { color: colors.text }]} numberOfLines={2}>
                                        {v.customer_planned.length ? v.customer_planned.join(', ') : 'No customers listed'}
                                    </Text>
                                    <Text style={[styles.visitSub, { color: colors.textSecondary }]} numberOfLines={1}>{who}</Text>
                                    {!!v.new_customer && (
                                        <Text style={[styles.visitSub, { color: colors.warning }]} numberOfLines={1}>New customer: {v.new_customer}</Text>
                                    )}
                                    {!!v.notes && (
                                        <Text style={[styles.visitSub, { color: colors.textSecondary }]} numberOfLines={2}>Notes: {v.notes}</Text>
                                    )}
                                </View>
                                <StatusPill text={synced ? 'Synced' : 'Not synced'} color={edge} />
                            </View>
                            <TouchableOpacity
                                style={[styles.reportBtn, { backgroundColor: colors.background }]}
                                onPress={() => router.push({ pathname: '/maintenance/completion-report', params: { id: v.id } } as any)}
                            >
                                <Ionicons name="document-text-outline" size={16} color={colors.primaryVariant} />
                                <Text style={[styles.reportBtnText, { color: colors.primaryVariant }]}>{v.completion ? 'Open visit record' : 'Completion Report'}</Text>
                                <Ionicons name="chevron-forward" size={16} color={colors.primaryVariant} />
                            </TouchableOpacity>
                        </View>
                    );
                })}
            </ScrollView>

            <TouchableOpacity
                style={[styles.fab, { backgroundColor: colors.primary, bottom: Math.max(insets.bottom, 12) + 24 }]}
                onPress={() => router.push('/maintenance/create')}
                activeOpacity={0.85}
                accessibilityLabel="Add Visit"
            >
                <Ionicons name="add" size={30} color="#FFFFFF" />
            </TouchableOpacity>

        </View>
    );
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function getStyles({ s, vs, ms }: { s: (n: number) => number; vs: (n: number) => number; ms: (n: number) => number }) {
    return StyleSheet.create({
        container: { flex: 1 },
        scrollContent: { flex: 1 },
        scrollInner: { paddingTop: vs(16), paddingBottom: vs(120), paddingHorizontal: s(16), gap: 12 },
        erpNote: { fontSize: 12, fontWeight: '700', textAlign: 'center' },
        chips: { flexDirection: 'row', gap: 8, marginBottom: 2 },
        chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, paddingVertical: 7, borderRadius: Radius.pill, borderWidth: 1 },
        chipText: { fontSize: 12.5, fontWeight: '700' },
        chipCount: { fontSize: 12, fontWeight: '800', opacity: 0.7 },
        fab: {
            position: 'absolute',
            bottom: vs(40),
            right: s(22),
            width: ms(60),
            height: ms(60),
            borderRadius: ms(20),
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 50,
            shadowColor: '#E4572E',
            shadowOpacity: 0.4,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 8 },
            elevation: 8,
        },
        visitCard: { borderWidth: 1, borderRadius: Radius.lg, padding: 14, paddingLeft: 18, gap: 10, overflow: 'hidden' },
        edge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
        visitHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
        dateTile: { width: 46, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
        dateDay: { color: '#FFF', fontSize: 18, fontWeight: '800', lineHeight: 20 },
        dateMon: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6, marginTop: 2 },
        visitTitle: { fontSize: 14.5, fontWeight: '800' },
        visitSub: { fontSize: 12, fontWeight: '500', marginTop: 2 },
        emptyText: { fontSize: 14, fontWeight: '600', textAlign: 'center', marginTop: 40 },
        reportBtn: { flexDirection: 'row', gap: 8, alignItems: 'center', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
        reportBtnText: { flex: 1, fontWeight: '800', fontSize: 13 },
    });
}
