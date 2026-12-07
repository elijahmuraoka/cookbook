"use client";

import { useEffect, useState, type CSSProperties } from "react";
import BookBrowser from "../../book";
import { ApiError, RecipeReader, request, useSystemDark } from "../../ui";
import { accentPalette } from "../../../lib/palette";
import type { SharedBook } from "../../../lib/model";

export default function GuestReader({ token }: { token: string }) {
  const [book, setBook] = useState<SharedBook & { single: boolean }>();
  const [error, setError] = useState("");
  const [id, setId] = useState<string>();
  const [checks, setChecks] = useState<Record<string, number[]>>({});
  const systemDark = useSystemDark();
  const resource = "guest/" + encodeURIComponent(token);
  useEffect(() => {
    let active = true;
    function pageChange() {
      setId(location.hash.startsWith("#book/") ? location.hash.slice(6) : undefined);
    }
    pageChange();
    window.addEventListener("hashchange", pageChange);
    void request<SharedBook & { single: boolean }>(resource).then(value => {
      if (active) setBook(value);
    }).catch(fault => {
      if (!active) return;
      setError(fault instanceof ApiError && fault.status === 404
        ? "Ask the sender for a new link." : "Refresh the page to try again.");
    });
    return () => { active = false; window.removeEventListener("hashchange", pageChange); };
  }, [resource]);
  useEffect(() => {
    if (!id || !book) return;
    document.querySelector("main")?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [id, book]);

  const settings = book?.settings;
  const dark = settings?.display === "dark" || ((settings?.display ?? "system") === "system" && systemDark);
  const palette = settings?.accentColor ? accentPalette(settings.accentColor, dark, settings.secondaryColor) : undefined;
  const mediaBase = "/api/" + resource + "/";
  const recipe = book?.single && book.recipes[0];
  return <div className="app" data-theme={settings?.theme ?? "terracotta"} data-mode={dark ? "dark" : "light"}
    style={palette as CSSProperties | undefined}>
    {recipe ? <RecipeReader content={recipe.published.content} mediaBase={mediaBase} />
      : book ? <BookBrowser book={book} id={id} checks={checks} mediaBase={mediaBase}
        rememberChecks={(key, list) => setChecks(previous => ({ ...previous, [key]: list }))}
        go={route => { location.hash = route; }} />
      : <main className="gate" aria-busy={!error}>
        <h1>{error ? "Share link unavailable" : "Opening the cookbook"}</h1>
        {error && <p className="lede">{error}</p>}
      </main>}
  </div>;
}
