// Expo Router 58 carries its own React Navigation; the theme must come from it to reach its screens.
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationProvider, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { useShareIntent } from 'expo-share-intent';
import * as SecureStore from 'expo-secure-store';
import { ShareTargetPopup } from '../components/ShareTargetPopup';
import { hasSharedFile, setSharedFile, ShareTarget } from '../services/shareInbox';
import type { PickedFile } from '../services/teamApi';
import { setSessionExpiredHandler } from '@/utils/api';
import { signOut, toLogin } from '@/utils/signOut';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';

// Debug lines are for development: in the installed app they only cost time (warnings and
// errors still go through).
if (!__DEV__) console.log = () => {};

import { ThemeProvider, useTheme } from '@/context/ThemeContext';
import { NotificationsProvider } from '@/context/NotificationsContext';
import { Colors } from '@/constants/theme';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { NotificationPopup } from '@/components/NotificationPopup';
import { CaptionStamper } from '@/components/team/CaptionStamper';
import { NotificationModal } from '@/components/NotificationModal';
import { Alert, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
// Must be imported at module scope so the background task is defined before
// the runtime tries to execute it (even when the app is not fully mounted).
import '../services/BackgroundNotificationHandler';
import { registerBackgroundNotificationTask } from '../services/BackgroundNotificationHandler';
import { notificationService } from '../services/NotificationService';
import { notifeeService } from '../services/NotifeeService';

// Set up channels and register background task as early as possible.
try { notificationService.setupChannels(); } catch (e) { console.warn('[Layout] notificationService.setupChannels failed:', e); }
try { notifeeService.setupChannels(); } catch (e) { console.warn('[Layout] notifeeService.setupChannels failed:', e); }
try { notifeeService.requestPermission(); } catch (e) { console.warn('[Layout] notifeeService.requestPermission failed:', e); }
try { registerBackgroundNotificationTask(); } catch (e) { console.warn('[Layout] registerBackgroundNotificationTask failed:', e); }

function RootLayoutContent() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  usePushNotifications();

  // A file shared from another app (see app/+native-intent.tsx). Expo Go cannot run this native
  // module, so it is switched off there.
  const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent({ disabled: inExpoGo });
  const [shared, setShared] = useState<PickedFile | null>(null); // waiting for "where should it go?"
  useEffect(() => {
    if (!hasShareIntent) return;
    const first = shareIntent.files?.[0];
    if (first) setShared({ uri: first.path, name: first.fileName, mimeType: first.mimeType });
    resetShareIntent();
    // resetShareIntent changes every render; hasShareIntent is what asks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasShareIntent, shareIntent]);

  const sendShared = async (target: ShareTarget) => {
    const file = shared;
    if (!file) return;
    if (!(await SecureStore.getItemAsync('session_cookies'))) {
      Alert.alert('Sign in first', 'Sign in to White Sync, then share the file again.');
      return;
    }
    setSharedFile(file, target);
    // The screen may already be open and have taken it; otherwise open it.
    if (!hasSharedFile()) return;
    if (target === 'team') router.navigate('/team');
    else if (target === 'dm') router.navigate('/team/direct');
    else if (target === 'quote') router.push('/quotation-request' as any);
    else router.push('/sales-orders/create' as any);
  };

  // Any request can find that ERPNext ended the session: clear this phone's copy and
  // go to login once, instead of each screen showing "Server error (401)".
  useEffect(() => {
    setSessionExpiredHandler(() => {
      signOut(false).finally(() => toLogin(router));
    });
    return () => setSessionExpiredHandler(null);
  }, [router]);

  return (
    <NavigationProvider value={theme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* Keeps every page's last items clear of the phone's bottom bar (the gap is the page background colour). */}
      <View style={{ flex: 1, paddingBottom: insets.bottom + 16, backgroundColor: Colors[theme].background }}>
        {/* Without an explicit contentStyle, the native stack's own screen
          * container defaults to white while a screen transitions/mounts —
          * briefly visible as a white flash on back navigation, especially
          * in dark mode. Matching it to the current theme's background stops
          * that flash from ever being a different color than the screen
          * underneath. */}
        <Stack screenOptions={{ headerShown: false, animation: 'fade_from_bottom', animationDuration: 280, animationTypeForReplace: 'push', contentStyle: { backgroundColor: Colors[theme].background } }} />
        <NotificationPopup />
        <CaptionStamper />
        <NotificationModal />
        <ShareTargetPopup
          file={shared}
          onPick={target => { sendShared(target); setShared(null); }}
          onClose={() => setShared(null)}
        />
      </View>
      <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
    </NavigationProvider>
  );
}

export default function RootLayout() {
  return (
    <ThemeProvider>
      <NotificationsProvider>
        <RootLayoutContent />
      </NotificationsProvider>
    </ThemeProvider>
  );
}
