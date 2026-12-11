"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Cook } from "../lib/journal";
import { recipeMatcher, mediaId, type Book, type Media, type ReaderContent, type Recipe } from "../lib/model";
import type { Choice, ConflictingField } from "../lib/reconcile";

export type OwnerRecipe = Omit<Recipe, "captureSignature"> & { fromAgent: boolean };
export type BookView = Pick<Book, "settings" | "started" | "cooks" | "taste" | "observations" | "pendingObservations"> & { recipes: OwnerRecipe[]; agentPaired: boolean; cookingAgentPaired?: boolean; sharingEnabled?: boolean };

export function useSystemDark() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDark(preference.matches);
    update();
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  return dark;
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export async function request<T>(path: string, method = "GET", payload?: unknown, cancel?: AbortSignal): Promise<T> {
  const upload = payload instanceof FormData;
  let response: Response;
  const timeout = AbortSignal.timeout(upload ? 35_000 : 20_000);
  const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;
  try {
    response = await fetch("/api/" + path, {
      method, signal, cache: "no-store",
      headers: payload && !upload ? { "Content-Type": "application/json" } : undefined,
      body: upload ? payload : payload ? JSON.stringify(payload) : undefined,
    });
  } catch {
    if (cancel?.aborted) throw new ApiError(0, "Upload cancelled. Your draft edits are still here.");
    if (timeout.aborted) throw new ApiError(0, "The request timed out. Your edits are still here. Try again.");
    throw new ApiError(0, "Connection lost. Your edits are still here. Try again when you’re back online.");
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new ApiError(response.status,
    result?.error ?? "The connection didn’t finish. Try again.");
  return result as T;
}

export function Notice({ children, error = false }: { children?: React.ReactNode; error?: boolean }) {
  return <p className={"notice" + (error ? " error" : "")} role={error ? "alert" : "status"}>{children}</p>;
}

export const PhotoSession = createContext(0);

export function Photo({ photo, className = "", eager = false, decorative = false, mediaBase = "/api/media/" }: {
  photo: Media; className?: string; eager?: boolean; decorative?: boolean; mediaBase?: string;
}) {
  const session = useContext(PhotoSession);
  const [failed, setFailed] = useState<{ id: string; session: number }>();
  const alt = decorative ? "" : photo.alt;
  if (failed?.id === photo.id && failed.session === session) return <div className={"photo-unavailable " + className} role="img" aria-label={alt || "Photo unavailable"}>
    <span aria-hidden="true">Photo unavailable</span>
  </div>;
  return <img key={session} className={className} src={mediaBase + photo.id} alt={alt}
    onError={() => setFailed({ id: photo.id, session })} loading={eager ? "eager" : "lazy"} decoding="async" />;
}

function ConflictValue({ value }: { value: unknown }) {
  if (typeof value === "string" && mediaId.safeParse(value).success) return <Photo photo={{ id: value, alt: "Cover photo" }} />;
  if (typeof value === "string") return <p>{value || "Blank"}</p>;
  if (typeof value === "number") return <p>{value}</p>;
  if (!value) return <p>None</p>;
  const entries = Array.isArray(value) ? value : [value];
  if (!entries.length) return <p>None</p>;
  return <div className="conflict-values">{entries.map((entry, index) => typeof entry === "string"
    ? <p key={index}>{entry}</p> : <figure key={index}>
      <Photo photo={entry as Media} decorative />
      <figcaption>{(entry as Media).alt || "No caption"}</figcaption>
    </figure>)}</div>;
}

export function ConflictChoices({ conflicts, choices, choose }: {
  conflicts: ConflictingField[]; choices: Record<string, Choice>; choose: (field: string, choice: Choice) => void;
}) {
  return conflicts.map(field => <fieldset key={field.label} className="conflict-field">
    <legend>{field.label}</legend>
    <div className="conflict-options">
      {(["mine", "saved"] as const).map(choice => <label key={choice}>
        <input type="radio" name={"merge-" + field.label} checked={choices[field.label] === choice}
          onChange={() => choose(field.label, choice)} />
        <span>{choice === "mine" ? "My changes" : "Saved version"}</span>
        <ConflictValue value={field[choice]} />
      </label>)}
    </div>
  </fieldset>);
}

export function coverOf(content: ReaderContent) {
  return content.photos.find(photo => photo.id === content.cover);
}

type Entry = { recipe: OwnerRecipe; content: ReaderContent; photo: Media | undefined };
type PhotoMatch = {
  media: Media;
  caption: string;
  kind: string;
  title: string;
  recipeId: string;
};

function RecipeTile({ entry: { recipe, content, photo }, reader, eager = false }: {
  entry: Entry; reader: boolean; eager?: boolean;
}) {
  const state = recipe.published ? recipe.published.revision === recipe.revision ? "Approved" : "Private edits" : "Draft";
  return <article className={"recipe-tile" + (photo ? " with-photo" : "")}>
    <a href={(reader ? "#read/" : "#resume/") + recipe.id} aria-label={content.title}>
      {photo && <Photo className="tile-photo" photo={photo} eager={eager} decorative />}
      <div className="tile-text">
        <h2>{content.title}</h2>
        {reader ? (content.duration || content.yield) && <p className="recipe-meta">{[content.duration, content.yield].filter(Boolean).join(" · ")}</p>
          : <p className="recipe-meta">{state}{recipe.fromAgent && " · From agent"}{!photo && recipe.draft.source.photo && " · Original card attached"}</p>}
        <span className="tile-arrow" aria-hidden="true">→</span>
      </div>
    </a>
  </article>;
}

function PhotoResults({ photos, reader }: { photos: PhotoMatch[]; reader: boolean }) {
  const [visible, setVisible] = useState(8);
  const [selected, setSelected] = useState<PhotoMatch>();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal();
  }, [selected]);

  return <section className="photo-results" aria-labelledby="matching-photos">
    <h2 id="matching-photos">Matching photos</h2>
    <ul className="photo-result-grid">
      {photos.slice(0, visible).map(item => <li key={item.recipeId + ":" + item.media.id}>
        <button type="button" className="photo-result" aria-label={"View photo: " + item.caption + ", " + item.title}
          onClick={() => setSelected(item)}>
          <Photo photo={item.media} decorative className="photo-result-image" />
          <span className="photo-result-caption">{item.caption}</span>
          <span className="quiet">{item.title}</span>
        </button>
      </li>)}
    </ul>
    {visible < photos.length && <button type="button" className="text-button" onClick={() => setVisible(visible + 8)}>
      Show more photos
    </button>}
    <dialog ref={dialog} className="photo-preview" aria-labelledby="photo-preview-title" onClose={() => setSelected(undefined)}>
      {selected && <>
        <div className="photo-preview-heading">
          <div>
            <h2 id="photo-preview-title">{selected.caption}</h2>
            <p className="quiet">{selected.kind} · {selected.title}</p>
          </div>
          <button type="button" className="button secondary" onClick={() => dialog.current?.close()}>Close photo</button>
        </div>
        <Photo photo={{ ...selected.media, alt: selected.caption }} className="photo-preview-image" eager />
        <div className="photo-preview-links">
          <a className="back" href={"/api/media/" + (reader ? selected.media.id : selected.media.original ?? selected.media.id)}
            target="_blank" rel="noopener noreferrer" aria-label="Open full-size photo in a new tab">Open full-size photo ↗</a>
          <a className="back" href={(reader ? "#read/" : "#resume/") + selected.recipeId} onClick={() => dialog.current?.close()}>Open recipe →</a>
        </div>
      </>}
    </dialog>
  </section>;
}

export function RecipeGrid({ book, reader, search, setSearch, share }: {
  book: BookView; reader: boolean; search: string; setSearch: (value: string) => void; share?: React.ReactNode;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const [newId] = useState(() => crypto.randomUUID());
  const entries = book.recipes.flatMap(recipe => {
    const content = reader ? recipe.published?.content : recipe.draft;
    return content ? [{ recipe, content, photo: coverOf(content) }] : [];
  });
  const query = search.trim();
  const matchesRecipe = recipeMatcher(query);
  const recipeCooks = new Map<string, Cook[]>();
  if (!reader && query) for (const cook of book.cooks ?? []) {
    const cooks = recipeCooks.get(cook.recipeId) ?? [];
    cooks.push(cook);
    recipeCooks.set(cook.recipeId, cooks);
  }
  const photoMatches: PhotoMatch[] = [];
  if (query.length >= 2) for (const { recipe, content } of entries) {
    const seen = new Set<string>();
    function match(media: Media, kind: string, ...context: string[]) {
      if (seen.has(media.id)) return;
      const details = [media.alt, kind, ...context];
      const matches = matchesRecipe(...details)
        || (!matchesRecipe(content.title) && matchesRecipe(content.title, ...details));
      if (!matches) return;
      seen.add(media.id);
      photoMatches.push({ media, kind, caption: media.alt || kind, title: content.title, recipeId: recipe.id });
    }
    for (const photo of content.photos) match(photo, "Dish photo");
    if (reader) continue;
    const source = recipe.draft.source;
    if (source.photo) match(source.photo, "Handwritten card", "original scan photo", source.credit);
    for (const photo of source.references ?? []) match(photo, "Reference photo", source.credit);
    for (const cook of recipeCooks.get(recipe.id) ?? []) for (const photo of cook.photos) {
      match(photo, "Cook photo", cook.cookedOn ?? "", cook.changes, cook.notes);
    }
  }
  const filtered = entries.filter(({ recipe, content }) => matchesRecipe(
    content.title, content.summary, content.chefNotes ?? "", content.ingredients, content.method, content.photos.map(photo => photo.alt),
    reader ? [] : [recipe.draft.source.credit, recipe.draft.source.photo?.alt ?? ""],
    reader ? [] : recipe.draft.source.references?.map(photo => photo.alt) ?? [],
    recipeCooks.get(recipe.id)?.flatMap(cook => [cook.changes, cook.notes, ...cook.photos.map(photo => photo.alt)]) ?? []));
  const withPhoto = filtered.filter(entry => entry.photo);
  const withoutPhoto = filtered.filter(entry => !entry.photo);
  const recipeCount = filtered.length + (query
    ? filtered.length === 1 ? " match" : " matches"
    : filtered.length === 1 ? " recipe" : " recipes");
  const photoCount = photoMatches.length + (photoMatches.length === 1 ? " photo" : " photos");
  const resultCount = photoMatches.length
    ? filtered.length ? recipeCount + " · " + photoCount : photoCount
    : recipeCount;

  function clearSearch() {
    setSearch("");
    searchInput.current?.focus();
  }

  return <main tabIndex={-1} className="shell recipe-index">
    <div className="index-heading">
      <h1>{reader ? "Reader view" : "My recipes"}</h1>
      <div className="index-actions">
        {!reader && <a className="button" href={"#new/" + newId}>Add a recipe <span aria-hidden="true">+</span></a>}
        <a className={reader ? "button" : "button secondary"} href="#book">Open book</a>
      </div>
    </div>
    {share}
    {(entries.length > 0 || search) && <div className="index-tools">
      <div className="search">
        <span className="search-icon" aria-hidden="true" />
        <label className="sr-only" htmlFor="recipe-search">Search recipes and photos</label>
        <input ref={searchInput} id="recipe-search" type="search" value={search} onChange={event => setSearch(event.target.value)}
          placeholder="Search recipes, ingredients, photos" />
        {search && <button type="button" className="search-clear" aria-label="Clear search" onClick={clearSearch}>×</button>}
      </div>
      <p className="quiet" role="status">{resultCount}</p>
    </div>}
    {photoMatches.length > 0 && <PhotoResults key={query} photos={photoMatches} reader={reader} />}
    {filtered.length ? <div className={"collection" + (withPhoto.length === 1 && withoutPhoto.length ? " mixed" : "")}>
      {withPhoto.length > 0 && <div className="recipe-grid">
        {withPhoto.map((entry, index) => <RecipeTile key={entry.recipe.id} entry={entry} reader={reader} eager={index < 2} />)}
      </div>}
      {withoutPhoto.length > 0 && <div className="recipe-rows">
        {withoutPhoto.map(entry => <RecipeTile key={entry.recipe.id} entry={entry} reader={reader} />)}
      </div>}
    </div> : !photoMatches.length && <section className="empty" aria-labelledby="empty-title">
      <h2 id="empty-title">{search.trim() ? "No matches" : reader ? "No reader recipes yet" : "No recipes yet"}</h2>
      <p>{search.trim() ? "Try a recipe name, ingredient, or words from a photo caption." : reader
        ? "Save a recipe, preview it, then approve the version you want to cook from."
        : "A name is enough to save your first draft."}</p>
      {!search.trim() && reader && <a href="#library" className="text-button">Go to my recipes</a>}
    </section>}
  </main>;
}

export function splitDescription(summary: string) {
  const sentences = [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(summary)];
  const firstEnd = sentences[1]?.index ?? summary.length;
  const secondEnd = sentences[2]?.index ?? summary.length;
  const preferredLength = 180;
  const end = secondEnd <= preferredLength ? secondEnd : firstEnd;
  if (end <= preferredLength) return [summary.slice(0, end).trim(), summary.slice(end).trim()];

  // Imported descriptions can have an entire paragraph in one sentence.
  // Keep the full wording available when a shorter excerpt is necessary.
  const excerpt = summary.slice(0, preferredLength).replace(/\s+\S*$/, "").trim();
  return [excerpt + "…", summary];
}

export function recipeSteps(lines: string[]) {
  const steps: { instruction: string; details: string[] }[] = [];
  const numberPrefix = /^(\d+)[.)]\s+/;
  const bulletPrefix = /^[-*•]\s+(.+)/s;
  // A paste can start with bulleted preparation, then switch to a numbered method.
  // Unmarked lines in the bulleted opening continue its preceding instruction.
  let methodStart = 0;
  if (bulletPrefix.test(lines[0] ?? "")) {
    while (methodStart < lines.length && !numberPrefix.test(lines[methodStart])) {
      const line = lines[methodStart++];
      const bullet = line.match(bulletPrefix);
      if (bullet) steps.push({ instruction: bullet[1], details: [] });
      else steps[steps.length - 1].instruction += " " + line;
    }
  }

  const numbers = lines.flatMap(line => {
    const match = line.match(numberPrefix);
    return match ? [Number(match[1])] : [];
  });
  const numbered = lines[methodStart]?.match(numberPrefix)?.[1] === "1"
    && numbers.length > 1 && numbers.every((number, index) => number === index + 1);

  for (let index = methodStart; index < lines.length; index++) {
    const line = lines[index];
    const prefix = line.match(numberPrefix);
    const instruction = prefix ? line.slice(prefix[0].length) : line;
    const bullet = line.match(bulletPrefix);
    const previous = steps.at(-1);
    // In a numbered import, a labeled main step can have unmarked detail
    // lines. Plain mixed-format instructions remain separate cooking steps.
    if (previous && (bullet || (numbered && !prefix && previous.instruction.includes(":")))) {
      previous.details.push(bullet?.[1] ?? line);
      continue;
    }
    const step = { instruction: bullet?.[1] ?? instruction, details: [] as string[] };
    steps.push(step);

    // Older imports split prep lists across plain lines. Group a short
    // run of single-action prep instructions after an explicit lead-in.
    if (!numbered && /\b(?:prep|prepare)(?: (?:the )?(?:veg|vegetables))?:$/i.test(instruction)) {
      const details: string[] = [];
      for (const line of lines.slice(index + 1, index + 6)) {
        if (!/^(?:dice|mince|chop|slice|peel|trim|grate|shred)\b[^:;.!?]{1,45}\.?$/i.test(line)
          || /\b(?:then|until|while|and)\b/i.test(line)) break;
        details.push(line);
      }
      if (details.length >= 2) {
        step.details = details;
        index += details.length;
      }
    }
  }
  return steps;
}

export function RecipeReader({ content, backHref, backLabel, preview = false, approval, actionHref, actionLabel = "Edit recipe", privateDraft, inertPaper = false, savedChecks, onChecked, pageTurns, pageHandles, mediaBase, share, journal }: {
  content: ReaderContent; backHref?: string; backLabel?: string; preview?: boolean; privateDraft?: boolean; inertPaper?: boolean;
  approval?: React.ReactNode; actionHref?: string; actionLabel?: string; savedChecks?: number[];
  pageTurns?: React.ReactNode; pageHandles?: React.ReactNode; share?: React.ReactNode; mediaBase?: string; journal?: React.ReactNode;
  onChecked?: (checked: number[]) => void;
}) {
  const [checks, setChecks] = useState<number[]>([]);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const methodSection = useRef<HTMLElement>(null);
  useEffect(() => {
    if (inertPaper || !methodSection.current) return;
    const method = methodSection.current;
    const phone = matchMedia("(max-width: 760px)");
    const observer = new IntersectionObserver(([entry]) => {
      if (phone.matches) setActiveSection(entry.isIntersecting || entry.boundingClientRect.top < 48 ? "method" : "ingredients");
    }, { rootMargin: "-48px 0px -65% 0px" });
    function syncLayout() {
      observer.disconnect();
      if (phone.matches) observer.observe(method);
      else setActiveSection(null);
    }
    syncLayout();
    phone.addEventListener("change", syncLayout);
    return () => { observer.disconnect(); phone.removeEventListener("change", syncLayout); };
  }, [inertPaper]);
  const checked = savedChecks ?? checks;
  const cover = coverOf(content);
  const otherPhotos = content.photos.filter(photo => photo.id !== cover?.id);
  const [description, background] = splitDescription(content.summary);

  function changeChecks(next: number[]) {
    if (onChecked) onChecked(next);
    else setChecks(next);
  }

  const Container = inertPaper ? "div" : "main";
  return <Container tabIndex={inertPaper ? undefined : -1} inert={inertPaper || undefined} aria-hidden={inertPaper || undefined} className={"reader shell" + (pageTurns ? " bound-reader" : "")}>
    {(backHref || actionHref) && <div className="recipe-links">
      {backHref && <a className="back" href={backHref}>← {backLabel}</a>}
      {actionHref && <a className="back" href={actionHref}>{actionLabel}</a>}
    </div>}
    {share}
    {preview && <section className="preview-banner" aria-label="Reader preview">{approval}</section>}
    <div className={pageTurns ? "book-sheet" : undefined}>
    {pageHandles}
    <header className={"recipe-spread" + (cover ? " with-cover" : "")}>
      <div className="recipe-intro">
        {privateDraft && <p className="private-draft">Private draft</p>}
        <h1>{content.title}</h1>
        {(content.duration || content.yield) && <dl className="facts">
          {content.duration && <div><dt>Time</dt><dd>{content.duration}</dd></div>}
          {content.yield && <div><dt>Yield</dt><dd>{content.yield}</dd></div>}
        </dl>}
        {description && <p className="reader-lede">{description}</p>}
      </div>
      {cover && <Photo className="reader-hero" photo={cover} mediaBase={mediaBase} eager />}
    </header>
    <nav className="reader-nav" aria-label="Recipe sections">
      {["ingredients", "method"].map(section => <button type="button" className="text-button" key={section} aria-current={activeSection === section ? "location" : undefined} onClick={() => {
        if (matchMedia("(max-width: 760px)").matches) setActiveSection(section);
        const target = document.getElementById(section);
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: "start" });
      }}>{section === "ingredients" ? "Ingredients" : "Method"}</button>)}
    </nav>
    <div className="cooking">
      <section id={inertPaper ? undefined : "ingredients"} tabIndex={-1} aria-labelledby={inertPaper ? undefined : "ingredients-heading"}>
        <div className="reading-head"><h2 id={inertPaper ? undefined : "ingredients-heading"}>Ingredients</h2>
          {checked.length > 0 && <button type="button" className="text-button" onClick={() => changeChecks([])}>Clear checks</button>}</div>
        {content.ingredients.length ? <ul className="ingredients" role="list">
          {content.ingredients.map((line, index) => <li key={index}><label>
            <input type="checkbox" checked={checked.includes(index)} onChange={event =>
              changeChecks(event.target.checked ? [...checked, index] : checked.filter(item => item !== index))} />
            <span>{line}</span></label></li>)}
        </ul> : <p className="quiet">No ingredients added.</p>}
      </section>
      <section ref={methodSection} id={inertPaper ? undefined : "method"} tabIndex={-1} aria-labelledby={inertPaper ? undefined : "method-heading"}>
        <h2 id={inertPaper ? undefined : "method-heading"}>Method</h2>
        {content.method.length ? <ol className="method">{recipeSteps(content.method).map(({ instruction, details }, index) =>
          <li key={index}>{instruction}
            {!!details.length && <ul>{details.map((detail, subIndex) => <li key={subIndex}>{detail}</li>)}</ul>}
          </li>)}</ol> : <p className="quiet">No steps added.</p>}
        {content.chefNotes && <aside className="chef-notes" aria-label="Chef notes">
          <h3>Chef notes</h3><p>{content.chefNotes}</p>
        </aside>}
        {background && (background.length <= 120
          ? <p className="recipe-background">{background}</p>
          : <details className="recipe-background"><summary>More about this recipe</summary><p>{background}</p></details>)}
      </section>
    </div>
    {otherPhotos.length > 0 && <section className="reader-gallery"><h2>Photos</h2>
      <div>{otherPhotos.map(photo => <Photo key={photo.id} photo={photo} mediaBase={mediaBase} />)}</div>
    </section>}
    </div>
    {pageTurns}
    {journal}
  </Container>;
}
