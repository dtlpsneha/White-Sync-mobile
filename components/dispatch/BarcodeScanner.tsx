/**
 * Full-screen camera that reads our Code128 item labels, one unit per scan.
 *
 * A label held in front of the camera is read many times a second, so the same code counts
 * again only after it has been out of view for a moment.
 *
 * The camera is native code: an app build made before it was added does not have it. It is
 * loaded only when present, so such a build says so instead of crashing.
 */
import React, { useRef } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type CameraLib = typeof import('expo-camera');

const camera: CameraLib | null = requireOptionalNativeModule('ExpoCamera')
    ? (require('expo-camera') as CameraLib)
    : null;

export const scannerAvailable = !!camera;

const GAP_MS = 1200;

export function BarcodeScanner({ visible, onCode, onClose, message, tone }: {
    visible: boolean; onCode: (code: string) => void; onClose: () => void;
    message?: string; tone?: 'ok' | 'bad';
}) {
    if (!camera) return null;
    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
            {visible && <Scanner lib={camera} onCode={onCode} onClose={onClose} message={message} tone={tone} />}
        </Modal>
    );
}

function Scanner({ lib, onCode, onClose, message, tone }: {
    lib: CameraLib; onCode: (code: string) => void; onClose: () => void; message?: string; tone?: 'ok' | 'bad';
}) {
    const insets = useSafeAreaInsets();
    const [permission, askPermission] = lib.useCameraPermissions();
    const seen = useRef<{ code: string; at: number }>({ code: '', at: 0 });

    const read = ({ data }: { data: string }) => {
        const now = Date.now();
        const held = data === seen.current.code && now - seen.current.at < GAP_MS;
        seen.current = { code: data, at: now };
        if (!held) onCode(data);
    };

    return (
        <View style={styles.page}>
            {permission?.granted ? (
                <lib.CameraView
                    style={StyleSheet.absoluteFill}
                    barcodeScannerSettings={{ barcodeTypes: ['code128', 'code39', 'ean13', 'ean8', 'upc_a', 'qr'] }}
                    onBarcodeScanned={read}
                />
            ) : (
                <View style={styles.center}>
                    <Text style={styles.text}>The camera is needed to scan labels.</Text>
                    <TouchableOpacity style={styles.button} onPress={() => askPermission()}>
                        <Text style={styles.buttonText}>Allow camera</Text>
                    </TouchableOpacity>
                </View>
            )}
            <TouchableOpacity style={[styles.close, { top: insets.top + 12 }]} onPress={onClose} hitSlop={12}>
                <Ionicons name="close" size={26} color="#FFF" />
            </TouchableOpacity>
            <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
                <Text style={[styles.banner, tone === 'bad' && styles.bad, tone === 'ok' && styles.ok]}>
                    {message || 'Point at an item label'}
                </Text>
                <TouchableOpacity style={styles.button} onPress={onClose}>
                    <Text style={styles.buttonText}>Done scanning</Text>
                </TouchableOpacity>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: '#000' },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 14, padding: 24 },
    text: { color: '#FFF', fontSize: 15, textAlign: 'center' },
    close: { position: 'absolute', right: 16, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center' },
    footer: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 16, gap: 12, backgroundColor: 'rgba(0,0,0,0.55)' },
    banner: { color: '#FFF', fontSize: 15, fontWeight: '800', textAlign: 'center', borderRadius: 12, padding: 10, overflow: 'hidden' },
    ok: { backgroundColor: '#2F7D5B' },
    bad: { backgroundColor: '#C0392B' },
    button: { backgroundColor: '#E4572E', borderRadius: 14, paddingHorizontal: 22, paddingVertical: 13, alignItems: 'center' },
    buttonText: { color: '#FFF', fontSize: 15, fontWeight: '800' },
});
