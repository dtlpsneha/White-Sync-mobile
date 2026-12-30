/**
 * "Where should this file go?" -- the popup shown when a file is shared into White Sync.
 * A centred card: the file on top, then one row per place it can go. It keeps clear of the
 * status and navigation bars, scrolls on short screens and stays narrow on tablets.
 */

import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isImageAttachment } from '@/components/team/chatUi';
import { Colors, Radius, Shadow } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { ShareTarget } from '@/services/shareInbox';
import type { PickedFile } from '@/services/teamApi';

const PLACES: { target: ShareTarget; icon: keyof typeof Ionicons.glyphMap; tint: string; title: string; hint: string }[] = [
    { target: 'team', icon: 'chatbubbles', tint: '#E4572E', title: 'Team Chat', hint: 'Post it in the office chat' },
    { target: 'dm', icon: 'person', tint: '#3E7CB1', title: 'Private message', hint: 'Send it to one person' },
    { target: 'po', icon: 'cart', tint: '#2F5D50', title: 'Customer PO', hint: 'New Customer Purchase Order' },
    { target: 'quote', icon: 'document-text', tint: '#D99A14', title: 'Quotation / Proforma', hint: 'Attach to a new request' },
];

export function ShareTargetPopup({ file, onPick, onClose }: {
    file: PickedFile | null; onPick: (target: ShareTarget) => void; onClose: () => void;
}) {
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    const insets = useSafeAreaInsets();
    const { height } = useWindowDimensions();
    if (!file) return null;
    const isImage = isImageAttachment(file.mimeType, file.name);

    return (
        <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
            <View style={[styles.screen, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
                <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={onClose} accessibilityLabel="Close" />
                <View style={[styles.card, Shadow.raised(theme), {
                    backgroundColor: colors.surface, maxHeight: height - insets.top - insets.bottom - 32,
                }]}>
                    <ScrollView bounces={false} contentContainerStyle={styles.content}>
                        <Text style={[styles.title, { color: colors.text }]}>Where should this file go?</Text>

                        <View style={[styles.file, { backgroundColor: colors.surfaceSecondary }]}>
                            {isImage
                                ? <Image source={{ uri: file.uri }} style={styles.thumb} contentFit="cover" />
                                : <View style={[styles.thumb, styles.pdf]}><Ionicons name="document-text" size={22} color="#FFF" /></View>}
                            <Text style={[styles.fileName, { color: colors.text }]} numberOfLines={2}>{file.name || 'Shared file'}</Text>
                        </View>

                        {PLACES.map(p => (
                            <TouchableOpacity key={p.target} activeOpacity={0.75} onPress={() => onPick(p.target)}
                                accessibilityRole="button" style={[styles.row, { borderColor: colors.border }]}>
                                <View style={[styles.icon, { backgroundColor: `${p.tint}1F` }]}>
                                    <Ionicons name={p.icon} size={20} color={p.tint} />
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={[styles.rowTitle, { color: colors.text }]}>{p.title}</Text>
                                    <Text style={[styles.rowHint, { color: colors.textSecondary }]}>{p.hint}</Text>
                                </View>
                                <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
                            </TouchableOpacity>
                        ))}

                        <TouchableOpacity onPress={onClose} style={styles.cancel} accessibilityRole="button">
                            <Text style={[styles.cancelText, { color: colors.textSecondary }]}>Cancel</Text>
                        </TouchableOpacity>
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    screen: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16 },
    backdrop: { backgroundColor: 'rgba(10,15,25,0.55)' },
    card: { width: '100%', maxWidth: 420, borderRadius: 24, overflow: 'hidden' },
    content: { padding: 16, gap: 10 },
    title: { fontSize: 18, fontWeight: '900', textAlign: 'center', paddingVertical: 4 },
    file: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: Radius.md, padding: 10 },
    thumb: { width: 46, height: 46, borderRadius: 10 },
    pdf: { backgroundColor: '#E4572E', justifyContent: 'center', alignItems: 'center' },
    fileName: { flex: 1, fontSize: 13, fontWeight: '700' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: Radius.lg, paddingHorizontal: 12, paddingVertical: 12, minHeight: 64 },
    icon: { width: 40, height: 40, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
    rowTitle: { fontSize: 15, fontWeight: '800' },
    rowHint: { fontSize: 12, fontWeight: '600', marginTop: 2 },
    cancel: { alignItems: 'center', paddingVertical: 10 },
    cancelText: { fontSize: 14, fontWeight: '800' },
});
