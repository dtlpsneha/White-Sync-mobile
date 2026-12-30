/**
 * A round "go to the latest message" button over a chat list, shown once the reader has
 * scrolled well up. For inverted lists, where offset 0 is the newest message.
 */

import React, { useState } from 'react';
import { NativeScrollEvent, NativeSyntheticEvent, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Colors } from '@/constants/theme';

/** How far up, in points, before the button is worth showing. */
const SHOW_AFTER = 400;

export function JumpToBottom({ colors, onPress, children }: {
    colors: typeof Colors.light;
    onPress: () => void;
    children: (onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void) => React.ReactNode;
}) {
    const [far, setFar] = useState(false);
    return (
        <View style={styles.wrap}>
            {children(e => setFar(e.nativeEvent.contentOffset.y > SHOW_AFTER))}
            {far && (
                <TouchableOpacity activeOpacity={0.85} onPress={onPress} hitSlop={8}
                    accessibilityRole="button" accessibilityLabel="Go to the latest message"
                    style={[styles.button, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Ionicons name="chevron-down" size={24} color={colors.primary} />
                </TouchableOpacity>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: { flex: 1 },
    button: {
        position: 'absolute', right: 14, bottom: 12, width: 44, height: 44, borderRadius: 22, borderWidth: 1,
        justifyContent: 'center', alignItems: 'center',
        shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 5,
    },
});
