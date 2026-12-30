import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { ActivityIndicator, Keyboard, Alert, BackHandler, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, type ScrollViewInstance } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { BandChips, InkTile, SectionCard, StepTracker } from '@/components/ui/Midnight';
import { Colors, Radius, Shadow } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { Customer, searchCustomers } from '@/services/frappeSearch';
import {
    BO_EXECUTIVES,
    REQUEST_BRANDS,
    RequestItem,
    RequestType,
    createRequestDraft,
    seriesFor,
    brandLabel,
    emailQuotationToSales,
    quotationRecipients,
    loadBrandItems,
    matchItems,
} from '@/services/quotationRequest';
import { SaveResult, SaveResultDialog } from '@/components/quotation/SaveResultDialog';
import { AttachSheet } from '@/components/team/Attach';
import { onSharedFile, takeSharedFile } from '@/services/shareInbox';
import { PickedFile } from '@/services/teamApi';
import { apiUrl } from '@/constants/config';
import { uploadFile } from '@/utils/api';

type Attachment = { uri: string; name: string; type: string };
type Line = { key: number; item: RequestItem | null; query: string; qty: string };
/** One brand's items, or why they could not be read. */
type BrandItems = { items?: RequestItem[]; error?: string };
/** Matches listed under the search box; more than this and the form gets too long to scroll. */
const MAX_RESULTS = 30;

/** Quotation / Proforma request: choose the type, then brand, customer and one or more items with quantities. Saved to ERP as a Draft. */
export default function QuotationRequestScreen() {
    const router = useRouter();
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    const nextKey = useRef(2);
    const formScrollRef = useRef<ScrollViewInstance>(null);

    const newLine = (key: number): Line => ({ key, item: null, query: '', qty: '' });

    const [source, setSource] = useState<'white' | 'direct' | null>(null);
    const [type, setType] = useState<RequestType | null>(null);
    const [brand, setBrand] = useState<string | null>(null);
    const [boExecutive, setBoExecutive] = useState<string | null>(null);
    const [customer, setCustomer] = useState<Customer | null>(null);
    const [customerQuery, setCustomerQuery] = useState('');
    const [customerResults, setCustomerResults] = useState<Customer[]>([]);
    const [lines, setLines] = useState<Line[]>([newLine(1)]);
    const [specialInstructions, setSpecialInstructions] = useState('');
    // A customer that is not in ERP yet: typed here instead of picked.
    const [newCustomer, setNewCustomer] = useState('');
    const [notes, setNotes] = useState('');
    const [attachments, setAttachments] = useState<Attachment[]>([]);
    const [attaching, setAttaching] = useState(false);
    const [saving, setSaving] = useState(false);
    // Checked and set at once, so a double tap cannot save twice.
    const busy = useRef(false);
    const [saveResult, setSaveResult] = useState<SaveResult | null>(null);
    // Each chosen brand's items, read once so the search does not wait for ERP on every letter.
    const [catalogue, setCatalogue] = useState<Record<string, BrandItems>>({});

    const loadItems = useCallback(async (b: string) => {
        setCatalogue(c => ({ ...c, [b]: {} }));
        try {
            const items = await loadBrandItems(b);
            setCatalogue(c => ({ ...c, [b]: { items } }));
        } catch (e: any) {
            setCatalogue(c => ({ ...c, [b]: { error: e?.message || 'Could not read the items.' } }));
        }
    }, []);

    useEffect(() => {
        if (brand) loadItems(brand);
    }, [brand, loadItems]);

    useEffect(() => {
        const q = customerQuery.trim();
        if (q.length < 2 || customer) { setCustomerResults([]); return; }
        // A slower reply for an older query must not replace the newer one.
        let cancelled = false;
        const h = setTimeout(async () => {
            const r = await searchCustomers(q);
            if (!cancelled) setCustomerResults(r.ok ? r.data : []);
        }, 300);
        return () => { cancelled = true; clearTimeout(h); };
    }, [customerQuery, customer]);

    const patchLine = (key: number, patch: Partial<Line>) =>
        setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));

    const addLine = () => {
        const key = nextKey.current++;
        setLines(ls => [...ls, newLine(key)]);
    };

    const removeLine = (key: number) =>
        setLines(ls => (ls.length > 1 ? ls.filter(l => l.key !== key) : ls));

    // Only sets state, so it never changes and the share listener below can use it.
    const addAttachment = useCallback((f: PickedFile) => {
        const name = f.name || f.uri.split('/').pop() || 'file.jpg';
        const type = f.mimeType || (name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
        setAttachments(prev => (prev.some(a => a.uri === f.uri) ? prev : [...prev, { uri: f.uri, name, type }]));
    }, []);

    // A file shared from another app for this request: kept while the steps are filled in.
    useFocusEffect(useCallback(() => {
        const take = () => {
            const shared = takeSharedFile('quote');
            if (shared) addAttachment(shared);
        };
        take();
        return onSharedFile(take);
    }, [addAttachment]));

    const chooseBrand = (b: string) => {
        setBrand(b);
        setType(null);
        setLines([newLine(1)]);
        nextKey.current = 2;
    };

    /** Step back: form -> Quotation/Proforma -> brand -> source -> previous screen. */
    const onBack = () => {
        if (type) setType(null);
        else if (brand) setBrand(null);
        else if (source) setSource(null);
        else if (boExecutive) setBoExecutive(null);
        else router.back();
    };
    // Android back steps back through the form too, instead of dropping everything entered.
    useFocusEffect(useCallback(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            if (!type && !brand && !source && !boExecutive) return false;
            if (type) setType(null);
            else if (brand) setBrand(null);
            else if (source) setSource(null);
            else setBoExecutive(null);
            return true;
        });
        return () => sub.remove();
    }, [type, brand, source, boExecutive]));

    const save = async () => {
        const newName = newCustomer.trim();
        if (!type || !brand || (!customer && newName.length < 2)) {
            Alert.alert('Missing details', 'Choose the customer, or type the new customer\'s name.');
            return;
        }
        if (!boExecutive) {
            Alert.alert('BO Executive', 'Choose the BO Executive for this request.');
            return;
        }
        if (lines.some(l => l.item && !(Number(l.qty) > 0))) {
            Alert.alert('Quantity', 'Enter a quantity greater than zero for every item.');
            return;
        }
        if (busy.current) return;
        busy.current = true;
        setSaving(true);
        try {
            // Lines with no item are left out; a request can be saved with no items.
            const lineList = lines.filter(l => l.item).map(l => ({ item: l.item as RequestItem, qty: Number(l.qty) }));
            const senderEmail = (await SecureStore.getItemAsync('user_id')) || '';
            const name = await createRequestDraft({
                type,
                brand,
                customerId: customer?.name,
                newCustomer: customer ? undefined : newName,
                notes: notes.trim() || undefined,
                lines: lineList,
                whiteCoSeries: source === 'white',
                // The logged-in user is the quotation approver.
                approverEmail: senderEmail || undefined,
                specialInstructions: specialInstructions.trim() || undefined,
                boExecutive: boExecutive || undefined,
            });
            // Attach the chosen files to the saved draft. A failed file is reported, the draft stays.
            const failed: string[] = [];
            const cookies = attachments.length ? await SecureStore.getItemAsync('session_cookies') : null;
            for (const f of attachments) {
                try {
                    const up: any = await uploadFile(apiUrl('/api/method/upload_file'), f, cookies, { doctype: 'Quotation', docname: name });
                    if (!up.ok) failed.push(f.name);
                } catch {
                    failed.push(f.name);
                }
            }
            // The draft is saved; now email it to the HOS address from the logged-in user's address.
            const senderName = (await SecureStore.getItemAsync('user_name')) || '';
            const typeLabel = type === 'quotation' ? 'Quotation' : 'Proforma';
            // Running number for this phone's requests, kept separately for quotations and proformas: 1, 2, 3 ...
            const counterKey = type === 'quotation' ? 'quotation_request_no' : 'proforma_request_no';
            const requestNo = (parseInt((await SecureStore.getItemAsync(counterKey)) || '0', 10) || 0) + 1;
            await SecureStore.setItemAsync(counterKey, String(requestNo));
            const today = new Date();
            const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
            const date = `${pad(today.getDate())}-${pad(today.getMonth() + 1)}-${today.getFullYear()}`;
            const customerLabel = customer ? (customer.customer_name || customer.name) : newName;
            let email: SaveResult['email'];
            if (__DEV__) {
                // Test aid: the Expo dev build never mails anyone. __DEV__ is false in the release APK, so live users still get the email.
                email = { status: 'skipped', reason: 'Email is off in the test (dev) build.' };
            } else if (!senderEmail) {
                email = { status: 'skipped', reason: 'Your user email is not known. Log out and log in again.' };
            } else {
                try {
                    await emailQuotationToSales({
                        name,
                        requestNo,
                        senderEmail,
                        senderName,
                        typeLabel,
                        customerLabel,
                        isNewCustomer: !customer,
                        lines: lineList,
                        brand,
                        sourceLabel: source === 'direct' ? 'Direct Supplier' : 'From White & Co',
                        specialInstructions: specialInstructions.trim() || undefined,
                        notes: notes.trim() || undefined,
                        boExecutive: boExecutive || undefined,
                    });
                    email = { status: 'sent', ...quotationRecipients(senderEmail) };
                } catch (e: any) {
                    email = { status: 'failed', error: e?.message || 'unknown error' };
                }
            }
            setSaveResult({
                docName: name,
                typeLabel,
                brandLabel: brandLabel(brand),
                customerLabel,
                isNewCustomer: !customer,
                boExecutive: boExecutive || undefined,
                itemCount: lineList.length,
                date,
                email,
            });
            if (failed.length) {
                Alert.alert('Files not attached', `${name} was saved, but these files were not attached: ${failed.join(', ')}. Add them in ERP.`);
            }
        } catch (e: any) {
            Alert.alert('Not saved', e?.message || 'ERP did not accept the request.');
        } finally {
            busy.current = false;
            setSaving(false);
        }
    };

    const field = [styles.input, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }];
    const label = [styles.label, { color: colors.textSecondary }];

    const step = !boExecutive ? 1 : !source ? 2 : !brand ? 3 : !type ? 4 : 5;
    const sourceLabel = source === 'direct' ? 'Direct Supplier' : 'White & Co';
    const typeLabel = type === 'quotation' ? 'Quotation' : 'Proforma';
    const chosen = [boExecutive, source && sourceLabel, brand, type && typeLabel].filter(Boolean) as string[];
    const stepHint = ['Choose the BO Executive', 'Choose a source', 'Choose a brand', 'Quotation or Proforma', 'Customer and items'][step - 1];

    /** A big tappable option: ink tile, title, one line under it, chevron. */
    const option = (key: string, icon: any, title: string, sub: string, onPress: () => void, tint?: string) => (
        <TouchableOpacity
            key={key}
            activeOpacity={0.85}
            style={[styles.option, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={onPress}
        >
            <InkTile icon={icon} size={52} color={tint} />
            <View style={{ flex: 1 }}>
                <Text style={[styles.optionTitle, { color: colors.text }]}>{title}</Text>
                <Text style={[styles.optionSub, { color: colors.textSecondary }]}>{sub}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
        </TouchableOpacity>
    );

    return (
        <View style={[styles.container, { backgroundColor: colors.background }]}>
            <Stack.Screen options={{ headerShown: false }} />
            <AttachSheet visible={attaching} onClose={() => setAttaching(false)} onPicked={addAttachment} />
            <SaveResultDialog
                result={saveResult}
                onClose={() => { setSaveResult(null); router.back(); }}
            />
            <ScreenHeader title="Quotation / Proforma" subtitle={`Step ${step} of 5 · ${stepHint}`} align="left" onBack={onBack}>
                <StepTracker steps={['Executive', 'Source', 'Brand', 'Type', 'Details']} current={step} />
                {chosen.length ? <BandChips items={chosen} /> : null}
            </ScreenHeader>

            {/* Before the details step, say that the file is waiting. */}
            {!!attachments.length && !(boExecutive && source && brand && type) && (
                <View style={[styles.waiting, { backgroundColor: colors.primarySoft }]}>
                    <Ionicons name="attach" size={18} color={colors.primary} />
                    <Text style={[styles.fileName, { color: colors.text }]} numberOfLines={2}>
                        {attachments.length === 1 ? attachments[0].name : `${attachments.length} files`} will be attached to this request
                    </Text>
                </View>
            )}

            {!boExecutive ? (
                <View style={styles.pad}>
                    <Text style={[styles.question, { color: colors.text }]}>Who is the BO Executive?</Text>
                    {BO_EXECUTIVES.map(n => option(`bo-${n}`, 'person', n, 'Back-office executive for this request', () => setBoExecutive(n)))}
                </View>
            ) : !source ? (
                <View style={styles.pad}>
                    <Text style={[styles.question, { color: colors.text }]}>Where is this quote from?</Text>
                    {option('white', 'business', 'From White & Co', 'Quote from our brands and price list', () => setSource('white'))}
                    {option('direct', 'people', 'Direct Supplier', 'Ask a supplier to quote directly', () => setSource('direct'), colors.amber)}
                </View>
            ) : !brand ? (
                <ScrollView contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
                    <Text style={[styles.question, { color: colors.text }]}>Which brand?</Text>
                    <View style={styles.brandGrid}>
                        {REQUEST_BRANDS.map(b => (
                            <TouchableOpacity
                                key={b}
                                activeOpacity={0.85}
                                style={[styles.brandCard, Shadow.card(theme), { backgroundColor: colors.surface, borderColor: colors.border }]}
                                onPress={() => chooseBrand(b)}
                            >
                                <InkTile label={b[0]} size={38} />
                                <Text style={[styles.brandText, { color: colors.text }]} numberOfLines={1}>{b}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                </ScrollView>
            ) : !type ? (
                <View style={styles.pad}>
                    <Text style={[styles.question, { color: colors.text }]}>What should we prepare?</Text>
                    {option('quotation', 'document-text', 'Quotation', 'A price offer for the customer', () => setType('quotation'))}
                    {option('proforma', 'receipt', 'Proforma', 'An advance invoice to collect payment', () => setType('proforma'), colors.amber)}
                </View>
            ) : (
                <ScrollView
                    ref={formScrollRef}
                    contentContainerStyle={[styles.pad, { paddingBottom: 320 }]}
                    keyboardShouldPersistTaps="handled"
                >
                    <Text style={[styles.hint, styles.seriesLine, { color: colors.textSecondary }]}>
                        Series: <Text style={{ color: colors.text, fontWeight: '800' }}>{seriesFor(brand!, type!) || '—'}</Text>
                    </Text>
                    <SectionCard icon="business" title="Customer" subtitle={customer ? undefined : 'Search by name (2+ letters)'}>
                        {customer ? (
                            <TouchableOpacity style={[styles.selected, { borderColor: colors.primary, backgroundColor: colors.primarySoft }]} onPress={() => { setCustomer(null); setCustomerQuery(''); }}>
                                <Text style={[styles.selectedText, { color: colors.primaryVariant }]}>{customer.customer_name || customer.name}</Text>
                                <Ionicons name="close-circle" size={18} color={colors.primary} />
                            </TouchableOpacity>
                        ) : (
                            <View style={{ gap: 8 }}>
                                <TextInput
                                    style={field}
                                    placeholder="Search customer"
                                    placeholderTextColor={colors.placeholder}
                                    value={customerQuery}
                                    onChangeText={setCustomerQuery}
                                />
                                {customerResults.map(c => (
                                    <TouchableOpacity key={c.name} style={[styles.resultRow, { borderBottomColor: colors.border }]} onPress={() => { setCustomer(c); setCustomerResults([]); setNewCustomer(''); }}>
                                        <Text style={[styles.resultText, { color: colors.text }]}>{c.customer_name || c.name}</Text>
                                    </TouchableOpacity>
                                ))}
                                {/* Not in the list yet: type the name instead of picking. */}
                                <Text style={label}>New customer (not in ERP yet)</Text>
                                <TextInput
                                    style={field}
                                    placeholder="Type the new customer's name"
                                    placeholderTextColor={colors.placeholder}
                                    value={newCustomer}
                                    onChangeText={setNewCustomer}
                                    autoCapitalize="words"
                                    maxLength={140}
                                />
                                {newCustomer.trim().length >= 2 ? (
                                    <Text style={[styles.hint, { color: colors.textSecondary }]}>
                                        Saved under "New customer"; the office creates the customer in ERP.
                                    </Text>
                                ) : null}
                            </View>
                        )}
                    </SectionCard>

                    <SectionCard icon="cube" title="Items" subtitle={`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} · ${brand}`}>
                        {lines.map((l, i) => (
                            <ItemLine
                                key={l.key}
                                index={i}
                                line={l}
                                catalogue={catalogue[brand]}
                                onRetry={() => loadItems(brand)}
                                canRemove={lines.length > 1}
                                onChange={patch => patchLine(l.key, patch)}
                                onRemove={() => removeLine(l.key)}
                                colors={colors}
                                field={field}
                                label={label}
                            />
                        ))}
                        <TouchableOpacity style={[styles.addItemBtn, { borderColor: colors.primary }]} onPress={addLine}>
                            <Ionicons name="add" size={18} color={colors.primary} />
                            <Text style={[styles.addItemText, { color: colors.primaryVariant }]}>Add item</Text>
                        </TouchableOpacity>
                    </SectionCard>

                    <SectionCard icon="attach" title="Attachments" subtitle={attachments.length ? `${attachments.length} ${attachments.length === 1 ? 'file' : 'files'}` : 'Optional · photo or PDF'}>
                        {attachments.map(f => (
                            <View key={f.uri} style={[styles.fileRow, { borderColor: colors.border }]}>
                                <Ionicons name={f.type.includes('pdf') ? 'document-text-outline' : 'image-outline'} size={18} color={colors.primary} />
                                <Text style={[styles.fileName, { color: colors.text }]} numberOfLines={1}>{f.name}</Text>
                                <TouchableOpacity onPress={() => setAttachments(prev => prev.filter(a => a.uri !== f.uri))} hitSlop={8}
                                    disabled={saving} accessibilityLabel={`Remove ${f.name}`}>
                                    <Ionicons name="close-circle" size={20} color={colors.danger} />
                                </TouchableOpacity>
                            </View>
                        ))}
                        <TouchableOpacity style={[styles.addItemBtn, { borderColor: colors.primary }]} onPress={() => { Keyboard.dismiss(); setAttaching(true); }}>
                            <Ionicons name="attach" size={18} color={colors.primary} />
                            <Text style={[styles.addItemText, { color: colors.primaryVariant }]}>Add attachment</Text>
                        </TouchableOpacity>
                    </SectionCard>

                    <SectionCard icon="document-text" title="Special Instructions" subtitle="Optional">
                        <TextInput
                            style={[field, { minHeight: 160, textAlignVertical: 'top' }]}
                            placeholder="Anything the quote desk should know"
                            placeholderTextColor={colors.placeholder}
                            value={specialInstructions}
                            onChangeText={setSpecialInstructions}
                            onFocus={() => setTimeout(() => formScrollRef.current?.scrollToEnd({ animated: true }), 350)}
                            multiline
                        />
                    </SectionCard>

                    <SectionCard icon="create" title="Notes" subtitle="Optional">
                        <TextInput
                            style={[field, { minHeight: 110, textAlignVertical: 'top' }]}
                            placeholder="Any other note for this request"
                            placeholderTextColor={colors.placeholder}
                            value={notes}
                            onChangeText={setNotes}
                            onFocus={() => setTimeout(() => formScrollRef.current?.scrollToEnd({ animated: true }), 350)}
                            multiline
                        />
                    </SectionCard>

                    <TouchableOpacity style={[styles.saveBtn, { backgroundColor: colors.primary }]} onPress={save} disabled={saving}>
                        {saving ? <ActivityIndicator color="#FFF" /> : (
                            <>
                                <Text style={styles.saveText}>Save and Send to ERP</Text>
                                <Ionicons name="arrow-forward" size={18} color="#FFF" />
                            </>
                        )}
                    </TouchableOpacity>
                </ScrollView>
            )}

        </View>
    );
}

/** One item line: its own item search and quantity. */
function ItemLine({
    index, line, catalogue, onRetry, canRemove, onChange, onRemove, colors, field, label,
}: {
    index: number;
    line: Line;
    catalogue?: BrandItems;
    onRetry: () => void;
    canRemove: boolean;
    onChange: (patch: Partial<Line>) => void;
    onRemove: () => void;
    colors: typeof Colors.light;
    field: any[];
    label: any[];
}) {
    const searching = !line.item && line.query.trim().length >= 2;
    const items = catalogue?.items;
    const found = useMemo(
        () => (searching && items ? matchItems(items, line.query) : []),
        [searching, items, line.query],
    );

    return (
        <View style={[styles.lineBox, { borderColor: colors.border }]}>
            <View style={styles.lineHead}>
                <Text style={label}>Item {index + 1}</Text>
                {canRemove && (
                    <TouchableOpacity onPress={onRemove} hitSlop={8}>
                        <Text style={[styles.hint, { color: colors.danger }]}>Remove</Text>
                    </TouchableOpacity>
                )}
            </View>
            {line.item ? (
                <TouchableOpacity style={[styles.selected, { borderColor: colors.primary, backgroundColor: colors.primarySoft }]} onPress={() => onChange({ item: null, query: '' })}>
                    <Text style={[styles.selectedText, { color: colors.primaryVariant }]}>{line.item.item_name}</Text>
                    <Ionicons name="close-circle" size={18} color={colors.primary} />
                </TouchableOpacity>
            ) : (
                <>
                    <TextInput
                        style={field}
                        placeholder="Search item name (2+ letters)"
                        placeholderTextColor={colors.textSecondary}
                        value={line.query}
                        onChangeText={query => onChange({ query })}
                        autoCorrect={false}
                    />
                    {searching && !items && (catalogue?.error ? (
                        <TouchableOpacity onPress={onRetry}>
                            <Text style={[styles.hint, { color: colors.danger }]}>{catalogue.error} Tap to retry.</Text>
                        </TouchableOpacity>
                    ) : (
                        <Text style={[styles.hint, { color: colors.textSecondary }]}>Loading items…</Text>
                    ))}
                    {searching && !!items && found.length === 0 && (
                        <Text style={[styles.hint, { color: colors.textSecondary }]}>No items found</Text>
                    )}
                    {found.slice(0, MAX_RESULTS).map(it => (
                        <TouchableOpacity key={it.item_code} style={[styles.resultRow, { borderBottomColor: colors.border }]} onPress={() => onChange({ item: it })}>
                            <Text style={[styles.resultText, { color: colors.text }]}>{it.item_name}</Text>
                            <Text style={[styles.hint, { color: colors.textSecondary }]}>{it.item_code}</Text>
                        </TouchableOpacity>
                    ))}
                    {found.length > MAX_RESULTS && (
                        <Text style={[styles.hint, { color: colors.textSecondary }]}>
                            Showing {MAX_RESULTS} of {found.length}. Type more to narrow the list.
                        </Text>
                    )}
                </>
            )}
            <Text style={label}>Quantity</Text>
            <TextInput
                style={field}
                value={line.qty}
                onChangeText={qty => onChange({ qty })}
                keyboardType="decimal-pad"
                placeholder="Enter quantity"
                placeholderTextColor={colors.textSecondary}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1 },
    pad: { padding: 16, gap: 14, paddingBottom: 32 },
    question: { fontSize: 18, fontWeight: '800', marginTop: 4 },
    option: { flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1, borderRadius: 22, padding: 16 },
    optionTitle: { fontSize: 16, fontWeight: '800' },
    optionSub: { fontSize: 12.5, marginTop: 3 },
    brandGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    brandCard: { width: '48%', flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: Radius.lg, padding: 12 },
    brandText: { flex: 1, fontSize: 14, fontWeight: '800' },
    label: { fontSize: 12, fontWeight: '700' },
    dropdown: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    dropdownOption: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 14 },
    input: { borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, borderWidth: 1 },
    selected: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1.5, borderRadius: Radius.md, paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
    selectedText: { fontSize: 14, fontWeight: '800', flex: 1 },
    resultRow: { paddingVertical: 10, borderBottomWidth: 1, gap: 2 },
    resultText: { fontSize: 14, fontWeight: '600' },
    hint: { fontSize: 12, fontWeight: '700' },
    seriesLine: { marginBottom: 10 },
    lineBox: { gap: 8, borderWidth: 1, borderRadius: Radius.md, padding: 12 },
    lineHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    addItemBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: Radius.md, paddingVertical: 12 },
    addItemText: { fontSize: 14, fontWeight: '800' },
    fileRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: Radius.md, paddingHorizontal: 12, paddingVertical: 10 },
    fileName: { flex: 1, fontSize: 13, fontWeight: '600' },
    waiting: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
    saveBtn: { flexDirection: 'row', gap: 8, borderRadius: 16, height: 54, alignItems: 'center', justifyContent: 'center', marginTop: 4, shadowColor: '#E4572E', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
    saveText: { color: '#FFF', fontSize: 16, fontWeight: '800' },
});
