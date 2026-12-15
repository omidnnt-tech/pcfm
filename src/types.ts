export type UserRole = 'student' | 'teacher' | 'admin';

export interface AuthUser {
  id: string;
  name: string;
  username: string;
  role: UserRole;
}

export interface ClassFileRecord {
  id: string;
  name: string;
  ext: string;
  url: string;
  previewText: string | null;
  uploadedAt: string;
}

export interface TeacherClassRecord {
  id: string;
  code: string;
  title: string;
  teacherId: string;
  teacherName: string;
  active: boolean;
  chatLockedAll: boolean;
  mutedChatUserIds: string[];
  bannedUserIds: string[];
  micAllowedUserIds: string[];
  files: ClassFileRecord[];
  createdAt: string;
}

export type WbBgType =
  | 'plain'
  | 'grid'
  | 'lined'
  | 'dotted'
  | 'chalkboard'
  | 'coordinate';

export type WbToolType =
  | 'select'
  | 'pen'
  | 'calligraphy'
  | 'highlighter'
  | 'eraser'
  | 'line'
  | 'dashed'
  | 'arrow'
  | 'double-arrow'
  | 'rect'
  | 'rounded-rect'
  | 'circle'
  | 'triangle'
  | 'diamond'
  | 'star'
  | 'axis'
  | 'text'
  | 'sticky'
  | 'laser'
  | 'spotlight';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface WbStroke {
  id: string;
  tool: WbToolType;
  color: string;
  fillColor?: string | null;
  filled?: boolean;
  size: number; // numeric pen/stroke width (1..120)
  opacity?: number; // 0.1..1
  points?: NormalizedPoint[];
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
  fontSize?: number;
  noteColor?: string;
}

export interface StageState {
  mode: 'whiteboard' | 'file';
  wbPage: number;
  wbTotalPages: number;
  fileId: string | null;
  filePage: number;
}

export interface RoomParticipant {
  socketId: string;
  userId: string;
  name: string;
  role: 'teacher' | 'student';
  handRaised: boolean;
  micOn: boolean;
  camOn: boolean;
  micAllowed: boolean;
  chatMuted: boolean;
}

export interface ChatMessage {
  id: string;
  userId: string;
  name: string;
  role: 'teacher' | 'student';
  text: string;
  time: string;
}

export interface PollOption {
  id: string;
  label: string;
  votes: number;
}

export interface PollState {
  id: string;
  question: string;
  options: PollOption[];
  active: boolean;
  votedUserIds: string[];
  createdAt: string;
}

export interface ReactionBurst {
  id: string;
  emoji: string;
  senderName: string;
}

export interface AdminUserItem {
  id: string;
  name: string;
  username: string;
  role: 'student' | 'teacher';
  banned: boolean;
  createdAt: string;
}

export interface AdminClassItem extends TeacherClassRecord {
  onlineCount: number;
}
