/**
 * One dispatch entry. Without `name`: pick the invoice first. A draft can be scanned or typed,
 * saved and submitted; a submitted one is shown as it is.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput,
    TouchableOpacity, Vibration, View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BarcodeScanner, scannerAvailable } from '@/components/dispatch/BarcodeScanner';
import { dmy, inr } from '@/components/orders/format';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { Colors, Radius, Shadow } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { dispatchApi, DispatchDoc, InvoiceHit } from '@/services/dispatchApi';

export default function DispatchEntryScreen() {
    const { name } = useLocalSearchParams<{ name?: string }>();
    const router = useRouter();
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    const insets = useSafeAreaInsets();

    const [doc, setDoc] = useState<DispatchDoc | null>(null);
    const [typed, setTyped] = useState<Record<string, string>>({});
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<'save' | 'submit' | 'orders' | null>(null);
    const [scanning, setScanning] = useState(false);
    const [scan, setScan] = useState<{ message: string; tone: 'ok' | 'bad' } | null>(null);
    // The counts the scanner adds to: scans arrive faster than the screen redraws.
    const latest = useRef<DispatchDoc | null>(null);

    const show = useCallback((d: DispatchDoc | null) => {
        latest.current = d;
        setDoc(d);
        setTyped(Object.fromEntries((d?.items ?? []).map(l => [l.item_code, l.dispatched_qty ? String(l.dispatched_qty) : ''])));
    }, []);

    useEffect(() => {
        if (!name) return;
        dispatchApi.entry(String(name)).then(r => (r.ok ? show(r.data) : setError(r.error)));
    }, [name, show]);

    const setQty = (code: string, text: string) => {
        setTyped(t => ({ ...t, [code]: text }));
        const d = latest.current;
        if (!d) return;
        const qty = Number(text.replace(',', '.')) || 0;
        latest.current = { ...d, items: d.items.map(l => (l.item_code === code ? { ...l, dispatched_qty: qty } : l)) };
        setDoc(latest.current);
    };

    const onCode = async (code: string) => {
        const r = await dispatchApi.barcode(code);
        const bad = (message: string) => { Vibration.vibrate(250); setScan({ message, tone: 'bad' }); };
        if (!r.ok) return bad(r.error);
        if (!r.data.item_code) return bad(`Unknown barcode: ${code}`);
        const line = latest.current?.items.find(l => l.item_code === r.data.item_code);
        if (!line) return bad(`${r.data.item_name || r.data.item_code} is NOT on this invoice`);
        const qty = line.dispatched_qty + 1;
        setQty(line.item_code, String(qty));
        if (qty > line.expected_qty) return bad(`${line.item_name}: more than invoiced (${qty} / ${line.expected_qty})`);
        setScan({ message: `${line.item_name} (${qty} / ${line.expected_qty})`, tone: 'ok' });
    };

    const allDispatched = () => {
        const d = latest.current;
        if (d) show({ ...d, items: d.items.map(l => ({ ...l, dispatched_qty: l.expected_qty })) });
    };

    const save = async () => {
        if (!latest.current) return null;
        setBusy('save');
        const r = await dispatchApi.save(latest.current);
        setBusy(null);
        if (!r.ok) { Alert.alert('Not saved', r.error); return null; }
        show(r.data);
        return r.data;
    };

    const updateOrders = async (invoice: string) => {
        setBusy('orders');
        const r = await dispatchApi.markOrderDispatched(invoice);
        setBusy(null);
        Alert.alert(r.ok ? 'My Orders' : 'My Orders not updated', r.ok ? r.data : r.error);
    };

    const submit = async () => {
        const saved = await save();
        if (!saved?.name) return;
        setBusy('submit');
        const r = await dispatchApi.submit(saved.name);
        setBusy(null);
        if (!r.ok) {
            // The draft is saved; reopening it by name keeps a second tap from making another.
            router.setParams({ name: saved.name });
            Alert.alert('Saved as draft, not submitted', r.error);
            return;
        }
        show(r.data);
        router.setParams({ name: r.data.name! });
        await updateOrders(r.data.sales_invoice);
    };

    const confirmSubmit = () => {
        const d = latest.current;
        if (!d) return;
        const differs = d.items.filter(l => l.dispatched_qty !== l.expected_qty).length;
        Alert.alert('Submit dispatch?',
            differs ? `${differs} item(s) differ from the invoice. Only a Stock Manager can submit that.`
                : 'All quantities match the invoice. The order will show as Dispatched.',
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Submit', onPress: submit }]);
    };

    const header = (
        <ScreenHeader title={doc?.name || (doc ? 'New dispatch' : name ? 'Dispatch' : 'Pick the invoice')}
            subtitle={doc ? [doc.voucher_number || doc.sales_invoice, doc.customer].filter(Boolean).join(' · ') : undefined}
            align="left"
            onBack={() => (router.canGoBack() ? router.back() : router.replace('/dispatch' as any))} />
    );

    if (!doc) {
        return (
            <View style={[styles.page, { backgroundColor: colors.background }]}>
                {header}
                {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
                    : name ? <ActivityIndicator style={{ marginTop: 40 }} size="large" color={colors.primary} />
                        : <InvoicePicker colors={colors} theme={theme} onPick={show}
                            onExisting={entry => router.setParams({ name: entry })} />}
            </View>
        );
    }

    const draft = !doc.docstatus;
    const expected = doc.items.reduce((n, l) => n + l.expected_qty, 0);
    const done = doc.items.reduce((n, l) => n + l.dispatched_qty, 0);
    const field = (label: string, key: 'vehicle_no' | 'transporter' | 'lr_no' | 'remarks') => (
        <View style={{ gap: 4 }}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
            <TextInput editable={draft} value={doc[key] ?? ''}
                onChangeText={v => { latest.current = { ...latest.current!, [key]: v }; setDoc(latest.current); }}
                style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]} />
        </View>
    );

    return (
        <View style={[styles.page, { backgroundColor: colors.background }]}>
            {header}
            <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
                <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled">
                    <View style={styles.between}>
                        <Text style={[styles.total, { color: done === expected ? colors.success : colors.text }]}>{done} of {expected}</Text>
                        {!draft && <Text style={[styles.label, { color: colors.success }]}>Submitted {dmy(doc.dispatched_on)}</Text>}
                    </View>
                    {draft && (
                        <View style={styles.row}>
                            <TouchableOpacity style={[styles.button, { backgroundColor: colors.primary }]}
                                onPress={() => {
                                    if (!scannerAvailable) { Alert.alert('Scanner', 'This app build has no camera scanner. Install the new build, or type the quantities.'); return; }
                                    setScan(null);
                                    setScanning(true);
                                }}>
                                <Ionicons name="barcode-outline" size={20} color="#FFF" />
                                <Text style={styles.buttonText}>Scan labels</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={[styles.button, styles.outline, { borderColor: colors.border, backgroundColor: colors.surface }]} onPress={allDispatched}>
                                <Text style={[styles.buttonText, { color: colors.text }]}>All dispatched</Text>
                            </TouchableOpacity>
                        </View>
                    )}
                    {doc.items.map(l => {
                        const tint = l.dispatched_qty === l.expected_qty ? colors.success : l.dispatched_qty > l.expected_qty ? colors.danger : colors.warning;
                        return (
                            <View key={l.item_code} style={[styles.line, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
                                <View style={[styles.edge, { backgroundColor: tint }]} />
                                <View style={{ flex: 1, gap: 2 }}>
                                    <Text style={[styles.item, { color: colors.text }]}>{l.item_name || l.item_code}</Text>
                                    <Text style={[styles.label, { color: colors.textSecondary }]}>Invoiced {l.expected_qty} {l.uom}</Text>
                                </View>
                                <TextInput editable={draft} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={colors.placeholder}
                                    value={typed[l.item_code] ?? ''} onChangeText={v => setQty(l.item_code, v)}
                                    style={[styles.qty, { color: colors.text, borderColor: tint, backgroundColor: colors.background }]} />
                            </View>
                        );
                    })}
                    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                        {field('Vehicle number', 'vehicle_no')}
                        {field('Transporter', 'transporter')}
                        {field('LR number', 'lr_no')}
                        {field('Remarks', 'remarks')}
                    </View>
                    {draft ? (
                        <View style={styles.row}>
                            <TouchableOpacity disabled={!!busy} onPress={async () => { const s = await save(); if (s?.name) router.setParams({ name: s.name }); }}
                                style={[styles.button, styles.outline, { borderColor: colors.border, backgroundColor: colors.surface }]}>
                                {busy === 'save' ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.buttonText, { color: colors.text }]}>Save draft</Text>}
                            </TouchableOpacity>
                            <TouchableOpacity disabled={!!busy} onPress={confirmSubmit} style={[styles.button, { backgroundColor: colors.success }]}>
                                {busy === 'submit' || busy === 'orders' ? <ActivityIndicator color="#FFF" /> : <Text style={styles.buttonText}>Submit</Text>}
                            </TouchableOpacity>
                        </View>
                    ) : (
                        <TouchableOpacity disabled={!!busy} onPress={() => updateOrders(doc.sales_invoice)}
                            style={[styles.button, styles.outline, { borderColor: colors.border, backgroundColor: colors.surface, flex: 0 }]}>
                            {busy === 'orders' ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.buttonText, { color: colors.text }]}>Update My Orders</Text>}
                        </TouchableOpacity>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>
            <BarcodeScanner visible={scanning} onCode={onCode} onClose={() => setScanning(false)} message={scan?.message} tone={scan?.tone} />
        </View>
    );
}

function InvoicePicker({ colors, theme, onPick, onExisting }: {
    colors: typeof Colors.light; theme: 'light' | 'dark'; onPick: (d: DispatchDoc) => void; onExisting: (name: string) => void;
}) {
    const [text, setText] = useState('');
    const [hits, setHits] = useState<InvoiceHit[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [opening, setOpening] = useState<string | null>(null);
    const asked = useRef(0);

    useEffect(() => {
        const mine = ++asked.current;
        const wait = setTimeout(async () => {
            const r = await dispatchApi.searchInvoices(text);
            if (mine !== asked.current) return;
            setError(r.ok ? null : r.error);
            setHits(r.ok ? r.data : []);
        }, text ? 350 : 0);
        return () => clearTimeout(wait);
    }, [text]);

    const open = async (invoice: string) => {
        if (opening) return;
        setOpening(invoice);
        const have = await dispatchApi.entryFor(invoice);
        if (have.ok && have.data) { setOpening(null); onExisting(have.data); return; }
        const fresh = await dispatchApi.fromInvoice(invoice);
        setOpening(null);
        if (!fresh.ok) { Alert.alert('Invoice', fresh.error); return; }
        onPick(fresh.data);
    };

    return (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
            <TextInput value={text} onChangeText={setText} placeholder="Voucher number or customer" placeholderTextColor={colors.placeholder}
                autoCorrect={false} style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]} />
            {!!error && <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>}
            {hits === null && <ActivityIndicator color={colors.primary} />}
            {hits?.length === 0 && !error && <Text style={[styles.errorText, { color: colors.textSecondary }]}>No submitted invoice matches.</Text>}
            {hits?.map(h => (
                <TouchableOpacity key={h.name} onPress={() => open(h.name)} activeOpacity={0.85}
                    style={[styles.card, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <View style={styles.between}>
                        <Text style={[styles.item, { color: colors.text }]}>{h.voucher_number || h.name}</Text>
                        {opening === h.name ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.item, { color: colors.text }]}>{inr(h.grand_total)}</Text>}
                    </View>
                    <Text style={[styles.label, { color: colors.textSecondary }]}>{h.customer_name} · {dmy(h.posting_date)}</Text>
                </TouchableOpacity>
            ))}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    page: { flex: 1 },
    between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
    row: { flexDirection: 'row', gap: 10 },
    total: { fontSize: 22, fontWeight: '900' },
    label: { fontSize: 12, fontWeight: '700' },
    item: { fontSize: 14.5, fontWeight: '800', flexShrink: 1 },
    card: { borderWidth: 1, borderRadius: Radius.lg, padding: 14, gap: 8 },
    line: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 18, overflow: 'hidden', paddingRight: 12, paddingVertical: 10 },
    edge: { width: 4, alignSelf: 'stretch' },
    qty: { width: 76, borderWidth: 1.5, borderRadius: 12, paddingVertical: 8, textAlign: 'center', fontSize: 17, fontWeight: '800' },
    input: { borderWidth: 1, borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15 },
    button: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 16, minHeight: 52 },
    outline: { borderWidth: 1 },
    buttonText: { color: '#FFF', fontSize: 15, fontWeight: '800' },
    errorText: { textAlign: 'center', fontWeight: '700', padding: 16 },
});
