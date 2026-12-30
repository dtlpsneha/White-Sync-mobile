/**
 * One private message, drawn as chat apps do: mine on the right in green, theirs on the left in
 * white, the time (and on mine a tick, blue once read) at the end of the words, and a reply's
 * quote in its own block. Holding my own message offers to delete it.
 */

import React from 'react';
import { StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Colors } from '@/constants/theme';
import { DirectMessage } from '@/services/teamApi';
import { MINE_BG, QuotedBlock, splitQuote, THEIRS_BG } from './ReplyQuote';
import { TeamImage } from './TeamImage';
import { ExpandableText } from './ExpandableText';
import { timeOnly } from './chatUi';

type ThemeColors = typeof Colors.light;

const READ_BLUE = '#34B7F1';

export function DirectBubble({ message, theme, colors, them, onDelete, onLongPress }: {
    message: DirectMessage; theme: 'light' | 'dark'; colors: ThemeColors;
    /** The other person's first name: their "You" in a quote means themselves. */
    them: string;
    /** My own message: offered on a long press (the screen asks before deleting). */
    onDelete?: () => void;
    onLongPress?: () => void;
}) {
    const { width } = useWindowDimensions();
    const maxWidth = Math.min(width * 0.78, width >= 600 ? 480 : 340);
    const mine = message.from_me;
    const f = message.file;
    const hold = onLongPress ?? (mine && !message.deleted ? onDelete : undefined);
    const reply = message.deleted ? null : splitQuote(message.text || '');
    const words = reply ? reply.body : message.text;
    return (
        <View style={[styles.line, mine ? styles.lineMine : styles.lineTheirs]}>
            <TouchableOpacity activeOpacity={hold ? 0.85 : 1} onLongPress={hold} delayLongPress={350} disabled={!hold}>
                <View style={[styles.bubble, mine ? styles.mine : styles.theirs, {
                    maxWidth, backgroundColor: mine ? MINE_BG[theme] : THEIRS_BG[theme],
                }]}>
                    {reply && (
                        <QuotedBlock who={!mine && reply.who === 'You' ? them : reply.who} quoted={reply.quoted}
                            theme={theme} accent={colors.success} muted={colors.textSecondary} />
                    )}
                    {!message.deleted && !!f && (
                        <TeamImage a={{ document_id: message.id, filename: f.name, mime: f.mime, file_url: f.url }}
                            colors={colors} width={maxWidth - 18} onLongPress={hold} />
                    )}
                    {/* The time sits after the last words, and drops under them when there is no room. */}
                    <View style={styles.foot}>
                        {message.deleted ? (
                            <View style={styles.deleted}>
                                <Ionicons name="ban-outline" size={14} color={colors.textSecondary} />
                                <Text style={[styles.deletedText, { color: colors.textSecondary }]}>Message deleted</Text>
                            </View>
                        ) : !!words && (
                            <View style={styles.words}>
                                <ExpandableText text={words} style={[styles.body, { color: colors.text }]} accent={colors.primary} />
                            </View>
                        )}
                        <View style={styles.meta}>
                            <Text style={[styles.time, { color: colors.textSecondary }]}>{timeOnly(message.at)}</Text>
                            {mine && !message.deleted && (
                                <Ionicons name={message.read ? 'checkmark-done' : 'checkmark'} size={15}
                                    color={message.read ? READ_BLUE : colors.textSecondary} />
                            )}
                        </View>
                    </View>
                </View>
            </TouchableOpacity>
        </View>
    );
}

const styles = StyleSheet.create({
    line: { flexDirection: 'row', paddingHorizontal: 10, marginTop: 3 },
    lineMine: { justifyContent: 'flex-end' },
    lineTheirs: { justifyContent: 'flex-start' },
    bubble: {
        borderRadius: 9, paddingHorizontal: 9, paddingTop: 6, paddingBottom: 5, gap: 5,
        shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 1, shadowOffset: { width: 0, height: 1 }, elevation: 1,
    },
    mine: { borderTopRightRadius: 2 },
    theirs: { borderTopLeftRadius: 2 },
    foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', columnGap: 10 },
    words: { flexShrink: 1 },
    body: { fontSize: 15, lineHeight: 20 },
    deleted: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 },
    deletedText: { fontSize: 14.5, fontStyle: 'italic' },
    meta: { flexDirection: 'row', alignItems: 'center', gap: 3, marginLeft: 'auto' },
    time: { fontSize: 11 },
});
