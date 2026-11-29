import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Me } from "./api";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";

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
          Can't reach CompoAI. Check your connection and{" "}
          <button className="text-blue-900 underline" onClick={refresh}>try again</button>.
        </p>
      );
    case "signedOut":
      return <Login onSignedIn={refresh} />;
    case "signedIn":
      return <Home me={state.me} onLogout={logout} />;
  }
}
