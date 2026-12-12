// Sharing a diagram: who has access, the link setting, access requests, and opening a diagram with the caller's role.
import type { CanvasElement } from '../core/types.ts';
import { DataError } from './files.ts';
import { supabase } from './supabase.ts';

const fail = (error: { message: string } | null): never => { throw new DataError(error?.message ?? 'Something went wrong'); };

export type Role = 'owner' | 'editor' | 'viewer';
export type ShareRole = Exclude<Role, 'owner'>;
export type LinkAccess = 'restricted' | 'view' | 'edit';

export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' };
export const LINK_LABEL: Record<LinkAccess, string> = { restricted: 'Restricted', view: 'Anyone with the link can view', edit: 'Anyone with the link can edit' };

/** What opening a diagram gives the caller: the diagram with their role, or only `role: null` without access. */
export type OpenedFile =
  | { id: string; role: Role; title: string; elements: CanvasElement[]; linkAccess: LinkAccess; ownerName: string | null; pending: boolean }
  | { id: string; role: null; pending: boolean };

export async function openFile(id: string): Promise<OpenedFile | null> {
  const { data, error } = await supabase.rpc('open_file', { p_id: id });
  if (error) {
    if (error.code === '22P02') return null; // not a valid id
    fail(error);
  }
  if (!data) return null;
  const d = data as Record<string, unknown>;
  if (!d.role) return { id: d.id as string, role: null, pending: !!d.pending };
  return {
    id: d.id as string, role: d.role as Role, title: d.title as string, elements: d.canvas as CanvasElement[],
    linkAccess: d.link_access as LinkAccess, ownerName: (d.owner_name as string | null) ?? null, pending: !!d.pending,
  };
}

export interface Member { userId: string; name: string; email: string; avatarUrl: string | null; role: Role; viaLink: boolean }
export interface AccessRequest { id: string; role: ShareRole; message: string | null; createdAt: number; name: string; email: string; avatarUrl: string | null }
export interface Sharing { linkAccess: LinkAccess; isOwner: boolean; members: Member[]; requests: AccessRequest[] }

export async function getSharing(fileId: string): Promise<Sharing> {
  const { data, error } = await supabase.rpc('file_sharing', { p_file: fileId });
  if (error) fail(error);
  const d = data as { link_access: LinkAccess; is_owner: boolean; members: Record<string, unknown>[]; requests: Record<string, unknown>[] };
  return {
    linkAccess: d.link_access, isOwner: d.is_owner,
    members: d.members.map((m) => ({
      userId: m.user_id as string, name: m.name as string, email: m.email as string, avatarUrl: (m.avatar_url as string | null) ?? null,
      role: m.role as Role, viaLink: !!m.via_link,
    })),
    requests: d.requests.map((r) => ({
      id: r.id as string, role: r.role as ShareRole, message: (r.message as string | null) ?? null, createdAt: Date.parse(r.created_at as string),
      name: r.name as string, email: r.email as string, avatarUrl: (r.avatar_url as string | null) ?? null,
    })),
  };
}

export async function shareWith(fileId: string, email: string, role: ShareRole) {
  const { error } = await supabase.rpc('share_file', { p_file: fileId, p_email: email.trim(), p_role: role });
  if (error) fail(error);
}

export async function setMemberRole(fileId: string, userId: string, role: ShareRole) {
  const { error } = await supabase.from('file_shares').update({ role, via_link: false }).eq('file_id', fileId).eq('user_id', userId);
  if (error) fail(error);
}

/** The owner removes someone, or someone removes their own access. */
export async function removeMember(fileId: string, userId: string) {
  const { error } = await supabase.from('file_shares').delete().eq('file_id', fileId).eq('user_id', userId);
  if (error) fail(error);
}

export async function setLinkAccess(fileId: string, linkAccess: LinkAccess) {
  const { error } = await supabase.from('files').update({ link_access: linkAccess }).eq('id', fileId);
  if (error) fail(error);
}

export async function requestAccess(fileId: string, role: ShareRole, message?: string) {
  const { error } = await supabase.rpc('request_access', { p_file: fileId, p_role: role, p_message: message?.trim() || null });
  if (error) fail(error);
}

/** Approve (optionally as a different role than asked) or decline. */
export async function respondToRequest(requestId: string, approve: boolean, role?: ShareRole) {
  const { error } = await supabase.rpc('respond_access_request', { p_request: requestId, p_approve: approve, p_role: role ?? null });
  if (error) fail(error);
}

export interface SharedFile {
  id: string; title: string; elements: CanvasElement[]; updatedAt: number; createdAt: number;
  role: ShareRole; ownerName: string | null; ownerAvatar: string | null;
}

export async function listSharedWithMe(): Promise<SharedFile[]> {
  const { data, error } = await supabase.rpc('shared_with_me');
  if (error) fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string, title: r.title as string, elements: r.canvas as CanvasElement[],
    updatedAt: Date.parse(r.updated_at as string), createdAt: Date.parse(r.created_at as string),
    role: r.role as ShareRole, ownerName: (r.owner_name as string | null) ?? null, ownerAvatar: (r.owner_avatar as string | null) ?? null,
  }));
}

export const shareUrl = (fileId: string) => `${location.origin}/f/${fileId}`;
