export type Interval = "month" | "quarter" | "year";
export type Role = "fan" | "creator" | "admin";
export type PostKind = "text" | "image" | "audio" | "video" | "file" | "link";
export type Motif = "bird" | "pot" | "bus" | "chair" | "root" | "note";

/** Rich text, in the JSON shape that Tiptap reads and writes. */
export interface DocNode {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: DocNode[];
}

export type Access =
  | { type: "public" }
  | { type: "free" }
  | { type: "paid" }
  | { type: "tiers"; tierIds: string[] };

export type NotificationKey = "newPosts" | "comments" | "messages" | "billing";

export interface User {
  id: string;
  name: string;
  email: string;
  bio: string;
  role: Role;
  creatorId?: string;
  twoFactor: boolean;
  passkeys: string[];
  suspended?: boolean;
  billingDay: number;
  paymentMethod: PaymentMethod;
  notify: Record<NotificationKey, { email: boolean; push: boolean }>;
}

export type PaymentMethod = "card" | "wallet" | "debit";

export interface Creator {
  id: string;
  slug: string;
  userId: string;
  name: string;
  person: string;
  tagline: string;
  about: string;
  category: string;
  motif: Motif;
  links: { label: string; url: string }[];
  quarterly: boolean;
  yearly: boolean;
  yearlyDiscount: number;
  messagesFrom: "members" | "anyone" | "nobody";
  discord: string | null;
  payoutsReady: boolean;
}

export interface Tier {
  id: string;
  creatorId: string;
  name: string;
  pricePence: number;
  description: string;
  benefits: string[];
  discordRole?: string;
  archived?: boolean;
}

export interface Collection {
  id: string;
  creatorId: string;
  name: string;
  description: string;
}

export interface Post {
  id: string;
  creatorId: string;
  title: string;
  kind: PostKind;
  excerpt: string;
  body: DocNode;
  access: Access;
  status: "draft" | "scheduled" | "published";
  /** Publication date, or the planned one when scheduled. */
  date: string;
  collectionId: string | null;
  comments: "everyone" | "members" | "off";
  file?: { name: string; size: number; src?: string };
  linkUrl?: string;
  baseLikes: number;
}

export interface Comment {
  id: string;
  postId: string;
  userId: string;
  text: string;
  at: string;
  parentId?: string;
}

export interface Membership {
  id: string;
  userId: string;
  creatorId: string;
  tierId: string;
  interval: Interval;
  /** Creator's price for the whole interval, before VAT. */
  pricePence: number;
  startedAt: string;
  paidUntil: string;
  status: "active" | "paused" | "ending" | "past_due";
  /** A requested plan change. It starts, and is first charged, on the next bill. */
  next?: { tierId: string; interval: Interval; pricePence: number };
}

export interface BillLine {
  creatorId: string;
  label: string;
  pence: number;
}

export interface Bill {
  id: string;
  userId: string;
  date: string;
  lines: BillLine[];
  method: PaymentMethod;
  status: "paid" | "refunded" | "failed";
}

export interface Message {
  id: string;
  from: string;
  text: string;
  at: string;
}

export interface Thread {
  id: string;
  users: [string, string];
  messages: Message[];
  readBy: Record<string, number>;
}

export interface Notice {
  id: string;
  userId: string;
  type: "post" | "comment" | "message" | "billing" | "member";
  text: string;
  href: string;
  at: string;
  read: boolean;
}

export interface Member {
  id: string;
  creatorId: string;
  name: string;
  email: string;
  tierId: string | null;
  interval: Interval | null;
  joined: string;
  totalPence: number;
  status: "active" | "past_due" | "ending" | "free";
}

export interface EarningsMonth {
  creatorId: string;
  month: string;
  grossPence: number;
  charges: number;
  refundsPence: number;
  payoutDate: string | null;
}

export interface Report {
  id: string;
  targetType: "post" | "comment" | "creator" | "message";
  targetId: string;
  targetLabel: string;
  href: string;
  reason: string;
  detail: string;
  by: string;
  at: string;
  status: "open" | "dismissed" | "removed";
}

export interface AuditEntry {
  id: string;
  at: string;
  who: string;
  action: string;
}

export interface State {
  version: number;
  viewerId: string | null;
  users: User[];
  creators: Creator[];
  tiers: Tier[];
  collections: Collection[];
  posts: Post[];
  comments: Comment[];
  follows: { userId: string; creatorId: string }[];
  likes: { userId: string; postId: string }[];
  memberships: Membership[];
  bills: Bill[];
  threads: Thread[];
  blocks: { by: string; userId: string }[];
  notices: Notice[];
  members: Member[];
  earnings: EarningsMonth[];
  reports: Report[];
  audit: AuditEntry[];
  renewalsPaused: boolean;
}
