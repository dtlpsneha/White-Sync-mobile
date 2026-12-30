import { apiUrl } from '@/constants/config';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Image, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View, type ScrollViewInstance } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiPost } from '../utils/api';

import { AiBubble, AiSearchBar } from '@/components/AiSearchBar';
import { SectionHeader } from '@/components/dashboard/SectionHeader';
import { enterItem } from '@/constants/motion';
import { Colors, Gradients } from '@/constants/theme';
import { useTheme } from '@/context/ThemeContext';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { usePendingAlerts } from '@/hooks/usePendingAlerts';
import { readData, saveData, savedLabel } from '@/utils/savedData';
import { sessionCache, type HomeSnapshot } from '@/utils/sessionCache';
import { signOut, toLogin } from '@/utils/signOut';
import { LinearGradient } from 'expo-linear-gradient';

import { useResponsive } from '../hooks/useResponsive';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Card that dips slightly while pressed. No vibration. */
function Tappable({ onPress, style, children }: { onPress: () => void; style?: any; children: React.ReactNode }) {
    const scale = useSharedValue(1);
    const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
    return (
        <AnimatedPressable
            onPressIn={() => { scale.value = withTiming(0.97, { duration: 90 }); }}
            onPressOut={() => { scale.value = withTiming(1, { duration: 140 }); }}
            onPress={onPress}
            style={[style, pressStyle]}
        >
            {children}
        </AnimatedPressable>
    );
}







export default function HomeScreen() {
    const router = useRouter();
    const colorScheme = useColorScheme();
    const { toggleTheme } = useTheme();
    const theme = colorScheme ?? 'light';
    const colors = Colors[theme];
    const { s, vs, ms, width } = useResponsive();
    const insets = useSafeAreaInsets();
    const { pending, clear } = usePendingAlerts();
    const styles = getStyles(theme, { s, vs, ms, width });

    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
    // First visit this app session? Only then do the sections animate in.
    const firstVisit = useRef(!sessionCache.home).current;
    const [userName, setUserName] = useState<string | null>(sessionCache.home?.userName ?? null);
    const [loading, setLoading] = useState(!sessionCache.home);
    const [statsReady, setStatsReady] = useState(!!sessionCache.home?.statsLoaded);
    const [refreshing, setRefreshing] = useState(false);
    const [permissionDenied, setPermissionDenied] = useState(false);

    const [statsMap, setStatsMap] = useState<Record<string, any>>(sessionCache.home?.statsMap ?? {});
    const [summaryStats, setSummaryStats] = useState(sessionCache.home?.summaryStats ?? {
        totalValue: '₹0',
        totalQuotes: 0,
        totalCustomers: 0,
        conversionRate: '0%',
        avgQuoteValue: '₹0',
    });
    const pendingQuotes = Object.entries(statsMap).find(([k]) => k.toUpperCase() === 'PENDING')?.[1]?.quotes ?? 0;
    const [lastUpdated, setLastUpdated] = useState<string>(sessionCache.home?.lastUpdated ?? '…');

    const [isManager, setIsManager] = useState(sessionCache.home?.isManager ?? false);
    const [hasSession, setHasSession] = useState(false);

    useEffect(() => { loadData(); }, []);

    // Home stays open underneath the modules, so bring the figures up to date on return.
    const seenOnce = useRef(false);
    useFocusEffect(useCallback(() => {
        if (!seenOnce.current) { seenOnce.current = true; return; }
        fetchStats();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []));

    // Poll only while the app is actually in the foreground. Previously this
    // kept firing two requests every 30s even when backgrounded.
    useEffect(() => {
        if (loading || !hasSession || permissionDenied) return;

        let interval: ReturnType<typeof setInterval> | null = null;

        const start = () => {
            if (interval) return;
            // Was 30s — on a live server with frequent real quotation activity,
            // that meant a fresh network request plus a burst of separate
            // notifications every half-minute. 3 minutes keeps the dashboard
            // reasonably current without hammering battery/network.
            interval = setInterval(fetchStats, 180000);
        };

        const stop = () => {
            if (interval) clearInterval(interval);
            interval = null;
        };

        if (AppState.currentState === 'active') start();

        const subscription = AppState.addEventListener('change', state => {
            if (state === 'active') start();
            else stop();
        });

        return () => {
            stop();
            subscription.remove();
        };
    }, [loading, hasSession, permissionDenied]);

    const loadData = async () => {
        const sessionActive = await checkSession();
        setHasSession(sessionActive);
        if (!sessionActive) return;
        await loadUserData();
        await showSavedStats();
        // Everything above is read from the phone, so the screen can show now.
        // Figures from ERPNext fill in when they arrive (or update the saved ones).
        setLoading(false);
        await fetchStats();
    };

    const checkSession = async () => {
        const session = await SecureStore.getItemAsync('session_cookies');
        if (!session) {
            router.replace('/');
            return false;
        }
        return true;
    };

    const onRefresh = async () => {
        setRefreshing(true);
        await fetchStats();
        setRefreshing(false);
    };

    const loadUserData = async () => {
        try {
            const name = await SecureStore.getItemAsync('user_name');
            setUserName(name || 'User');
            const isManagerStr = await SecureStore.getItemAsync('is_manager');
            setIsManager(isManagerStr === 'true');
            sessionCache.home = {
                statsLoaded: false,
                statsMap: {},
                summaryStats: { totalValue: '₹0', totalQuotes: 0, totalCustomers: 0, conversionRate: '0%', avgQuoteValue: '₹0' },
                lastUpdated: '…',
                ...sessionCache.home,
                userName: name || 'User',
                isManager: isManagerStr === 'true',
            };
        } catch (error) { }
    };

    /** On a cold start, the figures from last time, dated, until ERPNext answers. */
    const showSavedStats = async () => {
        if (sessionCache.home?.statsLoaded) return;
        const found = await readData<Pick<HomeSnapshot, 'statsMap' | 'summaryStats'>>('home');
        if (!found) return;
        const saved = found.data;
        const label = savedLabel(found.savedAt);
        setStatsMap(saved.statsMap);
        setSummaryStats(saved.summaryStats);
        setLastUpdated(label);
        setStatsReady(true);
        if (sessionCache.home) {
            sessionCache.home = {
                ...sessionCache.home,
                statsLoaded: true,
                statsMap: saved.statsMap,
                summaryStats: saved.summaryStats,
                lastUpdated: label,
            };
        }
    };

    const fetchStats = async () => {
        try {
            const sessionCookies = await SecureStore.getItemAsync('session_cookies');
            if (!sessionCookies) { router.replace('/'); return; }

            const res = await apiPost(apiUrl('/api/method/get_dashboard_stats'), {}, sessionCookies);

            if (!res.ok) {
                console.warn('[Home] Stats fetch failed with status:', res.status);
                return;
            }

            const data: any = res.data;
            if (data && data.success && data.data) {
                const d = data.data;
                setPermissionDenied(false);

                const newStatsMap: Record<string, any> = {};
                let totalQuotes = 0;
                let totalValue = 0;
                let approvedQuotes = 0;

                Object.keys(d).forEach(key => {
                    const statusKeyUpper = key.toUpperCase();
                    if (['DRAFT', 'REOPEN', 'RE-OPEN', 'RESUBMIT', 'SUBMIT'].includes(statusKeyUpper)) {
                        return; // Skip these as requested
                    }

                    const statusData = d[key];
                    const quotes = statusData?.quotes || 0;
                    const value = statusData?.values || 0;

                    newStatsMap[key] = {
                        quotes,
                        value,
                        customers: 0,
                        executives: 0,
                        change: statusData?.percentage_change || 0
                    };

                    totalQuotes += quotes;
                    totalValue += value;
                    if (statusKeyUpper === 'APPROVED') {
                        approvedQuotes = quotes;
                    }
                });

                const conversionRate = totalQuotes > 0 ? ((approvedQuotes / totalQuotes) * 100).toFixed(0) + '%' : '0%';
                const avgQuoteValueNumeric = totalQuotes > 0 ? (totalValue / totalQuotes) : 0;

                setStatsMap(newStatsMap);
                setSummaryStats({
                    totalValue: totalValue.toLocaleString('en-IN', { maximumFractionDigits: 0, style: 'currency', currency: 'INR' }),
                    totalQuotes,
                    totalCustomers: 0,
                    conversionRate,
                    avgQuoteValue: avgQuoteValueNumeric.toLocaleString('en-IN', { maximumFractionDigits: 0, style: 'currency', currency: 'INR' }),
                });
                const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                const nextSummary = {
                    totalValue: totalValue.toLocaleString('en-IN', { maximumFractionDigits: 0, style: 'currency', currency: 'INR' }),
                    totalQuotes,
                    totalCustomers: 0,
                    conversionRate,
                    avgQuoteValue: avgQuoteValueNumeric.toLocaleString('en-IN', { maximumFractionDigits: 0, style: 'currency', currency: 'INR' }),
                };
                setLastUpdated(stamp);
                setStatsReady(true);
                sessionCache.home = {
                    userName: sessionCache.home?.userName ?? null,
                    isManager: sessionCache.home?.isManager ?? false,
                    ...sessionCache.home,
                    statsLoaded: true,
                    statsMap: newStatsMap,
                    summaryStats: nextSummary,
                    lastUpdated: stamp,
                };
                await saveData('home', { statsMap: newStatsMap, summaryStats: nextSummary });
            }
        } catch (error) {
            console.error('[Home] Fetch stats error:', error);
        }
    };

    const handleLogout = async () => {
        Alert.alert('Logout', 'Are you sure?', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Logout', style: 'destructive', onPress: async () => {
                    // Must clear the same keys as the Profile screen's logout.
                    // This path previously left is_manager / show_all_quotes /
                    // user_id behind, so the next account to sign in on this
                    // device inherited the previous user's permissions if its
                    // profile fetch failed.
                    await signOut();
                    toLogin(router);
                }
            }
        ]);
    };

    // On first layout Android can leave this page scrolled to the bottom once the
    // content is taller than the screen, hiding the header. Pin to the top while the
    // content settles (first ~2s), then leave scrolling entirely to the user.
    const scrollRef = useRef<ScrollViewInstance>(null);
    const settleUntil = useRef(0);
    const pinToTopWhileSettling = () => {
        if (!settleUntil.current) settleUntil.current = Date.now() + 2000;
        if (Date.now() < settleUntil.current) scrollRef.current?.scrollTo({ y: 0, animated: false });
    };

    // As the page scrolls, the header's contents drift up more slowly than the page and
    // fade. Runs on the UI thread, so it stays smooth while figures are loading.
    const scrollY = useSharedValue(0);
    const onScroll = useAnimatedScrollHandler(e => { scrollY.value = e.contentOffset.y; });
    const still = useReducedMotion();
    const heroMotion = useAnimatedStyle(() => {
        if (still) return {};
        return {
            opacity: interpolate(scrollY.value, [0, 160], [1, 0.15], Extrapolation.CLAMP),
            transform: [{ translateY: interpolate(scrollY.value, [0, 200], [0, 70], Extrapolation.CLAMP) }],
        };
    });

    if (loading && !refreshing) {
        return <View style={styles.loadingContainer}><ActivityIndicator size="large" color={colors.text} /></View>;
    }

    return (
        <SafeAreaView style={styles.container} edges={['left', 'right']}>
            <LinearGradient
                pointerEvents="none"
                colors={[colors.background, colors.background]}
                style={styles.bgTint}
            />
            <Animated.ScrollView
                ref={scrollRef}
                onScroll={onScroll}
                scrollEventThrottle={16}
                onContentSizeChange={pinToTopWhileSettling}
                style={styles.scrollContent}
                contentContainerStyle={{ paddingBottom: 60 + insets.bottom }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}>
                <StatusBar style="light" />
                {permissionDenied ? (
                    <View style={styles.deniedContainer}>
                        <View style={styles.deniedContent}>
                            <Ionicons name="lock-closed-outline" size={48} color="#F4511E" />
                            <Text style={styles.deniedTitle}>Access Restricted</Text>
                            <Text style={styles.deniedSubtitle}>Session expired. Please log in again.</Text>
                            <TouchableOpacity style={styles.deniedButton} onPress={handleLogout}><Text style={styles.deniedButtonText}>Return to Login</Text></TouchableOpacity>
                        </View>
                    </View>
                ) : (
                    <>
                        <LinearGradient colors={Gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.hero, { paddingTop: insets.top + ms(14) }]}>
                            <View pointerEvents="none" style={styles.heroDeco}>
                                <View style={[styles.heroCircle, { width: ms(170), height: ms(170), right: -ms(40), top: -ms(50) }]} />
                                <View style={[styles.heroCircle, { width: ms(110), height: ms(110), right: ms(60), bottom: -ms(50), opacity: 0.6 }]} />
                            </View>
                            <Animated.View style={heroMotion}>
                                <View style={styles.heroTop}>
                                    <View style={styles.heroBrand}>
                                        <Image source={require('../assets/images/logo.png')} style={{ width: ms(28), height: ms(28), borderRadius: ms(8), marginRight: s(8), backgroundColor: '#FFF' }} resizeMode="contain" />
                                        <Text style={styles.heroBrandText}>White Sync</Text>
                                    </View>
                                    <TouchableOpacity onPress={() => router.push('/profile' as any)} activeOpacity={0.8} style={styles.heroAvatar}>
                                        <Text style={styles.heroAvatarText}>{userName ? userName[0].toUpperCase() : 'U'}</Text>
                                    </TouchableOpacity>
                                </View>
                                <Text style={styles.heroWelcome}>{greeting},</Text>
                                <Text style={styles.heroName} numberOfLines={1}>{userName || 'User'}</Text>
                                <View style={styles.heroUpdated}>
                                    <View style={styles.liveDot} />
                                    <Text style={styles.heroUpdatedText}>Updated {lastUpdated}</Text>
                                </View>
                            </Animated.View>
                        </LinearGradient>

                        <View style={styles.aiSearchWrap}>
                            <AiSearchBar />
                        </View>

                        <SectionHeader title="Overview" subtitle="Your quotations at a glance" accentBar />
                        <View style={styles.statGrid}>
                            {([
                                { label: 'TOTAL QUOTES', value: statsReady ? String(summaryStats.totalQuotes) : '—', icon: 'documents', colors: ['#3A413C', '#1F2421'] as const, filter: undefined, route: '/quotations' },
                                { label: 'PENDING', value: statsReady ? String(pendingQuotes) : '—', icon: 'time', colors: ['#F2B134', '#D99A14'] as const, filter: 'PENDING', route: '/quotations?filter=PENDING' },
                                { label: 'APPROVAL RATE', value: statsReady ? summaryStats.conversionRate : '—', icon: 'checkmark-done', colors: ['#3F8F6B', '#2F5D50'] as const, filter: 'APPROVED', route: '/quotations?filter=APPROVED' },
                                { label: 'TOTAL VALUE', value: statsReady ? summaryStats.totalValue : '—', icon: 'cash', colors: ['#F07A55', '#E4572E'] as const, filter: undefined, route: '/quotations' },
                            ]).map((t, i) => (
                                <Animated.View key={t.label} entering={firstVisit ? enterItem(i) : undefined} style={styles.statCell}>
                                    <Tappable style={styles.statTileWrap} onPress={() => router.push(t.route as any)}>
                                        <LinearGradient colors={t.colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.statTile}>
                                            <Ionicons name={t.icon as any} size={ms(70)} color="rgba(255,255,255,0.16)" style={styles.statBgIcon} />
                                            <View style={styles.statTop}>
                                                <View style={styles.statIconChip}>
                                                    <Ionicons name={t.icon as any} size={ms(16)} color="#FFF" />
                                                </View>
                                            </View>
                                            <View>
                                                <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{t.value}</Text>
                                                <Text style={styles.statLabel} numberOfLines={1}>{t.label}</Text>
                                            </View>
                                        </LinearGradient>
                                    </Tappable>
                                </Animated.View>
                            ))}
                        </View>

                <SectionHeader title="Quick Navigation" subtitle="Tap a section to open it" accentBar />
                <View style={styles.navSection}>
                    {([
                        { label: 'TEAM CHAT', sub: 'Jobs & messages with the office', icon: 'chatbubbles', from: '#F07A55', to: '#E4572E', route: '/team' },
                        { label: 'INCENTIVE EARNINGS', sub: 'Keep your incentive safe on unpaid bills', icon: 'hourglass', from: '#E0805F', to: '#CF9A3A', route: '/credit-control/incentive-risk' },
                        { label: 'CUSTOMER VISIT PLANNED', sub: 'Field visit records', icon: 'calendar', from: '#A97BCB', to: '#8E5BB5', route: '/maintenance' },
                        { label: 'QUOTATION / PROFORMA REQUEST', sub: 'Brand, customer, item & quantity', icon: 'create', from: '#F2B134', to: '#D99A14', route: '/quotation-request' },
                        { label: 'QUOTATION CREATED', sub: 'Create & track quotations', icon: 'document-text', from: '#F2B134', to: '#D99A14', route: '/quotations' },
                        { label: 'CUSTOMER PURCHASE ORDER', sub: 'Orders from customers', icon: 'cart', from: '#3F8F6B', to: '#2F5D50', route: '/sales-orders' },
                        { label: 'MY ORDERS', sub: 'Order → invoice → dispatch, with LRs', icon: 'git-network', from: '#F07A55', to: '#E4572E', route: '/my-orders' },
                        { label: 'DISPATCH', sub: 'Scan items and send goods against an invoice', icon: 'cube', from: '#3F8F6B', to: '#2F5D50', route: '/dispatch' },
                        { label: 'SALES INVOICE HISTORY (DETAILED)', sub: 'Line-item invoice detail', icon: 'receipt', from: '#5B95C6', to: '#3E7CB1', route: '/daily-sales-report/invoice-history' },
                        { label: 'SERVICE INVOICES', sub: 'LC service invoices', icon: 'construct', from: '#A97BCB', to: '#8E5BB5', route: '/daily-sales-report/invoice-history?service=1' },
                        { label: 'DAILY SALES INVOICE (CUMULATIVE)', sub: 'Brand-wise daily totals', icon: 'bar-chart', from: '#F07A55', to: '#E4572E', route: '/daily-sales-report' },
                        { label: 'HABASIT CALCULATOR', sub: 'Belt price estimate', icon: 'calculator', from: '#3F8F6B', to: '#2F5D50', route: '/price-calculator' },
                    ]).map((item, i) => (
                        <Animated.View key={item.label} entering={firstVisit ? enterItem(4 + i) : undefined}>
                            <Tappable
                                style={[styles.navRowCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
                                onPress={() => {
                                    clear(item.route);
                                    router.push(item.route as any);
                                }}
                            >
                                <View style={[styles.navRowAccent, { backgroundColor: item.to }]} />
                                <View>
                                    <LinearGradient colors={[item.from, item.to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.navRowIcon}>
                                        <Ionicons name={item.icon as any} size={ms(24)} color="#FFF" />
                                    </LinearGradient>
                                    {!!pending[item.route] && (
                                        <View style={[styles.bubble, { borderColor: colors.surface }]}
                                            accessibilityLabel={`${pending[item.route].count} new notifications`}>
                                            <Text style={styles.bubbleText}>
                                                {pending[item.route].count > 99 ? '99+' : pending[item.route].count}
                                            </Text>
                                        </View>
                                    )}
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={[styles.navRowTitle, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>{item.label}</Text>
                                    <Text numberOfLines={1}
                                        style={[styles.navRowSub, pending[item.route]
                                            ? { color: colors.text, fontWeight: '700' }
                                            : { color: colors.textSecondary }]}>
                                        {pending[item.route]?.latest || item.sub}
                                    </Text>
                                </View>
                                <View style={[styles.navRowChevron, { backgroundColor: colors.surfaceSecondary }]}>
                                    <Ionicons name="chevron-forward" size={16} color={item.to} />
                                </View>
                            </Tappable>
                        </Animated.View>
                    ))}
                </View>

                <SectionHeader title="Stock & Payments" subtitle="Tally stock, bank receipts and credit" accentBar />
                <View style={styles.navSection}>
                    {([
                        { label: 'STOCK LIST', sub: 'Tally stock by brand and item', icon: 'cube', from: '#3F8F6B', to: '#2F5D50', route: '/stock-list' },
                        { label: 'PAYMENT DETAILS', sub: 'ICICI bank receipts by date', icon: 'card', from: '#5B95C6', to: '#3E7CB1', route: '/payment-details' },
                        { label: 'CREDIT CONTROL', sub: 'Who owes what, and how late', icon: 'wallet', from: '#F07A55', to: '#E4572E', route: '/credit-control' },
                    ]).map((item, i) => (
                        <Animated.View key={item.route} entering={firstVisit ? enterItem(6) : undefined}>
                            <Tappable
                                style={[styles.navRowCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
                                onPress={() => router.push(item.route as any)}
                            >
                                <View style={[styles.navRowAccent, { backgroundColor: item.to }]} />
                                <LinearGradient colors={[item.from, item.to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.navRowIcon}>
                                    <Ionicons name={item.icon as any} size={ms(24)} color="#FFF" />
                                </LinearGradient>
                                <View style={{ flex: 1 }}>
                                    <Text style={[styles.navRowTitle, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>{item.label}</Text>
                                    <Text style={[styles.navRowSub, { color: colors.textSecondary }]} numberOfLines={1}>{item.sub}</Text>
                                </View>
                                <View style={[styles.navRowChevron, { backgroundColor: colors.surfaceSecondary }]}>
                                    <Ionicons name="chevron-forward" size={16} color={item.to} />
                                </View>
                            </Tappable>
                        </Animated.View>
                    ))}
                </View>

                <SectionHeader title="Customer Statements" subtitle="Outstanding bills and ledger PDFs" accentBar />
                <View style={styles.navSection}>
                    {([
                        { label: 'LEDGER PDF', sub: 'Sales & receipts, 1 April to today', icon: 'list', from: '#3A413C', to: '#1F2421', kind: 'ledger' },
                        { label: 'OUTSTANDING PDF', sub: 'Unpaid bills', icon: 'time', from: '#F2B134', to: '#D99A14', kind: 'outstanding' },
                        { label: 'TOTAL OUTSTANDING', sub: 'Salesperson wise, by year and month', icon: 'cash', from: '#5B95C6', to: '#3E7CB1', route: '/total-outstanding' },
                    ]).map((item, i) => (
                        <Animated.View key={item.label} entering={firstVisit ? enterItem(6) : undefined}>
                            <Tappable
                                style={[styles.navRowCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
                                onPress={() => router.push((item.route ?? { pathname: '/customer-statement', params: { kind: item.kind } }) as any)}
                            >
                                <View style={[styles.navRowAccent, { backgroundColor: item.to }]} />
                                <LinearGradient colors={[item.from, item.to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.navRowIcon}>
                                    <Ionicons name={item.icon as any} size={ms(24)} color="#FFF" />
                                </LinearGradient>
                                <View style={{ flex: 1 }}>
                                    <Text style={[styles.navRowTitle, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>{item.label}</Text>
                                    <Text style={[styles.navRowSub, { color: colors.textSecondary }]} numberOfLines={1}>{item.sub}</Text>
                                </View>
                                <View style={[styles.navRowChevron, { backgroundColor: colors.surfaceSecondary }]}>
                                    <Ionicons name="chevron-forward" size={16} color={item.to} />
                                </View>
                            </Tappable>
                        </Animated.View>
                    ))}
                </View>

            </>
                )}
        </Animated.ScrollView>
            { !permissionDenied && <AiBubble /> }
        </SafeAreaView >
    );
}

function getStyles(theme: 'light' | 'dark', { s, vs, ms }: any) {
    const isDark = theme === 'dark';
    const colors = Colors[theme];
    return StyleSheet.create({
        container: { flex: 1, backgroundColor: colors.background },
        scrollContent: { flex: 1 },
        loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background },
        header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: Platform.OS === 'android' ? vs(50) : vs(20), paddingHorizontal: s(24), marginBottom: vs(12) },
        welcomeText: { fontSize: ms(12), color: '#00BFA5', fontWeight: '900', letterSpacing: 1.5, marginBottom: vs(2), textTransform: 'uppercase' },
        liveIndicatorContainer: { flexDirection: 'row', alignItems: 'center', marginTop: vs(4), gap: s(6) },
        liveDot: { width: ms(6), height: ms(6), borderRadius: ms(3), backgroundColor: '#7FD1A8' },
        liveText: { fontSize: ms(10), color: colors.textSecondary, fontWeight: '500' },
        deniedContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: vs(150), paddingHorizontal: s(24) },
        deniedContent: { backgroundColor: colors.surface, borderRadius: ms(32), padding: ms(32), alignItems: 'center', elevation: 5 },
        deniedTitle: { fontSize: ms(22), fontWeight: '900', color: colors.text, marginBottom: vs(12) },
        deniedSubtitle: { fontSize: ms(14), color: colors.textSecondary, textAlign: 'center', marginBottom: vs(32) },
        deniedButton: { backgroundColor: colors.primary, paddingVertical: vs(14), paddingHorizontal: s(32), borderRadius: ms(16) },
        deniedButtonText: { color: '#FFF', fontSize: ms(15), fontWeight: '900' },
        userNameText: { fontSize: ms(24), fontWeight: 'bold', color: colors.text },
        profileButton: { elevation: 4 },
        avatar: { width: ms(48), height: ms(48), borderRadius: ms(16), backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' },
        avatarText: { fontSize: ms(20), fontWeight: '900', color: '#FFF' },
        topActions: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: s(24), gap: s(8) },
        iconButton: { width: ms(40), height: ms(40), borderRadius: ms(20), backgroundColor: colors.surface, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: colors.border, position: 'relative' as const },
        notificationBadge: { position: 'absolute', top: -6, right: -6, width: ms(20), height: ms(20), borderRadius: ms(10), justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: colors.background },
        notificationBadgeText: { fontSize: ms(10), fontWeight: '900', color: '#FFF' },
        aiSearchWrap: {
            paddingHorizontal: 20,
            marginTop: -ms(28),
            marginBottom: 6,
            zIndex: 2,
        },
        kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: s(16), paddingBottom: s(16), gap: s(16) },
        donutCard: { margin: s(16), backgroundColor: colors.surface, borderRadius: ms(32), padding: ms(24), elevation: 5 },
        donutHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: vs(24) },
        donutTitle: { fontSize: ms(20), fontWeight: '900', color: colors.text },
        donutSubtitle: { fontSize: ms(12), color: colors.textSecondary, marginTop: vs(2) },
        detailsButton: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.primary, paddingVertical: vs(6), paddingHorizontal: s(12), borderRadius: ms(10), gap: s(4) },
        detailsButtonText: { color: '#FFF', fontSize: ms(12), fontWeight: '800' },
        chartWrapper: { alignItems: 'center', marginBottom: vs(24) },
        donutStatsRow: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.border, paddingTop: vs(20) },
        donutStat: { flex: 1, alignItems: 'center' },
        donutStatBorder: { borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border },
        donutStatValue: { fontSize: ms(16), fontWeight: '900', color: colors.text },
        donutStatLabel: { fontSize: ms(10), color: colors.textSecondary, marginTop: vs(4), fontWeight: '700' },
        metricsContainer: { padding: s(16), gap: vs(12) },
        metricCard: { flexDirection: 'row', alignItems: 'center', padding: ms(16), borderRadius: ms(24), gap: s(16) },
        metricIcon: { width: ms(40), height: ms(40), borderRadius: ms(16), justifyContent: 'center', alignItems: 'center' },
        metricLabel: { fontSize: ms(12), color: colors.textSecondary, fontWeight: '700' },
        metricValue: { fontSize: ms(18), fontWeight: '900' },
        bgTint: { position: 'absolute', top: 0, left: 0, right: 0, height: vs(430) },
        heroDeco: { ...StyleSheet.absoluteFill, borderBottomLeftRadius: ms(32), borderBottomRightRadius: ms(32), overflow: 'hidden' },
        heroCircle: { position: 'absolute', borderRadius: 999, backgroundColor: 'rgba(228,87,46,0.18)' },
        navSection: { paddingHorizontal: s(16), paddingBottom: s(24), gap: s(10) },
        navRowCard: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: s(14),
            paddingVertical: ms(13),
            paddingRight: ms(14),
            paddingLeft: ms(16),
            borderRadius: ms(22),
            borderWidth: 1,
            overflow: 'hidden',
        },
        navRowAccent: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5 },
        navRowIcon: {
            width: ms(46),
            height: ms(46),
            borderRadius: ms(14),
            justifyContent: 'center',
            alignItems: 'center',
        },
        navRowTitle: { fontSize: ms(13), fontWeight: '800', letterSpacing: 0.3 },
        navRowSub: { fontSize: ms(11), fontWeight: '500', marginTop: 2 },
        bubble: {
            position: 'absolute', top: -6, right: -6, minWidth: ms(20), height: ms(20), borderRadius: ms(10),
            paddingHorizontal: 4, borderWidth: 2, backgroundColor: '#E5322D', justifyContent: 'center', alignItems: 'center',
        },
        bubbleText: { color: '#FFF', fontSize: ms(10), fontWeight: '800' },
        navRowChevron: { width: ms(30), height: ms(30), borderRadius: ms(10), justifyContent: 'center', alignItems: 'center' },
        statGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: s(16), paddingBottom: s(20), gap: s(10) },
        statCell: { width: '48.4%' },
        statTileWrap: { borderRadius: ms(22), elevation: 5, shadowColor: '#1F2421', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 5 } },
        statTile: { borderRadius: ms(22), padding: ms(14), minHeight: ms(112), justifyContent: 'space-between', overflow: 'hidden' },
        statBgIcon: { position: 'absolute', right: -ms(8), bottom: -ms(10) },
        statTop: { flexDirection: 'row', alignItems: 'center' },
        statIconChip: { width: ms(30), height: ms(30), borderRadius: ms(10), backgroundColor: 'rgba(255,255,255,0.25)', justifyContent: 'center', alignItems: 'center' },
        statValue: { fontSize: ms(25), fontWeight: '900', color: '#FFF', letterSpacing: -0.5 },
        statLabel: { fontSize: ms(10), fontWeight: '800', color: 'rgba(255,255,255,0.85)', letterSpacing: 0.9, marginTop: 2 },
        hero: {
            borderBottomLeftRadius: ms(32),
            borderBottomRightRadius: ms(32),
            paddingHorizontal: s(20),
            paddingBottom: ms(46),
            elevation: 6,
            shadowColor: '#1F2421',
            shadowOpacity: 0.3,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 8 },
        },
        heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: vs(18) },
        heroBrand: { flexDirection: 'row', alignItems: 'center' },
        heroBrandText: { fontSize: ms(15), fontWeight: '900', color: '#FFF', letterSpacing: 0.3 },
        heroAvatar: {
            width: ms(44),
            height: ms(44),
            borderRadius: ms(22),
            backgroundColor: '#FFFFFF',
            justifyContent: 'center',
            alignItems: 'center',
        },
        heroAvatarText: { fontSize: ms(18), fontWeight: '900', color: '#1F2421' },
        heroWelcome: { fontSize: ms(14), fontWeight: '600', color: '#E9DFCF' },
        heroName: { fontSize: ms(26), fontWeight: '900', color: '#FFF', marginTop: vs(2) },
        heroUpdated: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: s(6), marginTop: vs(12), backgroundColor: 'rgba(255,255,255,0.1)', paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999 },
        heroUpdatedText: { fontSize: ms(11), color: '#E9DFCF', fontWeight: '700' },
    });
}

