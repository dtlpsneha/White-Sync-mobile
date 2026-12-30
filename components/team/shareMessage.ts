/**
 * Sharing Team Chat messages with other apps (WhatsApp, mail, ...): hold a message to start
 * choosing, tap more messages to add them, then Share. Each file is fetched with this person's
 * own sign-in into the phone's cache and handed to the share sheet. Several photos that have
 * words get their own words written under them and go out together; where that cannot be done
 * (a PDF, a message with no file, an older build) they go one message at a time.
 *
 * Nothing leaves the phone except what the person picks in the system sheet.
 */

import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Alert, NativeModules, Share, TurboModuleRegistry } from 'react-native';

import { Attachment, Person, team } from '@/services/teamApi';
import { filedLine } from './Bubbles';
import { stampCaption } from './CaptionStamper';
import { displayName } from './chatUi';
import { itemsText } from './lrItems';

export interface Shareable {
    id?: string;
    body: string;
    author?: Person | null;
    attachment?: Attachment | null;
    deleted?: boolean;
}

/** The most files one share carries: more than this is a mistake, and slow. */
const MAX_FILES = 10;

/** An LR's item lines as the chat bubble shows them: one line per invoice, as filed. */
function itemLines(a: Attachment | null | undefined): string[] {
    return String(a?.doc_details?.items || '').split('\n').filter(Boolean);
}

/**
 * A Dispatch / LR entry as a card for sharing: customer, invoice, and each item with its
 * size and quantity. Item lines are stored as "INV: item dims × qty".
 */
function lrCard(a: Attachment): string | null {
    if (a.doc_type !== 'dispatch_lr') return null;
    const d = a.doc_details || {};
    // Items may be one per line, or comma separated on one line ("item × 820, item × 300").
    const rows: { inv: string; text: string }[] = [];
    for (const l of itemLines(a)) {
        const m = /^([^:]+):\s*(.*)$/.exec(l);
        const inv = m ? m[1].trim() : '';
        const parts: string[] = [];
        for (const piece of (m ? m[2] : l).split(',').map(p => p.trim()).filter(Boolean)) {
            // A piece with no "×" qty is the rest of the item before it (a comma inside a name).
            if (parts.length && !/×/.test(piece)) parts[parts.length - 1] += `, ${piece}`;
            else parts.push(piece);
        }
        parts.forEach(text => rows.push({ inv, text }));
    }
    if (!rows.length && !d.lr_no) return null;
    const invoice = rows.find(r => r.inv)?.inv || d.invoice_no || d.invoice_numbers || '';
    const lines = [
        '📦 Dispatch / LR Details',
        '',
        `Customer: ${d.customer || d.supplier || '-'}`,
        `Invoice No.: ${invoice || '-'}`,
    ];
    if (rows.length) {
        lines.push('', 'Dispatched Items:');
        rows.forEach((r, i) => {
            const q = /^(.*?)\s*×\s*([\d.,]+)\s*$/.exec(r.text);
            // "19 X 35.5" → "19 × 35.5" so the size reads as in the card.
            const name = (q ? q[1] : r.text).replace(/(\d)\s*[xX]\s*(?=\d)/g, '$1 × ').trim();
            const qty = q ? q[2] : '';
            lines.push(`${i + 1}. ${name}${qty ? ` – Qty: ${qty}` : ''}`);
        });
    }
    return lines.join('\n');
}

/** The message as plain words: who, what they said, how its file was filed, and an LR's items. */
export function messageText(m: Shareable): string {
    const who = m.author ? displayName(m.author.name) : 'SmartOps';
    const card = m.attachment ? lrCard(m.attachment) : null;
    if (card) return [`${who}:`, m.body.trim()].filter(Boolean).join('\n') + '\n\n' + card;
    const filed = m.attachment ? filedLine(m.attachment) : null;
    return [`${who}:`, m.body, filed, itemsLines(m.attachment)].filter(Boolean).join('\n').trim();
}

/** What an LR carried, one item per line under its invoice (see lrItems.ts). Empty for a file
 * filed without items (older filings) and for every other document type. */
export const itemsLines = itemsText;

/** A file fetched with this person's sign-in into the phone's cache. */
async function fetchFile(a: Attachment): Promise<{ uri: string; name: string; mime: string } | null> {
    const src = await team.fileSource(a);
    const name = (a.filename || `${a.document_id}.jpg`).replace(/[^\w.\- ]+/g, '_');
    const got = await FileSystem.downloadAsync(src.uri, `${FileSystem.cacheDirectory}${a.document_id.slice(0, 8)}-${name}`, { headers: src.headers });
    if (got.status !== 200) return null;
    return { uri: got.uri, name, mime: a.mime || 'image/jpeg' };
}

/** react-native-share, when this build has it: the only way to hand the share sheet files AND
 * words at once (WhatsApp shows the words as the caption). Absent in Expo Go and in a build
 * made before it was added. Its JS throws as soon as it is loaded without the native part, so
 * the native part is looked for first and the library is never loaded without it. */
function nativeShare(): { open: (o: Record<string, unknown>) => Promise<unknown> } | null {
    try {
        const there = (NativeModules as Record<string, unknown>).RNShare != null || TurboModuleRegistry.get('RNShare') != null;
        if (!there) return null;
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require('react-native-share').default ?? null;
    } catch {
        return null;
    }
}

type Fetched = NonNullable<Awaited<ReturnType<typeof fetchFile>>>;

/** One message to its own share: its file with its words as the caption. Without the native
 * module the words are copied first, to paste as the caption. */
async function shareOne(text: string, file: Fetched | null): Promise<void> {
    if (!file) {
        await Share.share({ message: text });
        return;
    }
    const native = nativeShare();
    if (native) {
        try {
            await native.open({
                url: file.uri, type: file.mime.startsWith('image/') ? 'image/*' : file.mime,
                message: text, failOnCancel: false,
            });
            return;
        } catch {
            // The module is not in this build after all: carry on with copy and paste.
        }
    }
    await Clipboard.setStringAsync(text);
    await Sharing.shareAsync(file.uri, { mimeType: file.mime, dialogTitle: file.name }).catch(() => undefined);
}

/** Every message's photo with its own words written under it, or null if any cannot be done. */
async function stampedPhotos(parts: { text: string; file: Fetched | null }[]): Promise<string[] | null> {
    if (!parts.every(p => p.file?.mime.startsWith('image/'))) return null;
    const out: string[] = [];
    try {
        for (const [i, { text, file }] of parts.entries()) {
            const photo = await FileSystem.readAsStringAsync(file!.uri, { encoding: FileSystem.EncodingType.Base64 });
            const made = await stampCaption(photo, file!.mime, text);
            if (!made) return null;
            const uri = `${FileSystem.cacheDirectory}share-${Date.now()}-${i + 1}.jpg`;
            await FileSystem.writeAsStringAsync(uri, made, { encoding: FileSystem.EncodingType.Base64 });
            out.push(uri);
        }
        return out;
    } catch {
        return null;
    }
}

/** Send messages one after another, asking before each next one. */
async function shareInTurn(parts: { text: string; file: Fetched | null }[], i = 0): Promise<void> {
    await shareOne(parts[i].text, parts[i].file);
    if (i + 1 >= parts.length) return;
    Alert.alert(`${i + 1} of ${parts.length} shared`, `Share number ${i + 2} now?`, [
        { text: 'Stop', style: 'cancel' },
        { text: `Share ${i + 2} of ${parts.length}`, onPress: () => { shareInTurn(parts, i + 1).catch(() => undefined); } },
    ]);
}

/**
 * Share these messages, oldest first.
 *
 * Words only, or files with no words, go in one share. Apps such as WhatsApp take only one
 * caption per share, so several photos with words each get their words written under them.
 */
export async function shareMessages(list: Shareable[]): Promise<void> {
    try {
        const ms = list.filter(m => !m.deleted && (m.body.trim() || m.attachment));
        if (!ms.length) return;
        const text = ms.map(messageText).join('\n\n');
        const attachments = ms.map(m => m.attachment).filter((a): a is Attachment => !!a).slice(0, MAX_FILES);
        if (!attachments.length) {
            await Share.share({ message: text });
            return;
        }
        // Only the filed line and who said it, with no words of its own: nothing to paste.
        const hasWords = ms.some(m => m.body.trim() || (m.attachment && (filedLine(m.attachment) || itemsLines(m.attachment))));

        const got = await Promise.all(ms.map(async m => ({
            text: messageText(m),
            wanted: !!m.attachment,
            file: m.attachment ? await fetchFile(m.attachment) : null,
        })));
        const files = got.map(g => g.file).filter((f): f is Fetched => !!f).slice(0, MAX_FILES);
        if (!files.length) {
            Alert.alert('Share', 'Could not get the files to share. Try again.');
            return;
        }
        const missing = got.filter(g => g.wanted && !g.file).length;
        if (missing) Alert.alert('Share', `${missing} file(s) could not be fetched and are left out.`);

        if (hasWords && ms.length > 1) {
            const parts = got.slice(0, MAX_FILES);
            const together = nativeShare();
            const photos = together ? await stampedPhotos(parts) : null;
            if (together && photos) {
                await together.open({ urls: photos, type: 'image/*', failOnCancel: false });
                return;
            }
            await shareInTurn(parts);
            return;
        }
        if (files.length === 1) {
            if (hasWords) {
                if (!nativeShare()) Alert.alert('Text copied', 'Paste it as the caption in the app you pick.');
                await shareOne(text, files[0]);
                return;
            }
        }

        const native = nativeShare();
        if (native) {
            const mimes = new Set(files.map(f => f.mime.split('/')[0]));
            try {
                await native.open({
                    ...(files.length === 1 ? { url: files[0].uri } : { urls: files.map(f => f.uri) }),
                    type: mimes.size === 1 && mimes.has('image') ? 'image/*' : '*/*',
                    failOnCancel: false,
                });
                return;
            } catch {
                // The module is not in this build after all: share them one at a time.
            }
        }

        if (!(await Sharing.isAvailableAsync())) {
            Alert.alert('Share', 'Sharing a file is not available on this phone.');
            return;
        }
        // No native share module (Expo Go, an older build): one file per share sheet.
        const sendFrom = async (i: number): Promise<void> => {
            const f = files[i];
            await Sharing.shareAsync(f.uri, { mimeType: f.mime, dialogTitle: f.name }).catch(() => undefined);
            if (i + 1 < files.length) {
                Alert.alert(`Sent ${i + 1} of ${files.length}`, `Share file ${i + 2} of ${files.length} now?`, [
                    { text: 'Stop', style: 'cancel' },
                    { text: `Share ${i + 2} of ${files.length}`, onPress: () => { sendFrom(i + 1); } },
                ]);
            }
        };
        await sendFrom(0);
    } catch (e: any) {
        Alert.alert('Share', `Could not share: ${e?.message || e}`);
    }
}
