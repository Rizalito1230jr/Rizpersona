import { useEffect, useState } from "react";
import { api } from "./api.js";
import { fileToImage, resizePost, mangaAvatar } from "./avatar.js";

const REACTIONS = [["love", "❤️"], ["hate", "😡"], ["happy", "😄"], ["care", "🤗"], ["wow", "😮"], ["sad", "😢"], ["like", "👍"], ["dislike", "👎"]];
const when = t => new Date(t).toLocaleString();

function Avatar({ u, size = 42 }) {
  const style = { width: size, height: size };
  return u.avatarUrl
    ? <img className="av" style={style} src={u.avatarUrl} alt="" />
    : <span className="av ph" style={style}>{u.displayName[0]}</span>;
}

function Login({ onLogin }) {
  const [mode, setMode] = useState("login");
  const [f, setF] = useState({ email: "", username: "", password: "" });
  const [err, setErr] = useState("");
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const signup = mode === "signup";
  const submit = () => {
    setErr("");
    api("POST", signup ? "/api/auth/signup" : "/api/auth/login", f).then(onLogin).catch(e => setErr(e.message));
  };
  return (
    <main className="login panel">
      <img src="/logo.jpg" alt="Riz Persona" />
      <h1>RIZ PERSONA</h1>
      <div className="row">
        <button className={signup ? "tab" : "tab on"} onClick={() => setMode("login")}>Log in</button>
        <button className={signup ? "tab on" : "tab"} onClick={() => setMode("signup")}>Sign up</button>
      </div>
      <input type="email" placeholder="Email" value={f.email} onChange={set("email")} />
      {signup && <input placeholder="Username" maxLength={20} value={f.username} onChange={set("username")} />}
      <input type="password" placeholder="Password" value={f.password} onChange={set("password")} onKeyDown={e => e.key === "Enter" && submit()} />
      <button className="btn" onClick={submit}>{signup ? "Create account" : "Log in"}</button>
      {err && <p className="err">{err}</p>}
    </main>
  );
}

function Composer({ onPosted, run }) {
  const [img, setImg] = useState("");
  const [cap, setCap] = useState("");
  const pick = f => f && run(async () => setImg(resizePost(await fileToImage(f))));
  const post = () => run(async () => {
    onPosted(await api("POST", "/api/posts", { image: img, caption: cap }));
    setImg(""); setCap("");
  });
  return (
    <section className="panel">
      <h2>DROP A PANEL</h2>
      <input type="file" accept="image/*" onChange={e => pick(e.target.files[0])} />
      {img && <img className="shot" src={img} alt="preview" />}
      <textarea placeholder="Caption…" maxLength={500} value={cap} onChange={e => setCap(e.target.value)} />
      <button className="btn" disabled={!img} onClick={post}>Publish panel</button>
    </section>
  );
}

function Comments({ post, me, onChange, run }) {
  const [txt, setTxt] = useState("");
  const [reply, setReply] = useState(null);
  const send = () => txt.trim() && run(async () => {
    onChange(await api("POST", `/api/posts/${post.id}/comments`, { content: txt, parentId: reply }));
    setTxt(""); setReply(null);
  });
  const edit = c => {
    const v = prompt("Edit comment", c.content);
    if (v && v.trim()) run(async () => onChange(await api("PUT", `/api/comments/${c.id}`, { content: v })));
  };
  const del = c => run(async () => onChange(await api("DELETE", `/api/comments/${c.id}`)));
  const item = (c, top) => (
    <div key={c.id} className="bubble">
      <b>{c.author.displayName}</b> {c.content}
      <div className="meta">
        {top && <button onClick={() => setReply(c.id)}>Reply</button>}
        {(me.id === c.author.id || me.role === "admin") && (
          <>
            <button onClick={() => edit(c)}>Edit</button>
            <button onClick={() => del(c)}>Delete</button>
          </>
        )}
      </div>
    </div>
  );
  return (
    <section>
      {post.comments.filter(c => !c.parentId).map(c => (
        <div key={c.id}>
          {item(c, true)}
          <div className="replies">{post.comments.filter(r => r.parentId === c.id).map(r => item(r, false))}</div>
        </div>
      ))}
      <div className="row">
        <input value={txt} maxLength={500} placeholder={reply ? "Write a reply…" : "Say something…"}
          onChange={e => setTxt(e.target.value)} onKeyDown={e => e.key === "Enter" && send()} />
        {reply && <button className="btn sm" onClick={() => setReply(null)}>Cancel</button>}
        <button className="btn sm" onClick={send}>Send</button>
      </div>
    </section>
  );
}

function Post({ post, me, onChange, onDelete, run }) {
  const can = me.id === post.author.id || me.role === "admin";
  const react = t => run(async () => onChange(await api("PUT", `/api/posts/${post.id}/reaction`, { type: t })));
  const edit = () => {
    const v = prompt("Edit caption", post.caption);
    if (v !== null) run(async () => onChange(await api("PUT", `/api/posts/${post.id}`, { caption: v })));
  };
  const del = () => confirm("Delete this panel?") && run(async () => {
    await api("DELETE", `/api/posts/${post.id}`);
    onDelete(post.id);
  });
  return (
    <article className="panel post">
      <header>
        <Avatar u={post.author} />
        <div className="who">
          <b>{post.author.displayName}</b> {post.author.role === "admin" && <span className="badge">ADMIN</span>}
          <small>{when(post.createdAt)}{post.updatedAt > post.createdAt ? " · edited" : ""}</small>
        </div>
        {can && (
          <div className="row">
            <button className="btn sm" onClick={edit}>Edit</button>
            <button className="btn sm" onClick={del}>Delete</button>
          </div>
        )}
      </header>
      <img className="shot" src={post.imageUrl} alt="" />
      {post.caption && <p>{post.caption}</p>}
      <div className="row wrap">
        {REACTIONS.map(([t, emoji]) => (
          <button key={t} title={t} className={"rx" + (post.mine === t ? " on" : "")} onClick={() => react(t)}>
            {emoji} {post.counts[t]}
          </button>
        ))}
      </div>
      <Comments post={post} me={me} onChange={onChange} run={run} />
    </article>
  );
}

function AvatarPanel({ me, setMe, run }) {
  const [prev, setPrev] = useState("");
  const [name, setName] = useState(me.displayName);
  const pick = f => f && run(async () => setPrev(mangaAvatar(await fileToImage(f))));
  const save = () => run(async () => setMe(await api("PUT", "/api/me", { ...(name !== me.displayName && { displayName: name }), ...(prev && { avatar: prev }) })));
  return (
    <section className="panel">
      <h2>YOUR MANGA AVATAR</h2>
      <Avatar u={prev ? { ...me, avatarUrl: prev } : me} size={160} />
      <input type="file" accept="image/*" onChange={e => pick(e.target.files[0])} />
      <input value={name} maxLength={30} onChange={e => setName(e.target.value)} />
      <button className="btn" disabled={!name.trim()} onClick={save}>Save profile</button>
    </section>
  );
}

function AdminPanel({ me, run }) {
  const [users, setUsers] = useState([]);
  const load = () => run(async () => setUsers(await api("GET", "/api/admin/users")));
  useEffect(() => { load(); }, []);
  const del = u => confirm(`Delete ${u.displayName} and all their posts?`) && run(async () => { await api("DELETE", `/api/admin/users/${u.id}`); await load(); });
  return (
    <section className="panel">
      <h2>ADMIN · USERS</h2>
      {users.map(u => (
        <div key={u.id} className="row user">
          <Avatar u={u} size={32} />
          <span className="who"><b>{u.displayName}</b> <small>{u.email}</small></span>
          {u.id !== me.id && <button className="btn sm" onClick={() => del(u)}>Delete</button>}
        </div>
      ))}
    </section>
  );
}

export default function App() {
  const [me, setMe] = useState(undefined); // undefined = loading, null = signed out
  const [posts, setPosts] = useState([]);
  const [view, setView] = useState("feed");
  const [err, setErr] = useState("");

  const run = async fn => {
    try { setErr(""); return await fn(); } catch (e) { setErr(e.message); }
  };
  const load = () => run(async () => setPosts(await api("GET", "/api/posts")));

  useEffect(() => {
    api("GET", "/api/me").then(setMe).catch(() => setMe(null));
  }, []);
  useEffect(() => { if (me) load(); }, [me && me.id]);

  if (me === undefined) return <div className="boot">{err || "Loading…"}</div>;
  if (!me) return <Login onLogin={setMe} />;

  const replace = p => setPosts(ps => ps.map(x => (x.id === p.id ? p : x)));
  const logout = async () => { await api("POST", "/api/auth/logout"); setMe(null); setPosts([]); };

  return (
    <>
      <nav>
        <img src="/logo.jpg" alt="" />
        <b>RIZ PERSONA</b>
        <button className={view === "feed" ? "tab on" : "tab"} onClick={() => setView("feed")}>Feed</button>
        <button className={view === "avatar" ? "tab on" : "tab"} onClick={() => setView("avatar")}>Avatar</button>
        {me.role === "admin" && <button className={view === "admin" ? "tab on" : "tab"} onClick={() => setView("admin")}>Admin</button>}
        <span className="grow" />
        <Avatar u={me} size={32} />
        <button className="btn sm" onClick={logout}>Sign out</button>
      </nav>
      <main className="feed">
        {err && <p className="err">{err}</p>}
        {view === "avatar" && <AvatarPanel me={me} setMe={setMe} run={run} />}
        {view === "admin" && me.role === "admin" && <AdminPanel me={me} run={run} />}
        {view === "feed" && (
          <>
            <Composer run={run} onPosted={p => setPosts(ps => [p, ...ps])} />
            {posts.map(p => (
              <Post key={p.id} post={p} me={me} run={run} onChange={replace} onDelete={id => setPosts(ps => ps.filter(x => x.id !== id))} />
            ))}
            {!posts.length && <p className="empty">No panels yet. Drop the first one!</p>}
          </>
        )}
      </main>
    </>
  );
}
