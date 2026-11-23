import { Stack } from 'expo-router';

import '@/lib/locationTask';
import { SessionProvider } from '@/lib/session';

export default function RootLayout() {
  return (
    <SessionProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="profile" options={{ headerShown: true, title: 'My works' }} />
      </Stack>
    </SessionProvider>
  );
}
