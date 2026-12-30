import { Stack } from 'expo-router';

export default function TeamLayout() {
    return (
        <Stack screenOptions={{ headerShown: false, animation: 'fade', animationDuration: 200 }} />
    );
}
