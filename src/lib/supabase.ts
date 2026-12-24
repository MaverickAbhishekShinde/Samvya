import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('YOUR_PROJECT_REF') &&
    !supabaseAnonKey.includes('YOUR_SUPABASE_ANON_KEY')
);

const isWebServer = Platform.OS === 'web' && typeof window === 'undefined';

const safeStorage = {
  getItem: (key: string) =>
    isWebServer ? Promise.resolve(null) : AsyncStorage.getItem(key),
  setItem: (key: string, value: string) =>
    isWebServer ? Promise.resolve() : AsyncStorage.setItem(key, value),
  removeItem: (key: string) =>
    isWebServer ? Promise.resolve() : AsyncStorage.removeItem(key),
};

// Use a placeholder URL only when unconfigured so createClient does not throw at module load;
// all auth/API calls check `isSupabaseConfigured` before executing.
export const supabase: SupabaseClient = createClient(
  isSupabaseConfigured ? supabaseUrl : 'https://placeholder.supabase.co',
  isSupabaseConfigured ? supabaseAnonKey : 'placeholder-anon-key',
  {
    auth: {
      storage: safeStorage,
      autoRefreshToken: !isWebServer,
      persistSession: !isWebServer,
      detectSessionInUrl: false,
    },
  }
);
