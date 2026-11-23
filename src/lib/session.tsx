import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { supabase } from '@/lib/supabase';
import { stopRouteTracking } from '@/lib/locationTask';
import type { User } from '@/lib/types';

type Session = {
  user: User | null;
  /** true after Start, until End session */
  active: boolean;
  setActive: (active: boolean) => void;
  /** false until the saved login has been checked at app launch */
  ready: boolean;
  signIn: (user: User) => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);

  // Enter the app; resume the session state from the user's last logged action.
  const signIn = useCallback(async (u: User) => {
    const { data, error } = await supabase
      .from('activity_log')
      .select('action')
      .eq('user_id', u.id)
      .order('recorded_at', { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    setActive(!!data?.length && data[0].action !== 'End session');
    setUser(u);
    await AsyncStorage.setItem('user', JSON.stringify(u));
  }, []);

  const signOut = useCallback(async () => {
    await stopRouteTracking();
    await AsyncStorage.removeItem('user');
    setUser(null);
    setActive(false);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const saved = JSON.parse((await AsyncStorage.getItem('user')) ?? 'null');
        if (typeof saved?.id === 'string' && typeof saved?.username === 'string') await signIn(saved);
      } catch {
        // Offline or stale data: fall back to the login screen instead of guessing the session state.
      }
      setReady(true);
    })();
  }, [signIn]);

  const value = useMemo(
    () => ({ user, active, setActive, ready, signIn, signOut }),
    [user, active, ready, signIn, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}
