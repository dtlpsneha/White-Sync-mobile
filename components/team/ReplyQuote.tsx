/**
 * Swipe right on a message to reply to it. The reply is sent with the quoted message's first
 * line at the top, so the office sees what it answers. The link is only in the text: SmartOps
 * does not keep a reply-to field, so the quote is not a real thread.
 */

import React, { useMemo, useState } from 'react';
import { Animated, PanResponder, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export interface Quote { name: string; text: string }

const SNIPPET = 120;
const TRIGGER = 60;
const MAX_PULL = 80;

/** The first line of the quoted message, shortened. */
export function quoteLine(q: Quote): string {
    const s = q.text.replace(/\s+/g, ' ').trim();
    return `↪ ${q.name}: ${s.length > SNIPPET ? `${s.slice(0, SNIPPET)}…` : s}`;
}

/** The text to send: the quote on its own line above what was typed. */
export function withQuote(q: Quote | null | undefined, body: string): string {
    return q ? `${quoteLine(q)}\n${body}` : body;
}

/** The chat's background, and the two bubble colours, in both chats. */
export const CHAT_BG = { light: '#ECE5DD', dark: '#0B141A' };
export const MINE_BG = { light: '#DCF8C6', dark: '#005C4B' };
export const THEIRS_BG = { light: '#FFFFFF', dark: '#202C33' };

/** A reply is sent as "↪ Name: quoted words" on the first line (see withQuote). */
export function splitQuote(text: string): { who: string; quoted: string; body: string } | null {
    const m = /^↪ ([^:\n]+): ([^\n]*)\n([\s\S]*)$/.exec(text);
    return m ? { who: m[1], quoted: m[2], body: m[3] } : null;
}

/** The quoted message at the top of a reply's bubble. */
export function QuotedBlock({ who, quoted, theme, accent, muted }: {
    who: string; quoted: string; theme: 'light' | 'dark'; accent: string; muted: string;
}) {
    return (
        <View style={[styles.quote, {
            backgroundColor: theme === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)', borderLeftColor: accent,
        }]}>
            <Text style={[styles.quoteWho, { color: accent }]} numberOfLines={1}>{who}</Text>
            <Text style={[styles.quoteText, { color: muted }]} numberOfLines={2}>{quoted}</Text>
        </View>
    );
}

type Tones = { primary: string; text: string; textSecondary: string; background: string; border: string };

/** The bar above the message box while replying to someone. */
export function QuoteBar({ quote, onClear, colors }: { quote: Quote; onClear: () => void; colors: Tones }) {
    return (
        <View style={[styles.bar, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <View style={[styles.stripe, { backgroundColor: colors.primary }]} />
            <View style={{ flex: 1 }}>
                <Text style={[styles.who, { color: colors.primary }]} numberOfLines={1}>Replying to {quote.name}</Text>
                <Text style={[styles.what, { color: colors.textSecondary }]} numberOfLines={1}>
                    {quote.text.replace(/\s+/g, ' ').trim() || 'Attachment'}
                </Text>
            </View>
            <TouchableOpacity onPress={onClear} hitSlop={10} accessibilityLabel="Cancel reply">
                <Ionicons name="close-circle" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
        </View>
    );
}

/** Wraps one message. Dragging it to the right past the trigger calls onReply. */
export function SwipeToReply({ onReply, enabled = true, children }: {
    onReply: () => void;
    enabled?: boolean;
    children: React.ReactNode;
}) {
    const [x] = useState(() => new Animated.Value(0));
    const responder = useMemo(() => {
        const back = () => Animated.spring(x, { toValue: 0, useNativeDriver: true, friction: 8 }).start();
        return PanResponder.create({
            // Only a mostly sideways drag to the right takes the gesture, so scrolling still works.
            // Capture: the bubble's own tap/long-press would otherwise keep the touch and never pass the drag here.
            onMoveShouldSetPanResponderCapture: (_, g) => enabled && g.dx > 12 && Math.abs(g.dy) < 10,
            onPanResponderMove: (_, g) => { x.setValue(Math.max(0, Math.min(MAX_PULL, g.dx))); },
            onPanResponderRelease: (_, g) => {
                if (g.dx >= TRIGGER) onReply();
                back();
            },
            onPanResponderTerminate: back,
        });
    }, [enabled, x, onReply]);

    const iconOpacity = x.interpolate({ inputRange: [0, TRIGGER], outputRange: [0, 1], extrapolate: 'clamp' });

    return (
        <View>
            <Animated.View pointerEvents="none" style={[styles.hint, { opacity: iconOpacity }]}>
                <Ionicons name="arrow-undo" size={20} color="#8A8F8C" />
            </Animated.View>
            <Animated.View style={{ transform: [{ translateX: x }] }} {...responder.panHandlers}>
                {children}
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    quote: { borderLeftWidth: 4, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5 },
    quoteWho: { fontSize: 12.5, fontWeight: '800' },
    quoteText: { fontSize: 13, lineHeight: 17 },
    bar: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingRight: 8 },
    stripe: { width: 3, alignSelf: 'stretch', borderRadius: 2, marginLeft: 8 },
    who: { fontSize: 12, fontWeight: '800' },
    what: { fontSize: 13 },
    hint: { position: 'absolute', left: 8, top: 0, bottom: 0, justifyContent: 'center' },
});
