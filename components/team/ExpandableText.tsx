/**
 * A message body that is long shows its first few lines with "View more" under it, which opens
 * the full text; "View less" closes it again. Short messages show as they always did.
 */

import React, { useState } from 'react';
import { StyleProp, StyleSheet, Text, TextStyle, TouchableOpacity } from 'react-native';

const PREVIEW_LINES = 4;
const LONG_CHARS = 220;

/** Long by length, or by line breaks that would push it past the preview. */
export function isLongText(text: string): boolean {
    const breaks = (text.match(/\n/g) ?? []).length;
    return text.length > LONG_CHARS || breaks >= PREVIEW_LINES;
}

export function ExpandableText({ text, style, accent }: {
    text: string;
    style: StyleProp<TextStyle>;
    accent: string;
}) {
    const [open, setOpen] = useState(false);
    const long = isLongText(text);
    return (
        <>
            <Text style={style} numberOfLines={long && !open ? PREVIEW_LINES : undefined}>{text}</Text>
            {long && (
                <TouchableOpacity onPress={() => setOpen(o => !o)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button" style={styles.toggle}>
                    <Text style={[styles.toggleText, { color: accent }]}>{open ? 'View less' : 'View more'}</Text>
                </TouchableOpacity>
            )}
        </>
    );
}

const styles = StyleSheet.create({
    toggle: { alignSelf: 'flex-start', marginTop: 4 },
    toggleText: { fontSize: 13, fontWeight: '800' },
});
