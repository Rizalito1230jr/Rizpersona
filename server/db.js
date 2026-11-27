// Tiny JSON-file database: users, posts, reactions, comments, sessions.
// No install, no MySQL. Data lives in ./data/db.json
import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve("data");
const FILE = path.join(DIR, "db.json");
export const UPLOADS = path.join(DIR, "uploads");
fs.mkdirSync(UPLOADS, { recursive: true });

const empty = { seq: 0, users: [], posts: [], reactions: [], comments: [], sessions: {} };
export const db = fs.existsSync(FILE) ? { ...empty, ...JSON.parse(fs.readFileSync(FILE, "utf8")) } : empty;

export const nextId = () => ++db.seq;
export const save = () => {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(db));
  fs.renameSync(FILE + ".tmp", FILE);
};
