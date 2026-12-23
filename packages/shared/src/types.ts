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

/** The signed-in person's own account. Never sent to anyone else. */
export interface User {
  id: string;
  name: string;
  email: string;
  bio: string;
  role: Role;
  creatorId?: string;
  billingDay: number;
  paymentMethod: PaymentMethod;
  /** The saved card, such as "Visa ending 4242". Null when none is saved with Stripe. */
  methodLabel: string | null;
  notify: Record<NotificationKey, { email: boolean; site: boolean }>;
}

/** What other people can see. Email, role and suspension are only filled in for staff. */
export interface Person {
  id: string;
  name: string;
  email?: string;
  role?: Role;
  suspended?: boolean;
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
  payoutsReady: boolean;
}

export interface Tier {
  id: string;
  creatorId: string;
  name: string;
  pricePence: number;
  description: string;
  benefits: string[];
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
  /** Empty when the viewer can't open the post, as are `body`, `file` and `linkUrl`. */
  excerpt: string;
  body: DocNode | null;
  access: Access;
  status: "draft" | "scheduled" | "published";
  /** Publication date, or the planned one when scheduled. */
  date: string;
  collectionId: string | null;
  comments: "everyone" | "members" | "off";
  file?: { id: string; name: string; size: number };
  linkUrl?: string;
  open: boolean;
  likes: number;
  liked: boolean;
  commentCount: number;
}

/** What a creator sends when saving a post. */
export interface PostInput {
  id?: string;
  creatorId: string;
  title: string;
  kind: PostKind;
  body: DocNode;
  access: Access;
  status: "draft" | "scheduled" | "published";
  date: string;
  collectionId: string | null;
  comments: "everyone" | "members" | "off";
  fileId?: string | null;
  linkUrl?: string;
}

export interface Comment {
  id: string;
  postId: string;
  /** Null when the writer has deleted their account. */
  userId: string | null;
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
  status: "active" | "paused" | "ending" | "past_due" | "ended";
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
  vatPence: number;
  method: PaymentMethod;
  /** What the payment really cost to take. Null when it's our estimate. */
  feePence: number | null;
  status: "open" | "paid" | "refunded" | "failed" | "disputed";
}

export interface Message {
  id: string;
  from: string;
  text: string;
  at: string;
}

export interface Thread {
  id: string;
  /** The other person, or null if they closed their account. */
  otherId: string | null;
  messages: Message[];
  last: { text: string; at: string } | null;
  unread: boolean;
  /** Why messages can't be sent, if they can't. */
  closed: "you_blocked" | "blocked" | null;
}

export interface Notice {
  id: string;
  type: "post" | "comment" | "message" | "billing" | "member";
  text: string;
  href: string;
  at: string;
  read: boolean;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  tierId: string | null;
  interval: Interval | null;
  joined: string;
  totalPence: number;
  status: "active" | "past_due" | "ending" | "free" | "invited";
}

export interface EarningsMonth {
  id: string;
  grossPence: number;
  refundsPence: number;
  payoutDate: string | null;
  split: { creator: number; processing: number; platform: number };
}

export interface Report {
  id: string;
  targetType: "post" | "comment" | "creator" | "message";
  targetId: string;
  targetLabel: string;
  href: string;
  reason: string;
  detail: string;
  by: string | null;
  at: string;
  status: "open" | "dismissed" | "removed";
  /** The reported conversation, for staff. */
  messages?: Message[];
}

export interface AuditEntry {
  id: string;
  at: string;
  who: string;
  action: string;
}

/** Everything the pages draw from. The server sends slices of it, and the browser merges them. */
export interface State {
  viewer: User | null;
  unread: { notices: number; messages: number };
  people: Person[];
  creators: Creator[];
  tiers: Tier[];
  collections: Collection[];
  posts: Post[];
  comments: Comment[];
  /** Creators the viewer has joined, free or paid. */
  follows: string[];
  memberships: Membership[];
  bills: Bill[];
  threads: Thread[];
  /** People the viewer has blocked. */
  blocks: string[];
  notices: Notice[];
  members: Member[];
  earnings: EarningsMonth[];
  reports: Report[];
  audit: AuditEntry[];
  renewalsPaused: boolean;
}

export interface Slice extends Partial<State> {
  /** The ids on this page of a list, in order. */
  list?: string[];
  /** Pass back as `before` to get the next page. */
  next?: string | null;
  /** Ids that no longer exist. */
  gone?: string[];
  /** The id of something an action just made. */
  id?: string;
  /** The bank wants the person to approve a payment. The browser needs this to show that step. */
  secret?: string;
  /** The bank has the payment but hasn't answered yet. */
  waiting?: boolean;
  /** Somewhere to send the browser next. */
  url?: string;
}
