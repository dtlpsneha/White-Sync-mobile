import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { isRunningInExpoGo } from 'expo';
import { notificationService } from '../services/NotificationService';
import { apiPost } from '../utils/api';
import { apiUrl } from '../constants/config';
import { notificationTarget } from '../utils/notificationTarget';
import { useNotifications } from '@/context/NotificationsContext';

/**
 * Registers this device's Expo push token against the logged-in ERPNext
 * user (`register_push_token`), so the server can push a notification to
 * them directly — e.g. when a Quotation is assigned to them — without the
 * app needing to be open. Notification persistence is handled by
 * NotificationsContext which stores them to disk.
 */
async function registerForPushNotificationsAsync(): Promise<string | undefined> {
    if (!Device.isDevice) {
        console.log('[usePushNotifications] Not a physical device, skipping');
        return undefined;
    }
    // Expo Go has no remote push on Android (removed in SDK 53): asking for a token there
    // throws, and the retry loop below would show that error every few seconds.
    // `isRunningInExpoGo()` is Expo's own check; `Constants.executionEnvironment` did not
    // report Expo Go as `storeClient` on SDK 58, so that test let the error through.
    if (isRunningInExpoGo()) return undefined;

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
        console.log('[usePushNotifications] Requesting notification permissions...');
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
    }
    if (finalStatus !== 'granted') {
        console.log('[usePushNotifications] Notification permission denied');
        return undefined;
    }

    const projectId = Constants.expoConfig?.extra?.eas?.projectId;
    if (!projectId) {
        console.log('[usePushNotifications] No EAS project ID found in app.json');
        return undefined;
    }

    try {
        console.log('[usePushNotifications] Getting Expo push token...');
        const tokenResponse = await Notifications.getExpoPushTokenAsync({ projectId });
        console.log('[usePushNotifications] ✅ Got token:', tokenResponse.data.substring(0, 20) + '...');
        return tokenResponse.data;
    } catch (error) {
        console.error('[usePushNotifications] Failed to get Expo push token:', error);
        return undefined;
    }
}

async function registerTokenWithServer(token: string): Promise<boolean> {
    try {
        const sessionCookies = await SecureStore.getItemAsync('session_cookies');
        if (!sessionCookies) {
            console.log('[usePushNotifications] No session cookies, skipping token registration');
            return false;
        }
        console.log('[usePushNotifications] Registering token:', token.substring(0, 20) + '...');
        const res = await apiPost(apiUrl('/api/method/register_push_token'), { token }, sessionCookies);
        if (res.ok) {
            console.log('[usePushNotifications] ✅ Token registered successfully');
            return true;
        } else {
            console.error('[usePushNotifications] Token registration failed:', res.data);
            return false;
        }
    } catch (error) {
        console.error('[usePushNotifications] Failed to register push token with server:', error);
        return false;
    }
}

/**
 * Registers this device's push token for whichever user is logged in right now.
 * Call it right after a successful login: the hook below only registers at app
 * start / on foreground, so without this a user who logs in (or switches user)
 * keeps a stale token on the server and never receives pushes until the app is
 * restarted.
 */
export async function registerPushTokenForCurrentUser(): Promise<boolean> {
    registered = null; // a sign-in always tells the server, even if the token is the same
    return registerIfNeeded();
}

/** The token and session last given to the server in this app run. */
let registered: string | null = null;

/** Gives the server this device's token once per session (and again if the token changes). */
async function registerIfNeeded(): Promise<boolean> {
    // No session (the login screen): there is no one to register for, so no token is fetched.
    const session = await SecureStore.getItemAsync('session_cookies');
    if (!session) return false;
    const token = await registerForPushNotificationsAsync();
    if (!token) return false;
    const key = `${session}|${token}`;
    if (registered === key) return true;
    const sent = await registerTokenWithServer(token);
    if (sent) registered = key;
    return sent;
}

export const usePushNotifications = () => {
    const { markAsRead } = useNotifications();
    const markReadRef = useRef(markAsRead);
    markReadRef.current = markAsRead;
    const router = useRouter();
    const responseListener = useRef<Notifications.Subscription | undefined>(undefined);

    useEffect(() => {
        notificationService.setupChannels();

        let cancelled = false;
        // Expo Go cannot have a push token at all, so there is nothing to register.
        const noRemotePush = isRunningInExpoGo();

        // At start and on each return to the app: registered once per session (a sign-in
        // registers through registerPushTokenForCurrentUser), so a return to the app does
        // not ask Expo and the server again each time; a failed try is retried on the next.
        const registerAndSend = () => {
            if (!noRemotePush) registerIfNeeded().catch(() => undefined);
        };
        registerAndSend();
        const appStateSub = AppState.addEventListener('change', state => {
            if (state === 'active') registerAndSend();
        });

        // Tapping a notification opens its quotation, or its Team job. The same response can
        // arrive from both the listener and the cold-start lookup, so open it once.
        let handledResponseId: string | null = null;
        const openFromResponse = (response: Notifications.NotificationResponse | null) => {
            if (!response) return;
            const key = response.notification.request.identifier;
            if (key === handledResponseId) return;
            const target = notificationTarget(response.notification.request.content.data);
            markReadRef.current(key);
            if (target) {
                handledResponseId = key;
                router.push(target);
            }
            // A later JS reload must not replay this old tap.
            Notifications.clearLastNotificationResponseAsync?.().catch(() => { });
        };
        responseListener.current = Notifications.addNotificationResponseReceivedListener(openFromResponse);

        // App was closed and launched by tapping a push: the listener above misses it.
        Notifications.getLastNotificationResponseAsync()
            .then(response => { setTimeout(() => { if (!cancelled) openFromResponse(response); }, 800); })
            .catch(() => { });

        return () => {
            cancelled = true;
            appStateSub.remove();
            responseListener.current?.remove();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

};
