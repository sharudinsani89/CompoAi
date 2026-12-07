import { FileSpreadsheet, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { api } from "../api";
import { BackLink } from "../components/Layout";
import { readRosterFile, RosterError } from "../lib/roster";

const toNames = (text: string) => {
  const seen = new Set<string>();
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((n) => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
};

/** Create or edit a class: its name, and pupils typed one per line or imported from Excel/CSV. */
export function ClassForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(!editing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const names = useMemo(() => toNames(text), [text]);

  useEffect(() => {
    if (!id) return;
    api.class(id).then(
      (d) => {
        setName(d.class?.name ?? "");
        setText(d.students.join("\n"));
        setLoaded(true);
      },
      (e: Error) => setError(e.message),
    );
  }, [id]);

  async function importFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const found = await readRosterFile(file);
      const before = new Set(names.map((n) => n.toLowerCase()));
      const added = found.filter((n) => !before.has(n.toLowerCase()));
      setText((t) => [...toNames(t), ...added].join("\n"));
      setNote(
        added.length === found.length
          ? `Added ${added.length} ${added.length === 1 ? "name" : "names"} from ${file.name}. Check them below.`
          : `Added ${added.length} new ${added.length === 1 ? "name" : "names"} from ${file.name} (${found.length - added.length} already listed).`,
      );
    } catch (e) {
      setNote(null);
      setError(e instanceof RosterError ? e.message : `Couldn't read ${file.name}. Save it as .xlsx or .csv and try again.`);
    }
  }

  async function save() {
    if (!name.trim()) return setError("Enter a class name.");
    setSaving(true);
    setError(null);
    try {
      if (id) {
        await api.updateClass(id, { name, students: names });
        navigate(`/classes/${id}`, { replace: true });
      } else {
        const cls = await api.createClass(name, names);
        // Started from New marking: go back there with the new class chosen.
        navigate(params.get("next") === "new" ? `/new?class=${cls.id}` : `/classes/${cls.id}`, { replace: true });
      }
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  async function remove() {
    if (!id || !window.confirm(`Delete the class "${name}"? Its projects are kept and move to Others.`)) return;
    try {
      await api.deleteClass(id);
      navigate("/", { replace: true });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <form
      className="mx-auto max-w-2xl"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <BackLink to={id ? `/classes/${id}` : "/"}>{id ? "Class" : "Classes"}</BackLink>
        <button type="submit" disabled={saving || !loaded} className="btn btn-ghost btn-sm text-[1.0625rem]">
          {saving ? "Saving…" : editing ? "Done" : "Save"}
        </button>
      </div>
      <h1 className="title-large mt-2">{editing ? "Edit class" : "New class"}</h1>

      <section className="mt-6">
        <label htmlFor="class-name" className="list-header block">Class name</label>
        <div className="list-group">
          <input
            id="class-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. 5 Kindness 2026"
            maxLength={80}
            autoFocus={!editing}
            disabled={!loaded}
            className="min-h-12 w-full bg-transparent px-4 text-base placeholder:text-slate-500 focus:outline-none"
          />
        </div>
      </section>

      <section className="mt-8">
        <div className="flex items-end justify-between gap-3">
          <label htmlFor="pupils" className="list-header block">Pupils</label>
          <span className="list-header num normal-case">{names.length} {names.length === 1 ? "name" : "names"}</span>
        </div>
        <div className="list-group">
          <textarea
            id="pupils"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Type one name per line, then press Enter for the next:\nAlishah Naurah\nGenevieve Tan\nCyllee Ho"}
            rows={12}
            disabled={!loaded}
            className="block min-h-48 w-full resize-y bg-transparent px-4 py-3 text-base leading-7 placeholder:text-slate-500 focus:outline-none"
            aria-describedby="pupils-help"
          />
          <button type="button" onClick={() => fileInput.current?.click()} className="list-row font-medium text-brand-800" disabled={!loaded}>
            <FileSpreadsheet className="h-5 w-5" aria-hidden />
            Import from Excel or CSV…
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain"
          aria-label="Choose an Excel or CSV file of pupils' names"
          onChange={(e) => {
            void importFile(e.currentTarget.files?.[0]);
            e.currentTarget.value = "";
          }}
        />
        <p id="pupils-help" className="list-footer">
          One pupil per line. From Excel, we read the first sheet: the column headed "Name" (or First and Last name), or else the first column of names.
        </p>
        {note && <p role="status" className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{note}</p>}
      </section>

      {error && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-red-800">{error}</p>}

      <button type="submit" disabled={saving || !loaded} className="btn btn-primary mt-8 w-full">
        {saving ? "Saving…" : editing ? "Save changes" : "Create class"}
      </button>

      {editing && (
        <div className="list-group mt-8">
          <button type="button" onClick={remove} className="list-row justify-center font-medium text-[#d70015]">
            <Trash2 className="h-4 w-4" aria-hidden />
            Delete class
          </button>
        </div>
      )}
    </form>
  );
}
