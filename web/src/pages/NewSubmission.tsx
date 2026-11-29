import { Link } from "react-router";

export function NewSubmission() {
  return (
    <>
      <Link to="/" className="text-sm font-medium text-blue-900 hover:underline">← Projects</Link>
      <h1 className="mt-2 text-2xl font-semibold">New marking</h1>
      <p className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-amber-900">
        Choosing a project and uploading the question paper and scripts arrives in the next update.
      </p>
    </>
  );
}
