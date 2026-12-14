import React from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Colors, Radius, Shadow } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

/** What a saved quotation request reports back: the ERP draft and what happened to its email. */
export type SaveResult = {
    docName: string;
    typeLabel: string;
    brandLabel: string;
    customerLabel: string;
    isNewCustomer: boolean;
    boExecutive?: string;
    itemCount: number;
    date: string;
    email:
        | { status: 'sent'; to: string; cc: string[] }
        | { status: 'failed'; error: string }
        | { status: 'skipped'; reason: string };
};

function Row({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) {
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    return (
        <View style={styles.row}>
            <View style={[styles.rowIcon, { backgroundColor: colors.primarySoft }]}>
                <Ionicons name={icon} size={16} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>{label}</Text>
                <Text style={[styles.rowValue, { color: colors.text }]}>{value}</Text>
            </View>
        </View>
    );
}

/** The success dialog after "Save and Send to ERP": the saved draft, its details and the email's recipients. */
export function SaveResultDialog({ result, onClose }: { result: SaveResult | null; onClose: () => void }) {
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    if (!result) return null;

    const sent = result.email.status === 'sent';
    const failed = result.email.status === 'failed';
    const accent = failed ? colors.warning : sent ? colors.success : colors.textSecondary;
    const emailTitle = sent ? 'Email sent' : 'Email not sent';
    const emailText =
        result.email.status === 'sent'
            ? undefined
            : result.email.status === 'failed'
              ? result.email.error
              : result.email.reason;

    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose}>
            <View style={styles.backdrop}>
                <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
                <View style={[styles.card, Shadow.card(theme), { backgroundColor: colors.surface }]}>
                    <View style={styles.head}>
                        <View style={[styles.badge, { backgroundColor: colors.success }]}>
                            <Ionicons name="checkmark" size={26} color={colors.onPrimary} />
                        </View>
                        <Text style={[styles.title, { color: colors.text }]}>Saved in ERP</Text>
                        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                            {result.typeLabel} saved as a Draft
                        </Text>
                        <View style={[styles.docChip, { backgroundColor: colors.ink2 }]}>
                            <Text style={[styles.docText, { color: colors.onInk }]}>{result.docName}</Text>
                        </View>
                    </View>

                    <View style={[styles.section, { borderColor: colors.border }]}>
                        <Row icon="business-outline" label="Customer" value={result.customerLabel + (result.isNewCustomer ? ' (new)' : '')} />
                        <Row icon="pricetag-outline" label="Brand" value={result.brandLabel} />
                        {!!result.boExecutive && <Row icon="person-outline" label="BO Executive" value={result.boExecutive} />}
                        <Row icon="cube-outline" label="Items" value={`${result.itemCount} ${result.itemCount === 1 ? 'item' : 'items'}`} />
                        <Row icon="calendar-outline" label="Date" value={result.date} />
                    </View>

                    <View style={[styles.emailBox, { backgroundColor: colors.surfaceSecondary, borderColor: accent }]}>
                        <View style={styles.emailHead}>
                            <Ionicons name={sent ? 'mail' : 'mail-unread-outline'} size={18} color={accent} />
                            <Text style={[styles.emailTitle, { color: accent }]}>{emailTitle}</Text>
                        </View>
                        {result.email.status === 'sent' ? (
                            <>
                                <Text style={[styles.emailLine, { color: colors.text }]}>
                                    <Text style={styles.emailKey}>To  </Text>{result.email.to}
                                </Text>
                                {result.email.cc.length > 0 && (
                                    <Text style={[styles.emailLine, { color: colors.text }]}>
                                        <Text style={styles.emailKey}>CC  </Text>{result.email.cc.join(', ')}
                                    </Text>
                                )}
                            </>
                        ) : (
                            <Text style={[styles.emailLine, { color: colors.textSecondary }]}>{emailText}</Text>
                        )}
                    </View>

                    <TouchableOpacity
                        onPress={onClose}
                        activeOpacity={0.85}
                        style={[styles.button, { backgroundColor: colors.primary }]}
                        accessibilityRole="button"
                        accessibilityLabel="Done"
                    >
                        <Text style={[styles.buttonText, { color: colors.onPrimary }]}>Done</Text>
                    </TouchableOpacity>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(18, 20, 18, 0.55)', justifyContent: 'center', padding: 22 },
    card: { borderRadius: Radius.xl, padding: 22, gap: 16 },
    head: { alignItems: 'center', gap: 6 },
    badge: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
    title: { fontSize: 20, fontWeight: '800' },
    subtitle: { fontSize: 13, fontWeight: '600' },
    docChip: { marginTop: 6, paddingHorizontal: 14, paddingVertical: 6, borderRadius: Radius.pill },
    docText: { fontSize: 15, fontWeight: '800', letterSpacing: 0.3 },
    section: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 10, gap: 10 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    rowIcon: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    rowLabel: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
    rowValue: { fontSize: 15, fontWeight: '600', marginTop: 1 },
    emailBox: { borderRadius: Radius.md, borderWidth: 1, padding: 12, gap: 6 },
    emailHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    emailTitle: { fontSize: 14, fontWeight: '800' },
    emailLine: { fontSize: 13, lineHeight: 19 },
    emailKey: { fontWeight: '800' },
    button: { borderRadius: Radius.pill, paddingVertical: 14, alignItems: 'center' },
    buttonText: { fontSize: 16, fontWeight: '800' },
});
