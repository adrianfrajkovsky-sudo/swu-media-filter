import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isCloudEnabled = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isCloudEnabled
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

const VOTER_STORAGE_KEY = 'swu-community-voter-id';

export function getVoterId() {
  try {
    let id = localStorage.getItem(VOTER_STORAGE_KEY);
    if (!id) {
      id = `voter_${crypto.randomUUID()}`;
      localStorage.setItem(VOTER_STORAGE_KEY, id);
    }
    return id;
  } catch {
    return `voter_temp_${Math.random().toString(36).slice(2, 14)}`;
  }
}