"use client";

import { useState } from "react";
import { Notice, request } from "./ui";

type Link = { url: string; expiresAt: number };

export default function ShareControls({ target, count }: { target: string; count?: number }) {
  const [link, setLink] = useState<Link | null>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function update(method = "GET") {
    setBusy(true); setError(""); setMessage("");
    try {
      const state = await request<{ share: Link | null }>("shares/" + target, method);
      setLink(state.share);
      if (method === "DELETE") setMessage("Link turned off.");
    } catch (fault) {
      setError(fault instanceof Error ? fault.message : "Try again.");
    } finally { setBusy(false); }
  }

  return <details className="share-controls" onToggle={event => {
    if (event.currentTarget.open && !busy) void update();
  }}>
    <summary>{target === "book" ? "Share book" : "Share recipe"}</summary>
    <div className="share-panel">
      <p>{link ? "Anyone with this link can read the version saved when it was created."
        : target === "book" ? `Anyone with this link can read all ${count} approved ${count === 1 ? "recipe" : "recipes"} in the book.`
          : "Anyone with this link can read this approved recipe."}</p>
      {link && <label className="field">Guest link
        <input readOnly value={link.url} onFocus={event => event.currentTarget.select()} />
      </label>}
      <div className="inline-actions">
        {link ? <>
          <button className="button" type="button" disabled={busy} onClick={async () => {
            try { await navigator.clipboard.writeText(link.url); setMessage("Link copied."); }
            catch { setMessage("Select the guest link above to copy it."); }
          }}>Copy link</button>
          <button className="text-button" type="button" disabled={busy} onClick={() => update("DELETE")}>Turn off link</button>
        </> : <button className="button" type="button" disabled={busy} onClick={() => update("POST")}>
          {busy ? "Working…" : "Create guest link"}
        </button>}
      </div>
      <p className="quiet">{link ? "Expires " + new Date(link.expiresAt).toLocaleDateString() + "." : "Links expire after 30 days."}</p>
      <Notice>{message}</Notice><Notice error>{error}</Notice>
    </div>
  </details>;
}
