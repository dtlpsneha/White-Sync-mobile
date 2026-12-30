/**
 * Writes words under a photo, making one new picture. Used when several LRs are shared at once:
 * apps such as WhatsApp take no separate caption per photo, so each photo carries its own.
 *
 * The drawing is done on a canvas in a hidden web view (already part of the app, so no new
 * native module). `<CaptionStamper />` is mounted once, at the root; `stampCaption` asks it.
 */

import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

type Job = { id: number; html: string; done: (jpegBase64: string | null) => void };

const TIMEOUT_MS = 20000;
let show: ((job: Job | null) => void) | null = null;
let next = 0;
let queue: Promise<unknown> = Promise.resolve(); // one picture at a time

/** The photo (base64) with `text` below it, as a JPEG in base64; null if it could not be made. */
export function stampCaption(photoBase64: string, mime: string, text: string): Promise<string | null> {
    const run = () => new Promise<string | null>(resolve => {
        if (!show) { resolve(null); return; }
        const id = ++next;
        const finish = (result: string | null) => {
            clearTimeout(timer);
            show?.(null);
            resolve(result);
        };
        const timer = setTimeout(() => finish(null), TIMEOUT_MS);
        show({ id, html: page(photoBase64, mime, text), done: finish });
    });
    const result = queue.then(run, run);
    queue = result;
    return result;
}

function page(photo: string, mime: string, text: string): string {
    const words = JSON.stringify(text).replace(/</g, '\\u003c');
    const src = JSON.stringify(`data:${mime};base64,${photo}`);
    return `<!doctype html><html><body><script>
var send = function (s) { window.ReactNativeWebView.postMessage(s); };
var img = new Image();
img.onerror = function () { send(''); };
img.onload = function () {
  try {
    var W = Math.min(Math.max(img.naturalWidth, 900), 1280);
    var photoH = Math.round(img.naturalHeight * W / img.naturalWidth);
    var size = Math.round(W / 32), line = Math.round(size * 1.4), pad = Math.round(W / 28);
    var c = document.createElement('canvas'), x = c.getContext('2d');
    var font = size + 'px sans-serif';
    x.font = font;
    var rows = [];
    ${words}.split('\\n').forEach(function (part) {
      var row = '';
      part.split(' ').forEach(function (word) {
        var tried = row ? row + ' ' + word : word;
        if (row && x.measureText(tried).width > W - pad * 2) { rows.push(row); row = word; }
        else row = tried;
      });
      rows.push(row);
    });
    c.width = W;
    c.height = photoH + rows.length * line + pad * 2;
    x.fillStyle = '#FFFFFF';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(img, 0, 0, W, photoH);
    x.fillStyle = '#111111';
    x.font = font;
    x.textBaseline = 'top';
    rows.forEach(function (row, i) { x.fillText(row, pad, photoH + pad + i * line); });
    send(c.toDataURL('image/jpeg', 0.88).split(',')[1]);
  } catch (e) { send(''); }
};
img.src = ${src};
</script></body></html>`;
}

export function CaptionStamper() {
    const [job, setJob] = useState<Job | null>(null);
    useEffect(() => {
        show = setJob;
        return () => { show = null; };
    }, []);

    if (!job) return null;
    return (
        <View style={styles.hidden} pointerEvents="none">
            <WebView key={job.id} originWhitelist={['*']} source={{ html: job.html }} javaScriptEnabled
                onMessage={e => job.done(e.nativeEvent.data || null)}
                onError={() => job.done(null)} />
        </View>
    );
}

const styles = StyleSheet.create({ hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, left: -10, top: -10 } });
