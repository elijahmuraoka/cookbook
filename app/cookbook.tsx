"use client";

import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type FormEvent } from "react";
import { idSchema, missingForApproval, readerContent, type Display, type Published, type Theme } from "../lib/model";
import { accentPalette, normalizeAccent } from "../lib/palette";
import BookBrowser from "./book";
import AppearancePreview from "./appearance-preview";
import "./appearance-preview.css";
import Editor from "./editor";
import { CookingSettings, RecipeJournal } from "./journal";
import ShareControls from "./share-controls";
import { ApiError, Notice, PhotoSession, RecipeGrid, RecipeReader, request, useSystemDark, type BookView, type OwnerRecipe } from "./ui";

const themes: { value: Theme; label: string }[] = [
  { value: "terracotta", label: "Tomato" },
  { value: "olive", label: "Garden green" },
  { value: "blueberry", label: "Ink blue" },
];

function Welcome({ unlock, expired }: { unlock: () => Promise<void>; expired: boolean }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function login(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try { await request("session", "POST", { key }); await unlock(); }
    catch (fault) { setError(fault instanceof Error ? fault.message : "Couldn’t sign in."); }
    finally { setBusy(false); }
  }
  return <main className="gate">
    <h1>{expired ? "Sign in again" : "The Family Cookbook"}</h1>
    <p className="lede">{expired ? "Sign in to pick up where you left off."
      : "Enter your cookbook key."}</p>
    <form onSubmit={login}>
      <label className="field">Cookbook key
        <input type="password" required maxLength={160} autoComplete="current-password" value={key} onChange={e => setKey(e.target.value)} />
      </label>
      <Notice error>{error}</Notice>
      <button className="button" disabled={busy} type="submit">{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  </main>;
}

function Settings({ book, update, onExpired, go, onSignOut, systemDark }: {
  book: BookView; update: (patch: Partial<BookView>) => void; onExpired: () => void; go: (route: string) => void;
  onSignOut: () => void; systemDark: boolean;
}) {
  const [name, setName] = useState(book.settings.name);
  const [theme, setTheme] = useState<Theme | "custom">(book.settings.accentColor ? "custom" : book.settings.theme);
  const [accent, setAccent] = useState(book.settings.accentColor ?? "#a33728");
  const [accentText, setAccentText] = useState(accent);
  const [secondary, setSecondary] = useState(book.settings.secondaryColor ?? "");
  const secondaryField = useRef<HTMLInputElement>(null);
  const accentField = useRef<HTMLInputElement>(null);
  const previewSheet = useRef<HTMLElement>(null);
  const [display, setDisplay] = useState<Display>(book.settings.display ?? "system");
  const dark = display === "dark" || (display === "system" && systemDark);
  const custom = theme === "custom";
  const baseTheme = custom ? book.settings.theme : theme;
  const secondaryColor = normalizeAccent(secondary);
  const customPalette = accentPalette(accent, dark, secondaryColor);
  const palette = custom ? customPalette : undefined;
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [appearanceError, setAppearanceError] = useState("");
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  function fail(error: unknown) {
    if (error instanceof ApiError && error.status === 401) onExpired();
    setError(error instanceof Error ? error.message : "Try again.");
  }
  function changeAccent(value: string) {
    setAccentText(value);
    const normalized = normalizeAccent(value);
    if (normalized) setAccent(normalized);
    setAppearanceError(""); setMessage("");
  }

  // Browser tab navigation can focus controls hidden beneath the pinned phone preview.
  function revealAppearanceControl(event: FocusEvent<HTMLFormElement>) {
    const control = event.target;
    const preview = previewSheet.current;
    if (!preview?.hasAttribute("data-pin")) return;
    requestAnimationFrame(() => {
      if (document.activeElement !== control) return;
      const sheet = preview.getBoundingClientRect();
      const field = (control.closest("label") ?? control).getBoundingClientRect();
      const overlaps = sheet.left < field.right && sheet.right > field.left && sheet.top < field.bottom && sheet.bottom > field.top;
      if (overlaps) {
        window.scrollBy({ top: field.top - sheet.bottom - 10, behavior: "instant" });
      }
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setAppearanceError(""); setMessage("");
    if (!name.trim()) { setAppearanceError("Enter a cookbook name."); return; }
    const accentColor = custom ? normalizeAccent(accentText) : undefined;
    if (custom && !accentColor) {
      setAppearanceError("Enter a hex color, such as #325F8A.");
      accentField.current?.focus();
      return;
    }
    if (custom && secondary.trim() && !secondaryColor) {
      setAppearanceError("Enter a hex color for the second color, or leave it blank.");
      secondaryField.current?.focus();
      return;
    }
    setBusy(true); setError("");
    try {
      const { settings } = await request<{ settings: BookView["settings"] }>("settings", "PUT",
        { name, theme: baseTheme, accentColor, secondaryColor: custom ? secondaryColor : undefined, display });
      if (accentColor) setAccentText(accentColor);
      if (custom && secondaryColor) setSecondary(secondaryColor);
      update({ settings, started: true });
      if (!book.started) go("#library");
      else setMessage("Cookbook appearance saved.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onExpired();
      setAppearanceError(error instanceof Error ? error.message : "Couldn’t save the appearance.");
    } finally { setBusy(false); }
  }
  async function pair() {
    setBusy(true); setError(""); setCopyStatus("");
    try {
      const result = await request<{ token: string }>("agent/pair", "POST");
      setToken(result.token); update({ agentPaired: true });
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }
  async function revoke() {
    setBusy(true); setError("");
    try {
      await request("agent/pair", "DELETE");
      setToken(""); update({ agentPaired: false }); setCopyStatus("Draft token revoked.");
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }
  return <main tabIndex={-1} className="shell workspace settings">
    <div className="page-lead"><h1>{book.started ? "Settings" : "Set up your cookbook"}</h1></div>
    {book.started && <nav className="settings-jump" aria-label="Settings sections">
      {[["appearance-title", "Appearance"], ["taste-title", "Cooking preferences"], ["cooking-pair-title", "Cooking agent"]].map(([id, label]) =>
        <button type="button" key={id} className="text-button" onClick={() => {
          const heading = document.getElementById(id);
          heading?.focus({ preventScroll: true });
          heading?.scrollIntoView({ block: "start" });
        }}>{label}</button>)}
    </nav>}
    <section className="settings-appearance" aria-labelledby="appearance-title">
    <h2 id="appearance-title" tabIndex={-1}>Appearance</h2>
    <div className="settings-layout">
      <form onSubmit={save} onFocus={revealAppearanceControl} className="appearance">
        <label className="field">Cookbook name<input value={name} required disabled={busy} maxLength={64} onChange={e => { setName(e.target.value); setMessage(""); }} /></label>
        <fieldset disabled={busy}><legend>Display</legend>
          <div className="display-options">
            {(["system", "light", "dark"] as const).map(option => <label key={option}>
              <input type="radio" name="display" value={option} checked={display === option}
                onChange={() => { setDisplay(option); setMessage(""); }} />
              {option === "system" ? "System" : option === "light" ? "Light" : "Dark"}
            </label>)}
          </div>
        </fieldset>
        <fieldset disabled={busy}><legend>Color theme</legend>
          <div className="palette-options">{themes.map(option => <label key={option.value} className="theme-row">
            <input type="radio" name="theme" checked={theme === option.value} value={option.value} onChange={() => { setTheme(option.value); setAppearanceError(""); setMessage(""); }} />
            <span>{option.label}</span><span className="theme-swatch" data-theme={option.value} data-mode={dark ? "dark" : "light"} aria-hidden="true" />
          </label>)}
          <label className="theme-row">
            <input type="radio" name="theme" value="custom" checked={custom}
              onChange={() => { setTheme("custom"); setAppearanceError(""); setMessage(""); }} />
            <span>Custom</span><span className="theme-swatch custom-swatch" aria-hidden="true" style={customPalette as CSSProperties} />
          </label></div>
          {custom && <div className="accent-controls">
            <label className="field accent-picker">
              <span>Accent color</span>
              <input type="color" value={accent} onChange={event => changeAccent(event.target.value)} />
            </label>
            <label className="field">
              <span>Hex color</span>
              <input ref={accentField} value={accentText} onChange={event => changeAccent(event.target.value)}
                aria-invalid={!!appearanceError && !normalizeAccent(accentText)} spellCheck={false}
                autoComplete="off" autoCapitalize="off" maxLength={12} />
            </label>
            {palette?.["--accent"] !== accent && <p className="quiet">{dark
              ? "The accent is adjusted for readable text and buttons."
              : "Light shades are deepened for readable text and buttons."}</p>}
            <label className="field accent-picker">
              <span>Second color</span>
              <input type="color" value={secondaryColor ?? accent} onChange={event => {
                setSecondary(event.target.value); setAppearanceError(""); setMessage("");
              }} />
            </label>
            <label className="field">
              <span>Second hex color</span>
              <input ref={secondaryField} value={secondary} placeholder="Same as accent" spellCheck={false}
                autoComplete="off" autoCapitalize="off" maxLength={12}
                onChange={event => { setSecondary(event.target.value); setAppearanceError(""); setMessage(""); }} />
            </label>
          </div>}
        </fieldset>
        <button className="button" type="submit" disabled={busy}>{book.started ? "Save appearance" : "Open my cookbook"}</button>
        <Notice>{message}</Notice>
        <Notice error>{appearanceError}</Notice>
      </form>
      <AppearancePreview sheet={previewSheet} recipes={book.recipes} name={name} theme={baseTheme} dark={dark} palette={palette as CSSProperties | undefined} />
    </div>
    </section>
    {book.started && <CookingSettings book={book} update={update} onExpired={onExpired} />}
    {book.started && <section className="agent-settings" aria-labelledby="agent-heading">
      <h2 id="agent-heading">Draft-only capture</h2>
      <p className="lede">Use a draft token for an agent that only needs to send recipes and original cards.</p>
      {book.agentPaired ? <div className="inline-actions">
        <button className="button secondary" disabled={busy} onClick={pair}>Replace draft token</button>
        <button className="text-button" disabled={busy} onClick={revoke}>Revoke access</button>
      </div> : <button className="button secondary" disabled={busy} onClick={pair}>Pair an agent</button>}
      {token && <div className="agent-token">
        <label className="field">Draft token<input readOnly value={token} onFocus={event => event.currentTarget.select()} /></label>
        <p className="quiet">Copy it now and store it in the agent’s secrets. The agent also needs approved Vercel automation access to this private site.</p>
        <button className="text-button" onClick={async () => {
          try { await navigator.clipboard.writeText(token); setCopyStatus("Draft token copied."); }
          catch { setCopyStatus("Select and copy the draft token from the field above."); }
        }}>Copy draft token</button>
        <details><summary>Agent capture instructions</summary><p>POST a multipart request to <code>/api/agent/capture</code> with the token as a bearer credential.</p>
          <p>Include a <code>recipe</code> JSON field with a stable UUID <code>requestId</code>, a title, and any confirmed ingredients, method, credit, and review notes. Attach the original as <code>sourcePhoto</code>. Open the returned editor path to review.</p>
        </details>
      </div>}
      <Notice>{copyStatus}</Notice>
    </section>}
    <Notice error>{error}</Notice>
    {book.started && <div className="settings-signout"><button className="text-button" onClick={onSignOut}>Sign out</button></div>}
  </main>;
}

function Preview({ recipe, onApproved, onRefresh, onExpired, go }: {
  recipe: OwnerRecipe; onApproved: (published: Published) => void; onRefresh: (recipe: OwnerRecipe) => void;
  onExpired: () => void; go: (hash: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const content = readerContent(recipe.draft);
  const missing = missingForApproval(content);
  async function refreshPreview() {
    setBusy(true); setError("");
    try {
      const latest = (await request<BookView>("book")).recipes.find(item => item.id === recipe.id);
      if (!latest) { go("#library"); return; }
      onRefresh(latest);
      setStale(false);
    } catch (fault) {
      if (fault instanceof ApiError && fault.status === 401) onExpired();
      setError(fault instanceof Error ? fault.message : "Couldn’t open the latest draft.");
    } finally { setBusy(false); }
  }
  async function approveVersion() {
    setBusy(true); setError("");
    try {
      const result = await request<Published>("recipes/" + recipe.id + "/approve", "POST", { expectedRevision: recipe.revision });
      onApproved(result); go("#read/" + recipe.id);
    } catch (fault) {
      if (fault instanceof ApiError && fault.status === 401) onExpired();
      if (fault instanceof ApiError && fault.status === 409) setStale(true);
      setError(fault instanceof Error ? fault.message : "Couldn’t approve this version.");
    } finally { setBusy(false); }
  }
  return <RecipeReader content={content} backHref={"#edit/" + recipe.id} backLabel="Back to editing" preview
    approval={<>
      <div className="approval">
        <div><strong>Reader preview</strong>
          {missing.length > 0 ? <p className="quiet">Add {new Intl.ListFormat("en").format(missing)} before approving.</p>
            : <p className="quiet">Approve this draft to show it in your private reader.</p>}</div>
        {stale ? <button className="button secondary" disabled={busy} onClick={refreshPreview}>{busy ? "Opening…" : "Open latest preview"}</button>
          : <button className="button" disabled={busy || !!missing.length} onClick={approveVersion}>{busy ? "Approving…" : "Approve this version"}</button>}
      </div>
      <Notice error>{error}</Notice>
    </>} />;
}

function journalTarget(route: string) {
  const [view, id, section, cook] = route.split("/");
  if (view === "#settings" && id === "review" && section) return "review-" + section;
  if (view === "#edit" && section === "cook" && cook) return "cook-" + cook;
}

export default function Cookbook() {
  const [book, setBook] = useState<BookView | null>(null);
  const [auth, setAuth] = useState<"loading" | "signin" | "owner">("loading");
  const [error, setError] = useState("");
  const [route, setRoute] = useState("#library");
  const [expired, setExpired] = useState(false);
  const [photoSession, setPhotoSession] = useState(0);
  const [routeLoading, setRouteLoading] = useState(false);
  const [search, setSearch] = useState({ library: "", reader: "" });
  const [checks, setChecks] = useState<Record<string, number[]>>({});
  const systemDark = useSystemDark();
  const bookRef = useRef(book);
  const routeRef = useRef("#library");
  const recipeDirty = useRef(false);
  const cookDirty = useRef(false);
  const routeRead = useRef(0);
  const pageFocus = useRef(false);
  const signingOut = useRef(false);

  useEffect(() => { bookRef.current = book; }, [book]);

  function hasUnsavedChanges() { return recipeDirty.current || cookDirty.current; }

  useEffect(() => {
    routeRef.current = location.hash || "#library";
    pageFocus.current = !!journalTarget(routeRef.current);
    setRoute(routeRef.current);
    function hashChange() {
      const next = location.hash || "#library";
      if (next === routeRef.current) return;
      if (hasUnsavedChanges() && !window.confirm("Leave this page and discard unsaved changes?")) {
        history.replaceState(null, "", routeRef.current);
        return;
      }
      recipeDirty.current = false;
      cookDirty.current = false;
      routeRef.current = next;
      pageFocus.current = true;
      setRoute(next);
      setError("");
      if (bookRef.current) ++routeRead.current;
      const [view, id] = next.slice(1).split("/");
      const cached = bookRef.current?.recipes.find(recipe => recipe.id === id);
      const missingRecipe = ["edit", "resume", "read", "preview", "book", "cook"].includes(view) && idSchema.safeParse(id).success
        && (!cached || (view === "read" && !cached.published));
      setRouteLoading(Boolean(bookRef.current && missingRecipe));
      if (bookRef.current && (missingRecipe || view === "library" || view === "reader" || (view === "book" && !id))) void refreshBook();
    }
    function onFocus() {
      if (bookRef.current && !hasUnsavedChanges() && ["#library", "#reader"].includes(routeRef.current)) void refreshBook();
    }
    function unload(event: BeforeUnloadEvent) {
      if (!hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("hashchange", hashChange);
    window.addEventListener("focus", onFocus);
    window.addEventListener("beforeunload", unload);
    void check();
    return () => {
      ++routeRead.current;
      window.removeEventListener("hashchange", hashChange);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("beforeunload", unload);
    };
  }, []);

  useEffect(() => {
    if (!pageFocus.current || auth !== "owner" || routeLoading) return;
    pageFocus.current = false;
    const target = journalTarget(route);
    const entry = target && document.getElementById(target);
    if (entry) {
      entry.focus({ preventScroll: true });
      entry.scrollIntoView({ block: "center" });
      return;
    }
    document.querySelector<HTMLElement>("#main-content main")?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [route, auth, routeLoading]);

  async function refreshBook() {
    const reading = ++routeRead.current;
    try {
      const current = await request<BookView>("book");
      if (routeRead.current === reading) { setBook(current); setError(""); }
    } catch (fault) {
      if (routeRead.current !== reading) return;
      if (fault instanceof ApiError && fault.status === 401) expiredSession();
      else setError("Couldn’t refresh the cookbook. Try again.");
    } finally {
      if (routeRead.current === reading) setRouteLoading(false);
    }
  }

  async function check() {
    const reading = ++routeRead.current;
    setError(""); setAuth("loading");
    try {
      const current = await request<BookView>("book");
      if (routeRead.current === reading) { setBook(current); setAuth("owner"); }
    } catch (fault) {
      if (routeRead.current !== reading) return;
      if (fault instanceof ApiError && fault.status === 401) setAuth("signin");
      else setError(fault instanceof Error ? fault.message : "Couldn’t open the cookbook.");
    }
  }

  const go = (hash: string) => { location.hash = hash; };
  function expiredSession() { setExpired(true); setAuth("signin"); }
  async function unlock() {
    const current = await request<BookView>("book");
    ++routeRead.current;
    setBook(current);
    setError(""); setRouteLoading(false);
    setAuth("owner"); setExpired(false);
    setPhotoSession(current => current + 1);
  }
  async function signOut() {
    if (signingOut.current || (hasUnsavedChanges() && !window.confirm("Sign out and discard unsaved edits?"))) return;
    signingOut.current = true;
    ++routeRead.current;
    try {
      await request("session", "DELETE");
      ++routeRead.current;
      recipeDirty.current = false;
      cookDirty.current = false;
      bookRef.current = null;
      setBook(null); setAuth("signin"); setError(""); setExpired(false);
      setSearch({ library: "", reader: "" }); setChecks({});
      go("#library");
    } catch (fault) { setError(fault instanceof Error ? fault.message : "Couldn’t sign out."); }
    finally { signingOut.current = false; }
  }
  function updateBook(change: (current: BookView) => BookView) {
    ++routeRead.current;
    setBook(current => current && change(current));
  }
  function setSaved(recipe: OwnerRecipe) {
    updateBook(current => ({ ...current, recipes: current.recipes.some(item => item.id === recipe.id)
      ? current.recipes.map(item => item.id === recipe.id ? recipe : item)
      : [recipe, ...current.recipes] }));
  }

  const [view, id] = route.slice(1).split("/");
  const selected = book?.recipes.find(item => item.id === id);
  const readerActive = view === "reader" || view === "read" || view === "book" || view === "cook";
  const settingsActive = view === "settings" || !book?.started;
  const indexKey = readerActive ? "reader" : "library";
  const readerKey = id + ":" + (view === "cook" ? selected?.revision : selected?.published?.revision);
  const unavailable = (view === "read" && !selected?.published)
    || (view === "book" && !!id && !selected?.published && !(selected?.draft.ingredients.length && selected.draft.method.length))
    || (["edit", "resume", "preview", "cook"].includes(view) && !selected)
    || (view === "new" && !idSchema.safeParse(id).success);

  const approvedCount = book?.recipes.filter(recipe => recipe.published).length ?? 0;
  const themeSettings = book?.settings;
  const dark = themeSettings?.display === "dark" || ((themeSettings?.display ?? "system") === "system" && systemDark);
  const bookPalette = themeSettings?.accentColor
    ? accentPalette(themeSettings.accentColor, dark, themeSettings.secondaryColor) : undefined;
  const journal = book && selected && <RecipeJournal key={selected.id} recipeId={selected.id} cooks={book.cooks ?? []}
    pending={book.pendingObservations}
    recipeRevision={view === "read" && selected.published ? selected.published.revision : selected.revision}
    onExpired={expiredSession} onDirty={value => { cookDirty.current = value; }}
    refreshCook={({ feedback, ...cook }) => updateBook(current => {
      const other = current.cooks?.find(item => item.id === cook.id);
      if (other && other.revision > cook.revision) return current;
      const next = { ...current, cooks: [...(current.cooks ?? []).filter(item => item.id !== cook.id), cook] };
      // The agent may have added a note while this form was open.
      if (feedback) {
        for (const key of ["observations", "pendingObservations"] as const) {
          next[key] = [...(current[key] ?? []).filter(item => item.cookId !== cook.id), ...feedback[key]];
        }
      }
      return next;
    })} />;
  function rememberChecks(key: string, list: number[]) {
    setChecks(current => ({ ...current, [key]: list }));
  }
  return <PhotoSession.Provider value={photoSession}><div className="app" data-theme={themeSettings?.theme ?? "terracotta"}
    data-mode={dark ? "dark" : "light"} style={bookPalette as CSSProperties | undefined}>
    {auth === "loading" && <main className="gate" aria-busy={!error}>
      <h1>{error ? "Cookbook unavailable" : "Opening your cookbook"}</h1>
      <Notice error>{error}</Notice>
      {error && <button className="button" onClick={check}>Try again</button>}
    </main>}
    {auth === "signin" && <Welcome unlock={unlock} expired={expired} />}
    {book && <div hidden={auth !== "owner"}>
      <a className="skip" href="#main-content" onClick={event => {
        event.preventDefault();
        document.querySelector<HTMLElement>("#main-content main")?.focus();
      }}>Skip to content</a>
      <header className="site-header">
        <div className="header-inner">
          <a className="wordmark" href="#library">{book.settings.name}</a>
          {book.started && <nav aria-label="Cookbook navigation">
            <a href="#library" aria-current={!readerActive && !settingsActive ? "page" : undefined}>My recipes</a>
            <a href="#reader" aria-current={readerActive && view !== "book" ? "page" : undefined}>Reader view</a>
            <a href="#book" aria-current={view === "book" ? "page" : undefined}>Book</a>
            <a href="#settings" aria-current={settingsActive ? "page" : undefined}>Settings</a>
          </nav>}
          {!book.started && <button type="button" className="text-button signout" onClick={signOut}>Sign out</button>}
        </div>
      </header>
      <div id="main-content">
        {error && <div className="shell route-error"><Notice error>{error}</Notice>
          {error.startsWith("Couldn’t refresh") && <button className="text-button" onClick={refreshBook}>Retry</button>}</div>}
        {settingsActive ? <Settings key={String(book.started)} book={book}
          update={patch => updateBook(current => ({ ...current, ...patch }))} onExpired={expiredSession} go={go} onSignOut={signOut} systemDark={systemDark} />
          : routeLoading && unavailable ? <main tabIndex={-1} className="shell workspace route-state" aria-busy="true"><h1>Opening recipe</h1></main>
          : unavailable ? <main tabIndex={-1} className="shell workspace route-state"><h1>Recipe unavailable</h1>
            <a className="back" href={view === "book" ? "#book" : readerActive ? "#reader" : "#library"}>
              ← {view === "book" ? "Book contents" : readerActive ? "Reader view" : "My recipes"}
            </a></main>
          : view === "new" || ((view === "edit" || view === "resume") && selected) ? <Editor key={view + ":" + id} resume={view !== "edit"} recipe={selected} id={id} onSaved={setSaved} journal={journal}
              onDirty={value => { recipeDirty.current = value; }} onExpired={expiredSession} go={go} />
          : view === "preview" && selected ? <Preview key={selected.id + ":" + selected.revision} recipe={selected} onRefresh={setSaved}
              onApproved={published => setSaved({ ...selected, published })} onExpired={expiredSession} go={go} />
          : view === "cook" && selected ? <RecipeReader key={"cook:" + id} content={readerContent(selected.draft)}
              backHref="#library" backLabel="My recipes" actionHref={"#edit/" + id} savedChecks={checks[readerKey] ?? []}
              journal={journal} onChecked={checked => rememberChecks(readerKey, checked)} />
          : view === "read" && selected?.published ? <RecipeReader key={"read:" + id} content={selected.published.content}
              backHref="#reader" backLabel="Reader view" actionHref={"#edit/" + id} savedChecks={checks[readerKey] ?? []}
              share={book.sharingEnabled ? <ShareControls key={id} target={id} /> : undefined}
              journal={journal} onChecked={checked => rememberChecks(readerKey, checked)} />
          : view === "book" ? <BookBrowser book={book} id={id} checks={checks} rememberChecks={rememberChecks} go={go}
              share={book.sharingEnabled && approvedCount > 0 ? <ShareControls target="book" count={approvedCount} /> : undefined} />
          : <RecipeGrid key={indexKey} book={book} reader={readerActive} search={search[indexKey]}
              share={readerActive && book.sharingEnabled && approvedCount > 0
                ? <ShareControls target="book" count={approvedCount} /> : undefined}
              setSearch={value => setSearch(current => ({ ...current, [indexKey]: value }))} />}
      </div>
      <footer className="shell site-footer">Private cookbook</footer>
    </div>}
  </div></PhotoSession.Provider>;
}
