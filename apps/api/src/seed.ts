import { readFile, writeFile } from "node:fs/promises";
import { doc, excerptOf } from "@app/shared/doc";
import type { Access, DocNode, Interval, Motif, Post, PostKind } from "@app/shared/types";
import { join, runBilling, runPayouts } from "./billing";
import { db, json, newId, sql } from "./db";
import * as orders from "./orders";
import { loadViewer } from "./viewer";
import { production } from "./env";
import { localPart, storage } from "./storage";

/**
 * Sample data for development. Every person, project and figure is invented.
 * Payments aren't typed in: fans join on past dates and the real billing code
 * runs once for each day since, so bills, earnings and payouts all agree.
 */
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


const tier = (creatorId: string, n: number, name: string, pounds: number, description: string, benefits: string[]) => ({ id: `${creatorId}-t${n}`, creatorId, n, name, pence: pounds * 100, description, benefits });
const tiers = [
  tier("night-bus", 1, "Single ticket", 3, "Keep the bus running.", ["Read pages a week early", "Members' posts and comments"]),
  tier("night-bus", 2, "Day pass", 6, "See how each page gets made.", ["Everything in Single ticket", "Rough pages and scripts", "Printable zine files"]),
  tier("night-bus", 3, "Season ticket", 15, "For people who want to be drawn on the bus.", ["Everything in Day pass", "A yearly signed print by post", "Your face in the background of a page"]),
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

const collections = [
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
interface Extra { collectionId?: string; comments?: Post["comments"]; fileName?: string; status?: Post["status"] }
const post = (creatorId: string, daysAgo: number, kind: PostKind, title: string, access: Access, body: DocNode, extra: Extra = {}) => ({ creatorId, daysAgo, kind, title, access, body, ...extra });

const posts = [
  post("night-bus", 5, "image", "Page 61: The driver knows", only("night-bus-t1", "night-bus-t2", "night-bus-t3"),
    doc("The driver has said four words in sixty pages. This week she says nine.", "I redrew the rear-view mirror panel eleven times. The trick was to stop drawing her eyes and draw what she could see."), { collectionId: "nb-s1" }),
  post("night-bus", 8, "text", "How I plan a page in twenty minutes", pub,
    doc("I used to spend a whole evening on layouts. Now I set a kitchen timer for twenty minutes and stop when it rings.", "# Words first", "I write every line of dialogue on its own sticky note. If a note doesn't fit on the page, the page has too much talking in it.", "# Then the biggest panel", "Every page has one moment that matters. I draw that box first and let everything else fit around it.", "# Then stop", "The rough should be ugly. If it looks nice, I get attached to it, and then I won't move anything."), { collectionId: "nb-making", comments: "everyone" }),
  post("night-bus", 12, "image", "Page 60: Wrong stop", free,
    doc("Mrs Adeyemi gets off at the wrong stop on purpose. This page is open to free members, so send it to someone who falls asleep on buses."), { collectionId: "nb-s1" }),
  post("night-bus", 14, "file", "Zine files: issue four, ready to print", only("night-bus-t2", "night-bus-t3"),
    doc("Print double-sided, flip on the short edge, then fold and staple. The cover is a separate file so you can use nicer paper."), { fileName: "night-bus-issue-4.pdf", collectionId: "nb-making" }),
  post("night-bus", 19, "image", "Page 59: Lost property", paid, doc("Whose umbrella is it? I know, and I'm not telling until February."), { collectionId: "nb-s1" }),
  post("hedge-school", 4, "audio", "The robin that sings under streetlights", pub,
    doc("Robins sing through winter, and the ones near streetlights often sing at night. In this episode I stand by a car park in Leeds and try to work out why.", "Bring headphones. The best part is quiet."), { collectionId: "hs-garden", comments: "everyone" }),
  post("hedge-school", 11, "audio", "Forty minutes in a reed bed", paid, doc("No talking, no music. Just a reed bed from first light until the first dog walker."), {}),
  post("hedge-school", 18, "file", "Identification sheet: winter thrushes", only("hedge-school-t2"), doc("Fieldfare, redwing, song thrush and mistle thrush on one side of A4."), { fileName: "winter-thrushes.pdf" }),
  post("slow-kiln", 6, "video", "Centring, for people who can't", pub,
    doc("If your clay wobbles, your elbows are floating. This lesson is mostly about where to put your elbows."), { collectionId: "sk-start", comments: "everyone" }),
  post("slow-kiln", 13, "video", "Pulling a handle that stays on", paid, doc("Handles crack when the mug and the handle dry at different speeds. Here's how I slow the handle down."), { collectionId: "sk-start" }),
  post("calder-and-daughter", 7, "file", "Plan: the shoe bench", paid, doc("Two hours, one sheet of 18mm ply and forty-two screws. Isla's note: do the feet first or you'll have to turn it over twice."), { fileName: "shoe-bench.pdf", collectionId: "cd-small" }),
  post("calder-and-daughter", 21, "text", "Buying ply without getting ripped off", pub,
    doc("Look at the edge, not the face. Count the layers and look for gaps between them.", "Ask the yard to cut it. Most will do three or four cuts for free, and you'll get it in the car."), { comments: "everyone" }),
  post("allotment-14", 2, "text", "Week 51: do nothing, properly", free,
    doc("The ground is too wet to walk on. Stay off it.", "Order seed potatoes, clean your pots and sharpen something. That's the whole list."), {}),
  post("allotment-14", 9, "text", "Week 50: garlic isn't late yet", paid, doc("You can still plant garlic if the soil isn't frozen. Point up, two knuckles deep.")),
  post("small-rooms", 10, "audio", "Song for a borrowed kitchen", pub, doc("Recorded in one take, at about midnight, trying not to wake anyone. You can hear the fridge."), { comments: "everyone" }),
  post("small-rooms", 17, "file", "Stems: Song for a borrowed kitchen", only("small-rooms-t2"), doc("Voice, guitar and fridge, separately."), { fileName: "borrowed-kitchen-stems.zip" }),
  post("night-bus", -2, "image", "Page 62: Christmas Eve service", paid, doc("The timetable changes on Christmas Eve. So does everything else."), { status: "scheduled", collectionId: "nb-s1" }),
  post("night-bus", 1, "text", "Notes on series two", paid, doc("New route, new driver, same bus. Things to decide: does it leave the city?"), { status: "draft" }),
];

const firsts = ["Asha", "Ben", "Carys", "Dev", "Ellen", "Femi", "Grace", "Hamza", "Iona", "Jack", "Kezia", "Liam", "Mina", "Niall", "Olive", "Priya", "Ravi", "Sofia", "Tariq", "Una", "Vik", "Will", "Yasmin", "Zoe"];
const lasts = ["Bell", "Cole", "Dunn", "Evans", "Flood", "Gray", "Hale", "Iqbal", "Jones", "Kaur", "Lowe"];

async function account(name: string, email: string) {
  const id = newId();
  await db.run(sql`insert into "user" (id, name, email, "emailVerified") values (${id}, ${name}, ${email}, true)`);
  await db.run(sql`insert into profiles (user_id) values (${id})`);
  return id;
}
async function store(creatorId: string, name: string, data: Buffer, type: string | null) {
  const id = newId(), key = `${creatorId}/${id}`, uploadId = await storage.start(key);
  const [url] = await storage.partUrls(key, uploadId, [1]);
  if (url.startsWith("/")) {
    await writeFile(localPart(uploadId, 1), data);
    await storage.finish(key, uploadId, [{ number: 1, etag: "" }]);
  } else {
    const r = await fetch(url, { method: "PUT", body: new Uint8Array(data) });
    await storage.finish(key, uploadId, [{ number: 1, etag: r.headers.get("etag")! }]);
  }
  await db.run(sql`insert into files (id, creator_id, key, name, size, type, status) values (${id}, ${creatorId}, ${key}, ${name}, ${data.length}, ${type}, 'ready')`);
  return id;
}

export async function seed(now = new Date()) {
  if (production) throw new Error("Sample data can't be added in production.");
  if (await db.one(sql`select 1 from "user" limit 1`)) return false;
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const folder = new URL("../seed-files/", import.meta.url);
  const [mp3, mp4] = await Promise.all(["sample.mp3", "sample.mp4"].map((f) => readFile(new URL(f, folder))));

  const ids: Record<string, string> = {};
  for (const [key, name] of [["sam", "Sam Okafor"], ["alex", "Alex Reid"], ["priya", "Priya Kaur"], ["ben", "Ben Cole"], ...people.map((p) => [p[1], p[2]])]) ids[key] = await account(name, `${key}@example.com`);
  await db.run(sql`update profiles set role = 'admin' where user_id = ${ids.alex}`);
  await db.run(sql`update profiles set bio = 'Reads comics on trains.' where user_id = ${ids.sam}`);

  for (const [i, [slug, owner, , name, tagline, motif, category, about]] of people.entries()) {
    await db.run(sql`insert into creators (id, slug, user_id, name, tagline, about, category, motif, links, messages_from, payouts_ready, created_at) values (${slug}, ${slug}, ${ids[owner]}, ${name}, ${tagline}, ${about}, ${category}, ${motif}, ${json([{ label: "Website", url: `https://example.com/${slug}` }])}, ${slug === "small-rooms" ? "nobody" : "members"}, true, ${ago(400 - i)})`);
  }
  for (const t of tiers) await db.run(sql`insert into tiers (id, creator_id, name, price_pence, description, benefits, position) values (${t.id}, ${t.creatorId}, ${t.name}, ${t.pence}, ${t.description}, ${json(t.benefits)}, ${t.n})`);
  for (const c of collections) await db.run(sql`insert into collections (id, creator_id, name, description) values (${c.id}, ${c.creatorId}, ${c.name}, ${c.description})`);
  const made: string[] = [];
  for (const p of posts) {
    const fileId = p.kind === "audio" ? await store(p.creatorId, "sample.mp3", mp3, "audio/mpeg") : p.kind === "video" ? await store(p.creatorId, "sample.mp4", mp4, "video/mp4")
      : p.kind === "file" ? await store(p.creatorId, p.fileName ?? "file.txt", Buffer.from(`This stands in for ${p.fileName}.\n`), null) : null;
    const at = ago(p.daysAgo);
    at.setUTCHours(9, 0, 0, 0);
    const id = `p${made.length + 1}`;
    await db.run(sql`insert into posts (id, creator_id, title, kind, body, excerpt, access, tier_ids, status, publish_at, collection_id, comments, file_id, announced) values (${id}, ${p.creatorId}, ${p.title}, ${p.kind}, ${json(p.body)}, ${excerptOf(p.body)}, ${p.access.type}, ${p.access.type === "tiers" ? p.access.tierIds : []}, ${p.status ?? "published"}, ${at}, ${p.collectionId ?? null}, ${p.comments ?? "members"}, ${fileId}, ${!p.status})`);
    made.push(id);
  }

  // Fans who join over the last six months.
  const joins: { at: Date; user: string; creatorId: string; tierId: string; interval: Interval }[] = [
    { at: ago(200), user: ids.sam, creatorId: "night-bus", tierId: "night-bus-t1", interval: "month" }, { at: ago(110), user: ids.sam, creatorId: "hedge-school", tierId: "hedge-school-t1", interval: "month" },
    { at: ago(80), user: ids.priya, creatorId: "night-bus", tierId: "night-bus-t2", interval: "month" },
  ];
  for (let i = 0; i < 36; i++) {
    const name = `${firsts[i % firsts.length]} ${lasts[(i * 3) % lasts.length]}`, id = newId();
    await db.run(sql`insert into "user" (id, name, email, "emailVerified") values (${id}, ${name}, ${`${name.toLowerCase().replace(" ", ".")}${i}@example.com`}, true)`);
    await db.run(sql`insert into profiles (user_id, billing_day) values (${id}, ${1 + ((i * 7) % 28)})`);
    const at = ago(5 + ((i * 41) % 180));
    await db.run(sql`insert into follows (user_id, creator_id, created_at) values (${id}, 'night-bus', ${at})`);
    if (i % 5 !== 4) joins.push({ at, user: id, creatorId: "night-bus", tierId: `night-bus-t${i % 11 === 3 ? 3 : i % 3 === 1 ? 2 : 1}`, interval: i % 7 === 2 ? "year" : i % 9 === 5 ? "quarter" : "month" });
    if (i % 4 === 0) joins.push({ at: new Date(at.getTime() + 2 * 86_400_000), user: id, creatorId: "slow-kiln", tierId: "slow-kiln-t1", interval: "month" });
  }
  joins.sort((a, b) => a.at.getTime() - b.at.getTime());
  for (let d = 200; d >= 0; d--) {
    const day = ago(d);
    while (joins.length && joins[0].at <= day) { const j = joins.shift()!; await join(j.user, { ...j, method: "card", key: crypto.randomUUID() }, j.at); }
    await runBilling(day);
    await runPayouts(day);
  }
  // Commissions, through the real steps on past dates.
  await db.run(sql`update creators set commissions_open = true where id = 'night-bus'`);
  for (const [i, [title, description, pence, days]] of ([["You, on the night bus", "A full-colour portrait of you or someone you love in one of my window seats. Send two or three photos.\n\nI don't draw celebrities or other people's characters.", 6000, 21], ["A one-page comic", "Tell me something that happened to you and I'll make it a page.", 18_000, 40]] as const).entries())
    await db.run(sql`insert into offers (id, creator_id, title, description, price_pence, days, changes, created_at) values (${`nb-o${i + 1}`}, 'night-bus', ${title}, ${description}, ${pence}, ${days}, 2, ${ago(90 - i)})`);
  const [sam, noor, priya] = await Promise.all([ids.sam, ids.noor, ids.priya].map(async (id) => (await loadViewer(id, { createdAt: now }))!));
  const job = await orders.request(sam, { offerId: "nb-o1", brief: "It's for my partner, who gets the last bus home from the hospital four nights a week. Could she have her blue scarf?", files: [] }, ago(20));
  await orders.quote(noor, { id: job, pricePence: 6000, days: 21, changes: 2, note: "I'd love to. She can have the good seat." }, ago(19));
  await orders.pay(ids.sam, { id: job, pricePence: 6000, method: "card", key: crypto.randomUUID() }, ago(18));
  const picture = await store("night-bus", "last-bus-home.pdf", Buffer.from("This stands in for the finished portrait.\n"), null);
  await db.run(sql`update files set creator_id = null, user_id = ${ids.noor} where id = ${picture}`);
  await orders.deliver(noor, { id: job, text: "Here she is. I gave her a flask as well.", files: [picture] }, ago(1));
  const wish = await orders.request(priya, { offerId: "nb-o2", brief: "My gran once stopped a bus by singing at it. I'll send the whole story if you're interested.", files: [] }, ago(2));
  for (const [kind, at] of [["brief", 20], ["quote", 19], ["note", 18], ["delivery", 1]] as const) await db.run(sql`update order_events set created_at = ${ago(at)} where order_id = ${job} and kind = ${kind}`);
  await db.run(sql`update order_events set created_at = ${ago(2)} where order_id = ${wish}`);
  await db.run(sql`delete from notices`);
  await db.run(sql`delete from emails`);
  await db.run(sql`update follows f set created_at = m.started_at from memberships m where m.user_id = f.user_id and m.creator_id = f.creator_id`);
  await db.run(sql`insert into follows (user_id, creator_id, created_at) values (${ids.sam}, 'allotment-14', ${ago(60)})`);

  const fans = (await db.all(sql`select user_id from follows where creator_id = 'night-bus'`)).map((f) => f.user_id as string);
  for (const [i, id] of made.entries()) for (const f of fans.slice(0, (i * 7) % 30)) await db.run(sql`insert into likes values (${id}, ${f}) on conflict do nothing`);
  const say = async (postId: string, who: string, text: string, days: number, parent: string | null = null) => { const id = newId(); await db.run(sql`insert into comments (id, post_id, parent_id, user_id, text, created_at) values (${id}, ${postId}, ${parent}, ${ids[who]}, ${text}, ${ago(days)})`); return id; };
  const hen = await say("p2", "priya", "The kitchen timer has fixed my whole life. Thank you.", 7);
  await say("p2", "noor", "Mine is shaped like a hen, which helps.", 6.9, hen);
  const spam = await say("p2", "ben", "Do you ink on paper or on screen?", 6);
  await say("p1", "sam", "Nine words! I gasped on an actual bus.", 4);
  await say("p6", "sam", "There's one outside my office that starts at 4pm sharp.", 3);

  const talk = async (id: string, a: string, b: string, lines: [string, string, number][]) => {
    const [x, y] = [ids[a], ids[b]].sort();
    await db.run(sql`insert into threads (id, user_a, user_b) values (${id}, ${x}, ${y})`);
    for (const [who, text, days] of lines) await db.run(sql`insert into messages (id, thread_id, from_id, text, created_at) values (${newId()}, ${id}, ${ids[who]}, ${text}, ${ago(days)})`);
  };
  await talk("th1", "sam", "noor", [["sam", "Is the N29 in the comic the real N29?", 5.1], ["noor", "It was when I started. Then they changed the route and I decided mine was better.", 5], ["noor", "Page 61 goes up tomorrow. You might like the mirror.", 4.9]]);
  await talk("th2", "priya", "noor", [["priya", "Can I print the zine for my school's library?", 2]]);
  await db.run(sql`insert into thread_reads values ('th1', ${ids.noor}, ${now})`);
  const note = (who: string, type: string, text: string, href: string, days: number, read = false) => db.run(sql`insert into notices (id, user_id, type, text, href, read, created_at) values (${newId()}, ${ids[who]}, ${type}, ${text}, ${href}, ${read}, ${ago(days)})`);
  await note("sam", "post", "Night Bus Comics posted “Page 61: The driver knows”", "/p/p1", 5);
  await note("noor", "message", "Priya Kaur sent you a message", "/messages?t=th2", 2);
  await note("noor", "comment", "Sam Okafor commented on “Page 61: The driver knows”", "/p/p1", 4);
  await db.run(sql`insert into reports (id, target_type, target_id, target_label, href, reason, detail, user_id, created_at) values
    (${newId()}, 'comment', ${spam}, 'Comment: Do you ink on paper or on screen?', '/p/p2', 'Spam or scam', 'Keeps asking the same thing on every post.', ${ids.priya}, ${ago(3)}),
    (${newId()}, 'post', 'p12', 'Buying ply without getting ripped off', '/p/p12', 'Someone else''s work', 'This looks like an article from a magazine I subscribe to.', ${ids.ben}, ${ago(4)})`);
  return true;
}
