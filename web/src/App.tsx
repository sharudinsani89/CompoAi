import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { api, ApiError, type Me } from "./api";
import { Layout } from "./components/Layout";
import { Admin } from "./pages/Admin";
import { ClassDetail } from "./pages/ClassDetail";
import { ClassForm } from "./pages/ClassForm";
import { Classes } from "./pages/Classes";
import { Login } from "./pages/Login";
import { NewSubmission } from "./pages/NewSubmission";
import { ProjectDetail } from "./pages/ProjectDetail";
import { PupilDetail } from "./pages/PupilDetail";
import { ScriptReport } from "./pages/ScriptReport";
import { StudentComments } from "./pages/StudentComments";

type State = { status: "loading" } | { status: "signedOut" } | { status: "signedIn"; me: Me } | { status: "error" };

export function App() {
  const [state, setState] = useState<State>({ status: "loading" });

  const refresh = useCallback(() => {
    api
      .me()
      .then((me) => setState({ status: "signedIn", me }))
      .catch((err) => setState({ status: err instanceof ApiError && err.status === 401 ? "signedOut" : "error" }));
  }, []);

  useEffect(refresh, [refresh]);

  // Any 401 from the API (e.g. session expired) returns the teacher to the login page.
  useEffect(() => {
    const onSignedOut = () => setState({ status: "signedOut" });
    window.addEventListener("compoai:signed-out", onSignedOut);
    return () => window.removeEventListener("compoai:signed-out", onSignedOut);
  }, []);

  async function logout() {
    await api.logout().catch(() => {});
    setState({ status: "signedOut" });
  }

  switch (state.status) {
    case "loading":
      return <p className="p-8 text-slate-500">Loading…</p>;
    case "error":
      return (
        <p className="p-8 text-slate-700">
          Can't reach MarkingPod. Check your connection and{" "}
          <button className="text-brand-900 underline" onClick={refresh}>try again</button>.
        </p>
      );
    case "signedOut":
      return <Login onSignedIn={refresh} />;
    case "signedIn":
      return (
        <BrowserRouter>
          <Routes>
            <Route element={<Layout me={state.me} onLogout={logout} />}>
              <Route index element={<Classes />} />
              <Route path="classes/new" element={<ClassForm />} />
              <Route path="classes/:id" element={<ClassDetail />} />
              <Route path="classes/:id/edit" element={<ClassForm />} />
              <Route path="classes/:id/pupils/:name" element={<PupilDetail />} />
              <Route path="new" element={<NewSubmission />} />
              <Route path="projects/:id" element={<ProjectDetail />} />
              <Route path="scripts/:id" element={<ScriptReport />} />
              <Route path="projects/:id/comments" element={<StudentComments />} />
              {state.me.role === "superadmin" && <Route path="admin" element={<Admin me={state.me} />} />}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      );
  }
}
