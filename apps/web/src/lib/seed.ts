import { addMonths, priceFor } from "./billing";
import { doc, excerptOf } from "./doc";
import type { Access, Collection, Creator, DocNode, EarningsMonth, Member, Motif, Post, PostKind, State, Tier, User } from "./types";

/** Sample data. Every person, project and figure here is invented. */

const notify = {
  newPosts: { email: true, push: true },
  comments: { email: false, push: true },
  messages: { email: true, push: true },
  billing: { email: true, push: false },
};
const user = (id: string, name: string, over: Partial<User> = {}): User => ({
  id, name, email: `${id}@example.com`, bio: "", role: "fan", twoFactor: false, passkeys: [],
  billingDay: 1, paymentMethod: "card", notify: structuredClone(notify), ...over,
});

const people: [string, string, string, string, string, Motif, string, string][] = [
  ["night-bus", "noor", "Noor Haddad", "Night Bus Comics", "A comic about the last bus home, every Thursday", "bus", "Comics",
    "Night Bus follows six strangers who keep catching the same N29. I draw it at my kitchen table and post a new page every Thursday.\n\nMembers read ahead, see the rough pages and get the files to print their own zine."],
  ["hedge-school", "wren", "Wren Abbott", "Hedge School", "Birdsong, recorded slowly and explained plainly", "bird", "Podcasts",
    "I record British birds where they live, then spend an episode on what each one is actually saying.\n\nMembership pays for train fares, batteries and very early breakfasts."],
  ["slow-kiln", "idris", "Idris Vale", "Slow Kiln", "Pottery lessons that let you get it wrong", "pot", "Craft",
    "Long, unhurried videos on throwing, glazing and firing. I leave the collapses in, because that's where you learn.\n\nBring clay and an old towel."],
  ["calder-and-daughter", "tom", "Tom Calder", "Calder & Daughter", "Furniture plans you can build in a weekend", "chair", "Craft",
    "My daughter Isla tests every plan before it goes out. If a ten-year-old can follow the cut list, so can you.\n\nPlans come as printable PDFs in metric."],
  ["allotment-14", "esme", "Esme Fitch", "Allotment 14", "What to sow this week, from a very wet plot", "root", "Growing",
    "Weekly notes from a north-facing allotment with slugs. I write down what worked, what rotted and what I'd do differently.\n\nTimings suit most of the UK, give or take a fortnight."],
  ["small-rooms", "juno", "Juno Marsh", "Small Rooms", "New songs, recorded wherever I'm staying", "note", "Music",
    "One new song a month, recorded in whatever room I happen to be in. Members get the stems, the chord sheets and the bad first takes."],
];

const creators: Creator[] = people.map(([slug, userId, person, name, tagline, motif, category, about]) => ({
  id: slug, slug, userId, name, person, tagline, about, category, motif,
  links: [{ label: "Website", url: `https://example.com/${slug}` }],
  quarterly: true, yearly: true, yearlyDiscount: 10,
  messagesFrom: slug === "small-rooms" ? "nobody" : "members",
  discord: slug === "night-bus" ? "Night Bus Riders" : null,
  payoutsReady: true,
}));

const tier = (creatorId: string, n: number, name: string, pounds: number, description: string, benefits: string[], discordRole?: string): Tier => ({
  id: `${creatorId}-t${n}`, creatorId, name, pricePence: pounds * 100, description, benefits, discordRole,
});
const tiers: Tier[] = [
  tier("night-bus", 1, "Single ticket", 3, "Keep the bus running.", ["Read pages a week early", "Members' posts and comments"], "Rider"),
  tier("night-bus", 2, "Day pass", 6, "See how each page gets made.", ["Everything in Single ticket", "Rough pages and scripts", "Printable zine files"], "Regular"),
  tier("night-bus", 3, "Season ticket", 15, "For people who want to be drawn on the bus.", ["Everything in Day pass", "A yearly signed print by post", "Your face in the background of a page"], "Driver"),
  tier("hedge-school", 1, "Listener", 4, "Every episode, plus the ones that didn't fit.", ["Bonus episodes", "Full-length field recordings"]),
  tier("hedge-school", 2, "Early riser", 9, "Join me at dawn, from bed.", ["Everything in Listener", "Monthly dawn chorus walk, live", "Identification sheets"]),
  tier("slow-kiln", 1, "Open studio", 5, "All the lessons.", ["Every full-length lesson", "Glaze recipes"]),
  tier("slow-kiln", 2, "Bench space", 18, "Lessons and advice on your own pots.", ["Everything in Open studio", "Send photos for written feedback"]),
  tier("calder-and-daughter", 1, "Plans", 6, "One new plan a month.", ["Every plan in the archive", "Cut lists and material costs"]),
  tier("allotment-14", 1, "Plot holder", 2, "The weekly notes.", ["Weekly sowing notes", "Printable year planner"]),
  tier("allotment-14", 2, "Committee member", 5, "Notes, plus answers.", ["Everything in Plot holder", "Ask me about your own plot"]),
  tier("small-rooms", 1, "Front row", 4, "A song a month.", ["New songs a week early", "Chord sheets"]),
  tier("small-rooms", 2, "Green room", 10, "The songs, taken apart.", ["Everything in Front row", "Stems and first takes"]),
];

const collections: Collection[] = [
  { id: "nb-s1", creatorId: "night-bus", name: "Series one", description: "Start here. The first forty pages." },
  { id: "nb-making", creatorId: "night-bus", name: "Making of", description: "Roughs, scripts and mistakes." },
  { id: "hs-garden", creatorId: "hedge-school", name: "Garden birds", description: "The ones outside your window." },
  { id: "sk-start", creatorId: "slow-kiln", name: "First ten pots", description: "A course for complete beginners." },
  { id: "cd-small", creatorId: "calder-and-daughter", name: "Small builds", description: "One sheet of ply or less." },
];

const pub: Access = { type: "public" };
const free: Access = { type: "free" };
const paid: Access = { type: "paid" };
const only = (...tierIds: string[]): Access => ({ type: "tiers", tierIds });
const MB = 1024 ** 2;

let n = 0;
function post(creatorId: string, date: string, kind: PostKind, title: string, access: Access, body: DocNode, over: Partial<Post> = {}): Post {
  const file =
    kind === "audio" ? { name: "sample.mp3", size: 38 * MB, src: "/demo/sample.mp3" }
    : kind === "video" ? { name: "sample.mp4", size: 640 * MB, src: "/demo/sample.mp4" }
    : undefined;
  n += 1;
  return {
    id: `p${n}`, creatorId, title, kind, excerpt: excerptOf(body), body, access, status: "published",
    date: `2026-${date}T09:00:00.000Z`, collectionId: null, comments: "members", file, baseLikes: 12 + ((n * 37) % 90), ...over,
  };
}

const posts: Post[] = [
  post("night-bus", "12-17", "image", "Page 61: The driver knows", only("night-bus-t1", "night-bus-t2", "night-bus-t3"),
    doc("The driver has said four words in sixty pages. This week she says nine.", "I redrew the rear-view mirror panel eleven times. The trick was to stop drawing her eyes and draw what she could see."), { collectionId: "nb-s1" }),
  post("night-bus", "12-14", "text", "How I plan a page in twenty minutes", pub,
    doc("I used to spend a whole evening on layouts. Now I set a kitchen timer for twenty minutes and stop when it rings.", "# Words first", "I write every line of dialogue on its own sticky note. If a note doesn't fit on the page, the page has too much talking in it.", "# Then the biggest panel", "Every page has one moment that matters. I draw that box first and let everything else fit around it.", "# Then stop", "The rough should be ugly. If it looks nice, I get attached to it, and then I won't move anything."), { collectionId: "nb-making", comments: "everyone" }),
  post("night-bus", "12-10", "image", "Page 60: Wrong stop", free,
    doc("Mrs Adeyemi gets off at the wrong stop on purpose. This page is open to free members, so send it to someone who falls asleep on buses."), { collectionId: "nb-s1" }),
  post("night-bus", "12-08", "file", "Zine files: issue four, ready to print", only("night-bus-t2", "night-bus-t3"),
    doc("Print double-sided, flip on the short edge, then fold and staple. The cover is a separate file so you can use nicer paper."), { file: { name: "night-bus-issue-4.pdf", size: 24 * MB }, collectionId: "nb-making" }),
  post("night-bus", "12-03", "image", "Page 59: Lost property", paid, doc("Whose umbrella is it? I know, and I'm not telling until February."), { collectionId: "nb-s1" }),
  post("hedge-school", "12-18", "audio", "The robin that sings under streetlights", pub,
    doc("Robins sing through winter, and the ones near streetlights often sing at night. In this episode I stand by a car park in Leeds and try to work out why.", "Bring headphones. The best part is quiet."), { collectionId: "hs-garden", comments: "everyone" }),
  post("hedge-school", "12-11", "audio", "Forty minutes in a reed bed", paid, doc("No talking, no music. Just a reed bed from first light until the first dog walker."), {}),
  post("hedge-school", "12-04", "file", "Identification sheet: winter thrushes", only("hedge-school-t2"), doc("Fieldfare, redwing, song thrush and mistle thrush on one side of A4."), { file: { name: "winter-thrushes.pdf", size: 3 * MB } }),
  post("slow-kiln", "12-16", "video", "Centring, for people who can't", pub,
    doc("If your clay wobbles, your elbows are floating. This lesson is mostly about where to put your elbows."), { collectionId: "sk-start", comments: "everyone" }),
  post("slow-kiln", "12-09", "video", "Pulling a handle that stays on", paid, doc("Handles crack when the mug and the handle dry at different speeds. Here's how I slow the handle down."), { collectionId: "sk-start" }),
  post("calder-and-daughter", "12-15", "file", "Plan: the shoe bench", paid, doc("Two hours, one sheet of 18mm ply and forty-two screws. Isla's note: do the feet first or you'll have to turn it over twice."), { file: { name: "shoe-bench.pdf", size: 6 * MB }, collectionId: "cd-small" }),
  post("calder-and-daughter", "12-01", "text", "Buying ply without getting ripped off", pub,
    doc("Look at the edge, not the face. Count the layers and look for gaps between them.", "Ask the yard to cut it. Most will do three or four cuts for free, and you'll get it in the car."), { comments: "everyone" }),
  post("allotment-14", "12-20", "text", "Week 51: do nothing, properly", free,
    doc("The ground is too wet to walk on. Stay off it.", "Order seed potatoes, clean your pots and sharpen something. That's the whole list."), {}),
  post("allotment-14", "12-13", "text", "Week 50: garlic isn't late yet", paid, doc("You can still plant garlic if the soil isn't frozen. Point up, two knuckles deep.")),
  post("small-rooms", "12-12", "audio", "Song for a borrowed kitchen", pub, doc("Recorded in one take, at about midnight, trying not to wake anyone. You can hear the fridge."), { comments: "everyone" }),
  post("small-rooms", "12-05", "file", "Stems: Song for a borrowed kitchen", only("small-rooms-t2"), doc("Voice, guitar and fridge, separately."), { file: { name: "borrowed-kitchen-stems.zip", size: 212 * MB } }),
  post("night-bus", "12-24", "image", "Page 62: Christmas Eve service", paid, doc("The timetable changes on Christmas Eve. So does everything else."), { status: "scheduled", collectionId: "nb-s1" }),
  post("night-bus", "12-21", "text", "Notes on series two", paid, doc("New route, new driver, same bus. Things to decide: does it leave the city?"), { status: "draft" }),
];

const firsts = ["Asha", "Ben", "Carys", "Dev", "Ellen", "Femi", "Grace", "Hamza", "Iona", "Jack", "Kezia", "Liam", "Mina", "Niall", "Olive", "Priya", "Ravi", "Sofia", "Tariq", "Una", "Vik", "Will", "Yasmin", "Zoe"];
const lasts = ["Bell", "Cole", "Dunn", "Evans", "Flood", "Gray", "Hale", "Iqbal", "Jones", "Kaur", "Lowe"];
const members: Member[] = Array.from({ length: 36 }, (_, i) => {
  const t = i % 5 === 4 ? null : `night-bus-t${i % 11 === 3 ? 3 : i % 3 === 1 ? 2 : 1}`;
  const interval = !t ? null : i % 7 === 2 ? "year" : i % 9 === 5 ? "quarter" : "month";
  const months = 1 + ((i * 5) % 11);
  const price = tiers.find((x) => x.id === t)?.pricePence ?? 0;
  const name = `${firsts[i % firsts.length]} ${lasts[(i * 3) % lasts.length]}`;
  return {
    id: `mem${i}`, creatorId: "night-bus", name, email: `${name.toLowerCase().replace(" ", ".")}${i}@example.com`, tierId: t, interval,
    joined: addMonths(new Date("2026-12-01"), -months, 1 + ((i * 7) % 27)).toISOString(),
    totalPence: interval === "year" ? priceFor(price, "year", 10) : price * months,
    status: !t ? "free" : i === 7 ? "past_due" : i === 12 ? "ending" : "active",
  };
});

const earnings: EarningsMonth[] = [
  ["2026-07-01", 7800, 17, 0], ["2026-08-01", 9100, 20, 300], ["2026-09-01", 10400, 21, 0],
  ["2026-10-01", 12600, 24, 600], ["2026-11-01", 13900, 26, 0], ["2026-12-01", 15200, 28, 300],
].map(([month, grossPence, charges, refundsPence], i) => ({
  creatorId: "night-bus", month: month as string, grossPence: grossPence as number, charges: charges as number,
  refundsPence: refundsPence as number,
  payoutDate: i < 5 ? addMonths(new Date(month as string), 1, 5).toISOString() : null,
}));

const at = (d: string) => `2026-12-${d}:00.000Z`;

export const seed: State = {
  version: 1,
  viewerId: null,
  users: [
    user("sam", "Sam Okafor", { bio: "Reads comics on trains.", passkeys: ["Sam's phone"] }),
    ...people.map(([slug, id, person]) => user(id, person, { role: "creator", creatorId: slug, twoFactor: true })),
    user("alex", "Alex Reid", { role: "admin", twoFactor: true }),
    user("priya", "Priya Kaur"),
    user("ben", "Ben Cole"),
  ],
  creators, tiers, collections, posts,
  comments: [
    { id: "c1", postId: "p2", userId: "priya", text: "The kitchen timer has fixed my whole life. Thank you.", at: at("14T12:10") },
    { id: "c2", postId: "p2", userId: "noor", text: "Mine is shaped like a hen, which helps.", at: at("14T12:44"), parentId: "c1" },
    { id: "c3", postId: "p2", userId: "ben", text: "Do you ink on paper or on screen?", at: at("15T08:02") },
    { id: "c4", postId: "p1", userId: "sam", text: "Nine words! I gasped on an actual bus.", at: at("17T18:31") },
    { id: "c5", postId: "p6", userId: "sam", text: "There's one outside my office that starts at 4pm sharp.", at: at("18T17:20") },
  ],
  follows: [{ userId: "sam", creatorId: "allotment-14" }, { userId: "sam", creatorId: "night-bus" }, { userId: "sam", creatorId: "hedge-school" }],
  likes: [{ userId: "sam", postId: "p1" }],
  memberships: [
    { id: "ms1", userId: "sam", creatorId: "night-bus", tierId: "night-bus-t1", interval: "month", pricePence: 300, startedAt: "2026-06-01T00:00:00.000Z", paidUntil: "2027-01-01T00:00:00.000Z", status: "active" },
    { id: "ms2", userId: "sam", creatorId: "hedge-school", tierId: "hedge-school-t1", interval: "month", pricePence: 400, startedAt: "2026-09-01T00:00:00.000Z", paidUntil: "2027-01-01T00:00:00.000Z", status: "active" },
  ],
  bills: [
    { id: "b3", userId: "sam", date: "2026-12-01T06:00:00.000Z", method: "card", status: "paid", lines: [{ creatorId: "night-bus", label: "Single ticket, monthly", pence: 300 }, { creatorId: "hedge-school", label: "Listener, monthly", pence: 400 }] },
    { id: "b2", userId: "sam", date: "2026-11-01T06:00:00.000Z", method: "card", status: "paid", lines: [{ creatorId: "night-bus", label: "Single ticket, monthly", pence: 300 }, { creatorId: "hedge-school", label: "Listener, monthly", pence: 400 }] },
    { id: "b1", userId: "sam", date: "2026-10-01T06:00:00.000Z", method: "card", status: "paid", lines: [{ creatorId: "night-bus", label: "Single ticket, monthly", pence: 300 }, { creatorId: "hedge-school", label: "Listener, monthly", pence: 400 }] },
  ],
  threads: [
    { id: "th1", users: ["sam", "noor"], readBy: { sam: 2, noor: 3 }, messages: [
      { id: "x1", from: "sam", text: "Is the N29 in the comic the real N29?", at: at("16T19:02") },
      { id: "x2", from: "noor", text: "It was when I started. Then they changed the route and I decided mine was better.", at: at("16T20:15") },
      { id: "x3", from: "noor", text: "Page 61 goes up tomorrow. You might like the mirror.", at: at("16T20:16") },
    ] },
    { id: "th2", users: ["priya", "noor"], readBy: { priya: 1, noor: 0 }, messages: [
      { id: "y1", from: "priya", text: "Can I print the zine for my school's library?", at: at("20T10:40") },
    ] },
  ],
  blocks: [],
  notices: [
    { id: "n1", userId: "sam", type: "post", text: "Night Bus Comics posted “Page 61: The driver knows”", href: "/p/p1", at: at("17T09:00"), read: false },
    { id: "n2", userId: "sam", type: "billing", text: "Your bill for December was paid: £8.40", href: "/memberships/bills/b3", at: at("01T06:00"), read: true },
    { id: "n3", userId: "noor", type: "message", text: "Priya Kaur sent you a message", href: "/messages?t=th2", at: at("20T10:40"), read: false },
    { id: "n4", userId: "noor", type: "comment", text: "Sam Okafor commented on “Page 61: The driver knows”", href: "/p/p1", at: at("17T18:31"), read: false },
    { id: "n5", userId: "noor", type: "member", text: "Priya Kaur joined Day pass", href: "/studio/members", at: at("12T11:05"), read: true },
  ],
  members, earnings,
  reports: [
    { id: "r1", targetType: "comment", targetId: "c3", targetLabel: "Comment by Ben Cole", href: "/p/p2", reason: "Spam or scam", detail: "Keeps asking the same thing on every post.", by: "priya", at: at("19T14:20"), status: "open" },
    { id: "r2", targetType: "post", targetId: "p12", targetLabel: "Buying ply without getting ripped off", href: "/p/p12", reason: "Someone else's work", detail: "This looks like an article from a magazine I subscribe to.", by: "ben", at: at("18T09:12"), status: "open" },
  ],
  audit: [{ id: "a1", at: at("15T09:30"), who: "Alex Reid", action: "Dismissed a report about “Song for a borrowed kitchen”" }],
  renewalsPaused: false,
};
