// In-app notifications. One store for the whole app: it loads the latest notifications once, then Supabase Realtime
// pushes new ones (and read or deleted ones from other tabs) as they happen. No polling.
import { useSyncExternalStore } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { DataError } from './files.ts';
import type { ShareRole } from './sharing.ts';
import { supabase } from './supabase.ts';

export type NotificationKind = 'access_request' | 'access_granted' | 'access_declined' | 'shared';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  fileId: string | null;
  requestId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  actorAvatar: string | null;
  fileTitle: string | null;
  role: ShareRole | null;
  message: string | null;
  read: boolean;
  createdAt: number;
}

const fromRow = (r: Record<string, unknown>): AppNotification => ({
  id: r.id as string, kind: r.kind as NotificationKind, fileId: (r.file_id as string | null) ?? null, requestId: (r.request_id as string | null) ?? null,
  actorName: (r.actor_name as string | null) ?? null, actorEmail: (r.actor_email as string | null) ?? null, actorAvatar: (r.actor_avatar as string | null) ?? null,
  fileTitle: (r.file_title as string | null) ?? null, role: (r.role as ShareRole | null) ?? null, message: (r.message as string | null) ?? null,
  read: r.read_at != null, createdAt: Date.parse(r.created_at as string),
});

interface State { items: AppNotification[]; loaded: boolean }
let state: State = { items: [], loaded: false };
const subs = new Set<() => void>();
const listeners = new Set<(n: AppNotification) => void>();
const set = (next: State) => { state = next; subs.forEach((f) => f()); };
const upsert = (n: AppNotification) => set({ ...state, items: [n, ...state.items.filter((x) => x.id !== n.id)].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100) });

let channel: RealtimeChannel | null = null;
let currentUser: string | null = null;

/** Starts (or stops, with null) listening for the signed-in user's notifications. Safe to call repeatedly. */
export function watchNotifications(userId: string | null) {
  if (userId === currentUser) return;
  currentUser = userId;
  if (channel) { void supabase.removeChannel(channel); channel = null; }
  set({ items: [], loaded: false });
  if (!userId) return;

  channel = supabase
    .channel(`notifications:${userId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (p) => {
      const n = fromRow(p.new as Record<string, unknown>);
      upsert(n);
      listeners.forEach((f) => f(n));
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (p) => upsert(fromRow(p.new as Record<string, unknown>)))
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'notifications' }, (p) => {
      const id = (p.old as { id?: string }).id;
      if (id) set({ ...state, items: state.items.filter((x) => x.id !== id) });
    })
    .subscribe((status) => {
      // Load (or reload after a dropped connection) once the live feed is in place, so nothing falls in between.
      if (status === 'SUBSCRIBED') void load(userId);
    });
}

async function load(userId: string) {
  const { data, error } = await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(50);
  if (error || userId !== currentUser) return;
  const fresh = (data ?? []).map((r) => fromRow(r as Record<string, unknown>));
  const ids = new Set(fresh.map((n) => n.id));
  set({ items: [...fresh, ...state.items.filter((n) => !ids.has(n.id))].sort((a, b) => b.createdAt - a.createdAt), loaded: true });
}

export function useNotifications(): State {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
}

/** Calls back for each notification that arrives live (not those loaded at start). */
export function onNotification(fn: (n: AppNotification) => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const fail = (error: { message: string } | null): never => { throw new DataError(error?.message ?? 'Something went wrong'); };

export async function markRead(ids: string[]) {
  if (!ids.length) return;
  set({ ...state, items: state.items.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)) });
  const { error } = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids);
  if (error) fail(error);
}

export async function clearNotification(id: string) {
  set({ ...state, items: state.items.filter((n) => n.id !== id) });
  const { error } = await supabase.from('notifications').delete().eq('id', id);
  if (error) fail(error);
}
