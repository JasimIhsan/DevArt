// A folder's Lucide icon in its color. Unknown names fall back to the plain folder icon.
import {
  Archive, BookOpen, Bookmark, Bot, Box, Briefcase, Building2, Cloud, Code, Cpu, Database, FileText, FlaskConical, Flag, Folder, GitBranch,
  Globe, GraduationCap, Heart, Layers, Lightbulb, Network, Palette, Rocket, Server, Shield, Smartphone, Sparkles, Star, Target, Users, Workflow,
  type LucideIcon,
} from 'lucide-react';
import type { FolderColor } from '../core/folders.ts';

export const LUCIDE_FOLDER_ICONS: Record<string, LucideIcon> = {
  folder: Folder, briefcase: Briefcase, workflow: Workflow, network: Network, layers: Layers, box: Box, database: Database, server: Server,
  cloud: Cloud, code: Code, 'git-branch': GitBranch, cpu: Cpu, globe: Globe, smartphone: Smartphone, bot: Bot, shield: Shield, users: Users,
  'building-2': Building2, rocket: Rocket, lightbulb: Lightbulb, 'flask-conical': FlaskConical, 'book-open': BookOpen,
  'graduation-cap': GraduationCap, 'file-text': FileText, archive: Archive, palette: Palette, star: Star, heart: Heart, flag: Flag,
  target: Target, bookmark: Bookmark, sparkles: Sparkles,
};

/** Draws the icon on a soft tile of the folder's color. */
export function FolderIcon({ icon, color, size = 18, tile = true }: { icon: string; color: FolderColor; size?: number; tile?: boolean }) {
  const Glyph = LUCIDE_FOLDER_ICONS[icon] ?? Folder;
  return (
    <span className={tile ? 'folder-glyph tile' : 'folder-glyph'} data-color={color} aria-hidden="true">
      <Glyph size={size} strokeWidth={1.9} />
    </span>
  );
}
