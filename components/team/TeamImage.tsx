/**
 * A photo or PDF someone posted. Photos load with the SmartOps sign-in headers and open
 * full screen when tapped; a PDF shows as a file row that opens in the app. Any other file
 * goes to the phone's share sheet.
 */

import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

import { Colors } from '@/constants/theme';
import { pdfViewerHtml, saveStatementToDownloads } from '@/services/customerStatements';
import { Attachment, team } from '@/services/teamApi';
import { isImageAttachment } from './chatUi';

type Source = { uri: string; headers: Record<string, string> };

export function TeamImage({ a, colors, width, onDark = false, onLongPress }: {
    a: Attachment; colors: typeof Colors.light; width: number; onDark?: boolean;
    /** The bubble's own long press, so holding on the file does the same as holding the bubble. */
    onLongPress?: () => void;
}) {
    const [source, setSource] = useState<Source | null>(null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        let live = true;
        team.fileSource(a).then(s => { if (live) setSource(s); });
        return () => { live = false; };
    }, [a]);

    if (!isImageAttachment(a.mime, a.filename)) {
        return <FileRow a={a} colors={colors} width={width} onDark={onDark} onLongPress={onLongPress} />;
    }

    return (
        <>
            <TouchableOpacity activeOpacity={0.9} onPress={() => setOpen(true)} disabled={!source}
                onLongPress={onLongPress} delayLongPress={350}>
                <View style={[styles.photo, { width, height: width * 0.75, backgroundColor: colors.surfaceSecondary }]}>
                    {source
                        ? <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
                        : <Ionicons name="image-outline" size={32} color={colors.textSecondary} />}
                </View>
            </TouchableOpacity>
            <Viewer visible={open} source={source} onClose={() => setOpen(false)} />
        </>
    );
}

type OpenPdf = { fileName: string; uri: string; base64: string };

function FileRow({ a, colors, width, onDark, onLongPress }: {
    a: Attachment; colors: typeof Colors.light; width: number; onDark: boolean; onLongPress?: () => void;
}) {
    const insets = useSafeAreaInsets();
    const [busy, setBusy] = useState(false);
    const [pdf, setPdf] = useState<OpenPdf | null>(null);
    const isPdf = (a.mime || '').includes('pdf') || /\.pdf$/i.test(a.filename || '');

    const share = (uri: string, name: string) =>
        Sharing.shareAsync(uri, { mimeType: isPdf ? 'application/pdf' : a.mime || undefined, dialogTitle: name });

    const open = async () => {
        setBusy(true);
        try {
            const src = await team.fileSource(a);
            const fileName = (a.filename || (isPdf ? 'Document.pdf' : 'File')).replace(/[^\w.\- ]+/g, '_');
            const got = await FileSystem.downloadAsync(src.uri,
                `${FileSystem.cacheDirectory}${a.document_id.slice(0, 8)}-${fileName}`, { headers: src.headers });
            if (got.status !== 200) throw new Error(`HTTP ${got.status}`);
            if (isPdf) {
                const base64 = await FileSystem.readAsStringAsync(got.uri, { encoding: FileSystem.EncodingType.Base64 });
                setPdf({ fileName, uri: got.uri, base64 });
            } else {
                await share(got.uri, fileName);
            }
        } catch {
            Alert.alert('Could not open', 'The file could not be opened. Check your connection and try again.');
        } finally {
            setBusy(false);
        }
    };

    const download = () => {
        if (!pdf) return;
        const saved = (() => { try { return saveStatementToDownloads(pdf); } catch { return ''; } })();
        if (saved) Alert.alert('Saved', `${pdf.fileName} was saved to Downloads.`);
        else Alert.alert('Not saved', 'Could not save the file to Downloads.');
    };

    return (
        <>
            <TouchableOpacity activeOpacity={0.8} onPress={open} disabled={busy} onLongPress={onLongPress} delayLongPress={350}
                style={[styles.file, { backgroundColor: onDark ? 'rgba(255,255,255,0.16)' : colors.background, width }]}>
                <View style={[styles.fileIcon, { backgroundColor: '#E4572E' }]}>
                    {busy ? <ActivityIndicator color="#FFF" /> : <Ionicons name="document-text" size={20} color="#FFF" />}
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={[styles.fileName, { color: onDark ? '#FFF' : colors.text }]} numberOfLines={2}>
                        {a.filename || 'Document.pdf'}
                    </Text>
                    <Text style={[styles.fileKind, { color: onDark ? 'rgba(255,255,255,0.7)' : colors.textSecondary }]}>
                        {isPdf ? 'PDF' : 'File'} · Tap to open
                    </Text>
                </View>
            </TouchableOpacity>
            <Modal visible={!!pdf} animationType="slide" onRequestClose={() => setPdf(null)}>
                <View style={[styles.pdfPage, { paddingBottom: insets.bottom }]}>
                    <View style={[styles.pdfBar, { paddingTop: insets.top + 8 }]}>
                        <TouchableOpacity onPress={() => setPdf(null)} style={styles.pdfBtn} hitSlop={8} accessibilityLabel="Close">
                            <Ionicons name="close" size={24} color="#FFF" />
                        </TouchableOpacity>
                        <Text style={styles.pdfTitle} numberOfLines={1}>{pdf?.fileName}</Text>
                        <TouchableOpacity onPress={download} style={styles.pdfBtn} hitSlop={8} accessibilityLabel="Download">
                            <Ionicons name="download-outline" size={22} color="#FFF" />
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => { if (pdf) share(pdf.uri, pdf.fileName).catch(() => undefined); }}
                            style={styles.pdfBtn} hitSlop={8} accessibilityLabel="Share">
                            <Ionicons name="share-social-outline" size={22} color="#FFF" />
                        </TouchableOpacity>
                    </View>
                    {pdf && <WebView originWhitelist={['*']} source={{ html: pdfViewerHtml(pdf.base64) }} javaScriptEnabled style={{ flex: 1 }} />}
                </View>
            </Modal>
        </>
    );
}

function Viewer({ visible, source, onClose }: { visible: boolean; source: Source | null; onClose: () => void }) {
    const insets = useSafeAreaInsets();
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <Pressable style={styles.viewer} onPress={onClose}>
                {source && <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" />}
                <TouchableOpacity onPress={onClose} style={[styles.close, { top: insets.top + 12 }]} hitSlop={12}>
                    <Ionicons name="close" size={26} color="#FFF" />
                </TouchableOpacity>
            </Pressable>
        </Modal>
    );
}

/** What SmartOps read from the photo, in one quiet line ("Read as: purchase order · PO-112"). */
export function readLine(a: Attachment): string {
    if (a.read_failed) return "Couldn't read it";
    if (a.status === 'received' || !a.status) return 'SmartOps is reading it…';
    const read = [a.kind && a.kind !== 'unknown' ? a.kind.replace(/_/g, ' ') : null, a.ref, a.party].filter(Boolean).join(' · ');
    return read ? `Read as: ${read}` : '';
}

const styles = StyleSheet.create({
    photo: { borderRadius: 14, overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
    file: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, padding: 8 },
    fileIcon: { width: 40, height: 40, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
    fileName: { fontSize: 13, fontWeight: '700' },
    fileKind: { fontSize: 11, marginTop: 1 },
    pdfPage: { flex: 1, backgroundColor: '#111827' },
    pdfBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 10 },
    pdfBtn: { width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
    pdfTitle: { flex: 1, color: '#FFF', fontSize: 14, fontWeight: '700', marginHorizontal: 6 },
    viewer: { flex: 1, backgroundColor: '#000' },
    close: {
        position: 'absolute', right: 16, width: 44, height: 44, borderRadius: 22,
        backgroundColor: 'rgba(255,255,255,0.18)', justifyContent: 'center', alignItems: 'center',
    },
});
