/**
 * Picking the one photo or PDF a post or reply carries -- camera, gallery or a file.
 * Shared by the composer and the reply bar so both ask for permission the same way.
 */

import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import React from 'react';
import { Alert, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { PickedFile } from '@/services/teamApi';
import { Sheet } from './Sheet';

export async function takePhoto(): Promise<PickedFile | null> {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
        Alert.alert('Camera', 'Allow the camera in Settings to take a photo of the PO.');
        return null;
    }
    // allowsEditing opens the system crop screen: a straight, tight crop of the paper reads better.
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: true });
    return r.canceled ? null : { uri: r.assets[0].uri, name: r.assets[0].fileName, mimeType: r.assets[0].mimeType };
}

export async function choosePhoto(): Promise<PickedFile | null> {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
        Alert.alert('Photos', 'Allow photo access in Settings to attach a picture.');
        return null;
    }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: true });
    return r.canceled ? null : { uri: r.assets[0].uri, name: r.assets[0].fileName, mimeType: r.assets[0].mimeType };
}

export async function chooseFile(): Promise<PickedFile | null> {
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true });
    return r.canceled ? null : { uri: r.assets[0].uri, name: r.assets[0].name, mimeType: r.assets[0].mimeType };
}

const SOURCES = [
    { icon: 'camera', label: 'Camera', hint: 'Take a photo', tint: '#E4572E', pick: takePhoto },
    { icon: 'images', label: 'Gallery', hint: 'Choose a photo', tint: '#7A5AC8', pick: choosePhoto },
    { icon: 'document-text', label: 'Document', hint: 'PDF or image', tint: '#2F7DD1', pick: chooseFile },
] as const;

/** Ask where the attachment comes from. */
export function AttachSheet({ visible, onClose, onPicked }: {
    visible: boolean; onClose: () => void; onPicked: (f: PickedFile) => void;
}) {
    const theme = useColorScheme() ?? 'light';
    const colors = Colors[theme];
    const choose = (pick: () => Promise<PickedFile | null>) => {
        onClose();
        const run = async () => {
            try {
                const f = await pick();
                if (f) onPicked(f);
            } catch (e: any) {
                Alert.alert('Attach', `Could not attach: ${e?.message || e}`);
            }
        };
        // iOS cannot open the camera or a picker while the sheet is still closing.
        setTimeout(run, Platform.OS === 'ios' ? 500 : 0);
    };
    return (
        <Sheet visible={visible} title="Attach" subtitle="Add a photo or a PDF" onClose={onClose}>
            <View style={styles.row}>
                {SOURCES.map(o => (
                    <TouchableOpacity key={o.label} activeOpacity={0.8} onPress={() => choose(o.pick)}
                        accessibilityRole="button" accessibilityLabel={`${o.label}: ${o.hint}`}
                        style={[styles.tile, { backgroundColor: colors.background, borderColor: colors.border }]}>
                        <View style={[styles.icon, { backgroundColor: o.tint }]}>
                            <Ionicons name={o.icon} size={26} color="#FFF" />
                        </View>
                        <Text style={[styles.label, { color: colors.text }]} numberOfLines={1}>{o.label}</Text>
                        <Text style={[styles.hint, { color: colors.textSecondary }]} numberOfLines={2}>{o.hint}</Text>
                    </TouchableOpacity>
                ))}
            </View>
            <TouchableOpacity activeOpacity={0.8} onPress={onClose} accessibilityRole="button"
                style={[styles.close, { borderColor: colors.border }]}>
                <Text style={[styles.label, { color: colors.text }]}>Close</Text>
            </TouchableOpacity>
        </Sheet>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', gap: 10, width: '100%', maxWidth: 480, alignSelf: 'center' },
    tile: { flex: 1, alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 18, paddingVertical: 16, paddingHorizontal: 6 },
    icon: { width: 56, height: 56, borderRadius: 28, justifyContent: 'center', alignItems: 'center', marginBottom: 2 },
    label: { fontSize: 14, fontWeight: '800' },
    hint: { fontSize: 11.5, textAlign: 'center' },
    close: {
        width: '100%', maxWidth: 480, alignSelf: 'center', minHeight: 48, borderWidth: 1, borderRadius: 14,
        justifyContent: 'center', alignItems: 'center',
    },
});
