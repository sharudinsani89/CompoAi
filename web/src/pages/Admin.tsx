import { useEffect, useState } from "react";
import { api, type AdminUser, type Me, type Role } from "../api";

const ROLE_LABEL: Record<Role, string> = { superadmin: "Superadmin", user: "User" };
const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Superadmin page: add, edit and remove teacher accounts and their roles. */
export function Admin({ me }: { me: Me }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = () => api.users().then((r) => setUsers(r.users), (e: Error) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function run(action: Promise<unknown>, done: string) {
    setError(null);
    setNotice(null);
    try {
      await action;
      setNotice(done);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <h1 className="text-2xl font-semibold">Users</h1>
      <p className="mt-1 text-slate-600">Add teachers, change their role, reset passwords, or remove accounts.</p>
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-red-800">{error}</p>}
      {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 px-4 py-3 text-emerald-900">{notice}</p>}

      <AddUser onAdd={(u, p, r) => run(api.addUser(u, p, r), `Added ${u.trim().toLowerCase()}.`)} />

      {!users && !error && <p className="mt-6 text-slate-500">Loading…</p>}
      <ul className="mt-6 space-y-3">
        {users?.map((u) => (
          <UserRow
            key={u.username}
            u={u}
            isMe={u.username === me.username}
            onRole={(role) => run(api.updateUser(u.username, { role }), `${u.username} is now ${ROLE_LABEL[role].toLowerCase()}.`)}
            onPassword={(password) => run(api.updateUser(u.username, { password }), `Password changed for ${u.username}.`)}
            onRemove={() =>
              window.confirm(`Remove ${u.username}? They are signed out at once. Their projects stay.`) &&
              run(api.removeUser(u.username), `Removed ${u.username}.`)
            }
          />
        ))}
      </ul>
    </>
  );
}

const input = "rounded-lg border border-slate-300 px-3 py-2 text-base focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-200";
const button = "rounded-lg px-3 py-2 font-medium ring-1 ring-slate-300 hover:bg-slate-100 disabled:opacity-60";

function RoleSelect({ value, onChange, disabled }: { value: Role; onChange: (r: Role) => void; disabled?: boolean }) {
  return (
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Role)} className={`${input} bg-white`} aria-label="Role">
      {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
        <option key={r} value={r}>{ROLE_LABEL[r]}</option>
      ))}
    </select>
  );
}

function AddUser({ onAdd }: { onAdd: (username: string, password: string, role: Role) => Promise<void> }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-6 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onAdd(username, password, role);
        setBusy(false);
        setUsername("");
        setPassword("");
        setRole("user");
      }}
    >
      <h2 className="font-semibold">Add a user</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto]">
        <input className={input} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username" aria-label="Username" autoCapitalize="none" required />
        <input
          className={input}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password (8+ characters)"
          aria-label="Password"
          autoComplete="new-password"
          minLength={8}
          required
        />
        <RoleSelect value={role} onChange={setRole} />
        <button disabled={busy} className="rounded-lg bg-blue-900 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-60">Add</button>
      </div>
    </form>
  );
}

function UserRow({
  u,
  isMe,
  onRole,
  onPassword,
  onRemove,
}: {
  u: AdminUser;
  isMe: boolean;
  onRole: (r: Role) => void;
  onPassword: (p: string) => Promise<void>;
  onRemove: () => void;
}) {
  const [resetting, setResetting] = useState(false);
  const [password, setPassword] = useState("");
  const locked = u.fixed || isMe;
  return (
    <li className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {u.username}
            {isMe && <span className="ml-2 text-sm font-normal text-slate-500">(you)</span>}
          </p>
          <p className="text-sm text-slate-600">
            {u.projects} project{u.projects === 1 ? "" : "s"} · added {date.format(new Date(u.createdAt))}
            {u.fixed && " · always superadmin (site setting)"}
          </p>
        </div>
        <RoleSelect value={u.role} onChange={onRole} disabled={locked} />
        <button className={button} onClick={() => setResetting((v) => !v)}>Reset password</button>
        <button className={`${button} text-red-800 ring-red-200 hover:bg-red-50`} onClick={onRemove} disabled={locked}>Remove</button>
      </div>
      {resetting && (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await onPassword(password);
            setPassword("");
            setResetting(false);
          }}
        >
          <input
            className={`${input} min-w-0 flex-1`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={`New password for ${u.username}`}
            aria-label={`New password for ${u.username}`}
            autoComplete="new-password"
            minLength={8}
            required
          />
          <button className="rounded-lg bg-blue-900 px-4 py-2 font-semibold text-white hover:bg-blue-800">Save</button>
        </form>
      )}
    </li>
  );
}
