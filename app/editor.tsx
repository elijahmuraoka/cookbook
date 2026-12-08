"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import "./guided-editor.css";
import { blankDraft, maxLineLength, maxRecipeLines, maxUploadBytes, type Draft, type Media } from "../lib/model";
import { smallerPhoto } from "./photo-upload";
import { reconcileDraft, type Choice } from "../lib/reconcile";
import { ApiError, ConflictChoices, Notice, Photo, request, type BookView, type OwnerRecipe } from "./ui";

function showOriginalBesideFields(element: HTMLDetailsElement | null) {
  if (element && window.matchMedia("(min-width: 62rem)").matches) element.open = true;
}

function asLines(value: string) {
  return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

type LineField = "Ingredients" | "Method";
type LineIssue = { field: LineField; message: string; caret: number };

function firstLineIssue(field: LineField, value: string): LineIssue | undefined {
  let entries = 0;
  let start = 0;
  // Textareas normalize line breaks to LF, including when pasting Windows text.
  for (const [index, line] of value.split("\n").entries()) {
    const trimmed = line.trim();
    const number = index + 1;
    if (trimmed) {
      entries++;
      if (entries > maxRecipeLines) {
        return { field, caret: start, message: `${field} has more than ${maxRecipeLines} nonblank lines. Line ${number} is the first extra entry. Combine or remove entries to fit.` };
      }
      if (trimmed.length > maxLineLength) {
        const caret = start + line.indexOf(trimmed) + maxLineLength;
        return { field, caret, message: `${field} line ${number} is longer than ${maxLineLength} characters. Shorten it or split it into two lines.` };
      }
    }
    start += line.length + 1;
  }
}

const guideSteps = [
  { name: "Name", question: "What are you making?" },
  { name: "Servings and time", question: "How much does it make?" },
  { name: "Ingredients and method", question: "How do you make it?" },
  { name: "Finishing touches", question: "Anything to add?" },
];

// An explicit choice on this device takes precedence over inferring a step from the saved fields.
function rememberGuide(id: string, step: number | null) {
  try {
    localStorage.setItem("recipe-guide/" + id, step === null ? "full" : String(step));
  } catch { /* Remembering the view is optional. */ }
}

function nextCaptureStep(title: string, facts: boolean, ingredients: boolean, method: boolean) {
  if (!title.trim()) return 0;
  if (!facts && !ingredients && !method) return 1;
  return ingredients && method ? guideSteps.length - 1 : 2;
}

function initialStep(id: string, recipe: OwnerRecipe | undefined, resume: boolean): number | null {
  if (!recipe) return 0;
  if (!resume || recipe.published) return null;
  try {
    const value = localStorage.getItem("recipe-guide/" + id);
    if (value === "full") return null;
    if (value !== null && /^[0-3]$/.test(value)) return Number(value);
  } catch { /* The saved fields can still guide a cook on another device. */ }
  const { draft } = recipe;
  if (recipe.fromAgent || (draft.ingredients.length && draft.method.length)) return null;
  return nextCaptureStep(draft.title, !!(draft.yield || draft.duration), !!draft.ingredients.length, !!draft.method.length);
}

export default function Editor({ recipe, id, resume, onSaved, onDirty, onExpired, go, journal }: {
  recipe?: OwnerRecipe; id: string; resume: boolean; onSaved: (recipe: OwnerRecipe) => void;
  onDirty: (dirty: boolean) => void; onExpired: () => void; go: (hash: string) => void; journal?: React.ReactNode;
}) {
  const [step, setStep] = useState<number | null>(() => initialStep(id, recipe, resume));
  const guided = step !== null;
  const lastStep = guideSteps.length - 1;
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const movedStep = useRef(false);
  useEffect(() => {
    if (!movedStep.current) return;
    movedStep.current = false;
    stepHeading.current?.focus();
  }, [step]);

  const [draft, setDraft] = useState<Draft>(recipe?.draft ?? blankDraft);
  const [ingredients, setIngredients] = useState(recipe?.draft.ingredients.join("\n") ?? "");
  const [method, setMethod] = useState(recipe?.draft.method.join("\n") ?? "");
  const [lineIssue, setLineIssue] = useState<LineIssue>();
  const ingredientsInput = useRef<HTMLTextAreaElement>(null);
  const methodInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!lineIssue) return;
    const input = lineIssue.field === "Ingredients" ? ingredientsInput.current : methodInput.current;
    input?.focus();
    input?.setSelectionRange(lineIssue.caret, lineIssue.caret);
  }, [lineIssue]);
  const [revision, setRevision] = useState(recipe?.revision ?? 0);
  const [conflict, setConflict] = useState<OwnerRecipe>();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const original = useRef(draft);
  const activeUpload = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const saving = useRef(false);
  const recipeName = useRef<HTMLInputElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeUpload.current?.abort();
      activeUpload.current = null;
    };
  }, []);
  const workingContent = { ...draft, ingredients: asLines(ingredients), method: asLines(method) };
  const merge = conflict ? reconcileDraft(original.current, workingContent, conflict.draft, choices) : null;
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"save" | "photo" | null>(null);
  const [removed, setRemoved] = useState<{ photo: Media; index: number; wasCover: boolean }>();
  const [removedSource, setRemovedSource] = useState<Media | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef<"source" | "new" | string>("new");

  function update(values: Partial<Draft> | ((current: Draft) => Partial<Draft>)) {
    setDraft(current => ({ ...current, ...(typeof values === "function" ? values(current) : values) }));
    setMessage("");
    onDirty(true);
  }

  function updateLines(field: LineField, value: string) {
    if (field === "Ingredients") setIngredients(value);
    else setMethod(value);
    if (lineIssue?.field === field) setLineIssue(undefined);
    setMessage("");
    onDirty(true);
  }

  function moveTo(next: number) {
    setLineIssue(undefined);
    setError("");
    setMessage("");
    movedStep.current = true;
    setStep(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict || saving.current) return;
    const action = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
    const advance = guided && step < lastStep && action !== "save";
    if (!workingContent.title.trim()) {
      setError(advance ? "Enter a recipe name to continue." : "Enter a recipe name before saving.");
      recipeName.current?.focus();
      return;
    }
    if (!advance || step === 2) {
      const issue = firstLineIssue("Ingredients", ingredients) ?? firstLineIssue("Method", method);
      if (issue) {
        if (guided) setStep(2);
        setError("");
        setMessage("");
        setLineIssue(issue);
        return;
      }
    }
    if (advance) {
      moveTo(step + 1);
      return;
    }
    saving.current = true;
    const preview = action === "preview" || (guided && !action);
    setBusy("save"); setError(""); setMessage(""); setConflict(undefined);
    try {
      const result = await request<OwnerRecipe>("recipes/" + id, "PUT", { expectedRevision: revision, content: workingContent });
      if (!mounted.current) return;
      original.current = result.draft;
      setDraft(result.draft);
      setRevision(result.revision);
      setRemoved(undefined);
      setRemovedSource(null);
      setIngredients(result.draft.ingredients.join("\n"));
      setMethod(result.draft.method.join("\n"));
      rememberGuide(id, preview || !guided ? null : Math.max(1, step));
      onSaved(result);
      onDirty(false);
      if (preview) go("#preview/" + id);
      else setMessage("Draft saved privately.");
    } catch (fault) {
      if (!mounted.current) return;
      if (fault instanceof ApiError && fault.status === 401) onExpired();
      setError(fault instanceof Error ? fault.message : "Couldn’t save. Try again.");
      if (fault instanceof ApiError && fault.status === 409) {
        const book = await request<BookView>("book").catch(() => null);
        const newer = book?.recipes.find(item => item.id === id);
        if (mounted.current && newer && newer.revision > revision) { setConflict(newer); setChoices({}); }
      }
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  function choose(target: string) {
    uploadTarget.current = target;
    photoInput.current?.click();
  }

  async function selected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy || activeUpload.current) return;
    const target = uploadTarget.current;
    const isOriginal = target === "source" || target === "reference";
    const controller = new AbortController();
    activeUpload.current = controller;
    setBusy("photo"); setError(""); setMessage("");
    try {
      const data = new FormData();
      data.set("kind", isOriginal ? "source" : "dish");
      const image = isOriginal ? file : await smallerPhoto(file);
      if (controller.signal.aborted) return;
      if (!image.size) throw new Error("This image is empty. Choose a different file.");
      if (image.size > maxUploadBytes) throw new Error(isOriginal
        ? "Choose a source photo under 3.8 MB."
        : "We couldn’t make this photo small enough to upload. Choose a smaller copy under 3.8 MB.");
      data.set("image", image);
      if (image !== file) data.set("converted", "true");
      const photo = await request<Media>("media", "POST", data, controller.signal);
      if (controller.signal.aborted) return;
      if (target === "source") {
        setRemovedSource(null);
        update(current => ({ source: { ...current.source, photo: { ...photo, alt: "Original recipe card" } } }));
      }
      else if (target === "reference") {
        if (draft.source.photo?.id === photo.id || draft.source.references?.some(item => item.id === photo.id)) {
          setMessage("That source photo is already attached."); return;
        }
        update(current => ({ source: { ...current.source, references: [...(current.source.references ?? []), photo] } }));
      }
      else {
        const duplicate = draft.photos.find(item => item.id === photo.id && item.id !== target);
        if (duplicate) { setMessage("That photo is already attached."); return; }
        update(current => ({
          photos: target === "new" ? [...current.photos, photo]
            : current.photos.map(item => item.id === target ? { ...photo, alt: item.alt } : item),
          cover: !current.cover || current.cover === target ? photo.id : current.cover,
        }));
      }
      setMessage(target === "source" ? "Original card attached." : target === "reference" ? "Private reference attached."
        : image !== file ? "A smaller photo copy was attached." : target === "new" ? "Photo added." : "Photo replaced.");
    } catch (fault) {
      if (controller !== activeUpload.current) return;
      if (fault instanceof ApiError && fault.status === 401) onExpired();
      setError(fault instanceof Error ? fault.message : "Couldn’t upload. Try choosing the photo again.");
    } finally {
      if (controller === activeUpload.current) { activeUpload.current = null; setBusy(null); }
    }
  }

  const yieldField = <label className="field">{guided ? "Servings" : "Yield"}
    <input maxLength={70} value={draft.yield} placeholder="Serves 4" onChange={e => update({ yield: e.target.value })} />
  </label>;
  const timeField = <label className="field">Time
    <input maxLength={70} value={draft.duration} placeholder="1 hour, 20 minutes" onChange={e => update({ duration: e.target.value })} />
  </label>;
  const descriptionField = <label className="field"><span id="description-label">Description</span>
      <textarea rows={3} maxLength={1200} value={draft.summary} aria-labelledby="description-label" aria-describedby="description-help" onChange={e => update({ summary: e.target.value })} />
      <span className="quiet" id="description-help">Introduce the dish in one or two sentences.</span>
    </label>;

  const mediaFields = <aside className="editor-side">
    <section aria-labelledby="dish-photos">
      <h2 id="dish-photos">Dish photos</h2><p className="quiet">You can cook from a draft without a photo. Choose a cover when you’re ready to approve the recipe.</p>
      <div className="media-grid">{draft.photos.map((photo, index) =>
        <figure key={photo.id} className="media-item">
          <Photo photo={photo} />
          <figcaption>{photo.id === draft.cover ? "Cover photo" : "Photo " + (index + 1)}</figcaption>
          <label className="field small">Photo description<input value={photo.alt} maxLength={500}
            onChange={event => update({ photos: draft.photos.map(item => item.id === photo.id ? { ...item, alt: event.target.value } : item) })} /></label>
          <div className="photo-actions">
            {photo.id !== draft.cover && <button type="button" className="text-button" aria-label={"Make photo " + (index + 1) + " cover"}
              onClick={() => update({ cover: photo.id })}>Make cover</button>}
            <button type="button" className="text-button" aria-label={"Replace photo " + (index + 1)}
              onClick={() => choose(photo.id)} disabled={!!busy}>Replace</button>
            <button type="button" className="text-button" aria-label={"Remove photo " + (index + 1)}
              onClick={() => {
                const photos = draft.photos.filter(item => item.id !== photo.id);
                setRemoved({ photo, index, wasCover: draft.cover === photo.id });
                update({ photos, cover: draft.cover === photo.id ? photos[0]?.id ?? null : draft.cover });
              }} disabled={!!busy}>Remove</button>
          </div>
        </figure>)}</div>
      {!draft.photos.length && <p className="placeholder">You can save a draft without a photo.</p>}
      <button type="button" className="button secondary" onClick={() => choose("new")} disabled={!!busy || draft.photos.length >= 8}>Add photo <span aria-hidden="true">＋</span></button>
      {removed && <button type="button" className="text-button undo" disabled={!!busy} onClick={() => {
        const photos = [...draft.photos];
        if (photos.length < 8 && !photos.some(item => item.id === removed.photo.id)) photos.splice(removed.index, 0, removed.photo);
        update({ photos, cover: removed.wasCover && photos.some(item => item.id === removed.photo.id) ? removed.photo.id : draft.cover });
        setRemoved(undefined);
      }}>Undo removal</button>}
    </section>
    <section className="source-section" aria-labelledby="original">
      <h2 id="original">Original recipe</h2>
      <p className="quiet">Your original, credit, and notes stay in your private cookbook.</p>
      {draft.source.photo && <details className="source-photo"><summary>View handwritten card</summary>
        <Photo photo={draft.source.photo} />
        <a href={"/api/media/" + draft.source.photo.id} className="back" target="_blank" rel="noopener">Open full-size card in a new tab</a>
      </details>}
      <div className="photo-actions">
        <button type="button" className="text-button" disabled={!!busy} onClick={() => choose("source")}>
          {draft.source.photo ? "Replace original card" : "Attach original card"}</button>
        {draft.source.photo && <button type="button" className="text-button" disabled={!!busy} onClick={() => {
          setRemovedSource(draft.source.photo);
          update({ source: { ...draft.source, photo: null } });
        }}>Remove original</button>}
        {removedSource && !draft.source.photo && <button type="button" className="text-button" disabled={!!busy} onClick={() => {
          update({ source: { ...draft.source, photo: removedSource } });
          setRemovedSource(null);
        }}>Undo removal</button>}
      </div>
      {!!draft.source.references?.length && <div className="media-grid">{draft.source.references.map((photo, index) =>
        <figure key={photo.id} className="media-item">
          <Photo photo={photo} decorative />
          <label className="field">Reference photo {index + 1} caption
            <input maxLength={500} value={photo.alt} onChange={event => update(current => ({
              source: { ...current.source, references: current.source.references?.map(item =>
                item.id === photo.id ? { ...item, alt: event.target.value } : item) },
            }))} />
          </label>
          <button type="button" className="text-button" onClick={() => update(current => ({
            source: { ...current.source, references: current.source.references?.filter(item => item.id !== photo.id) },
          }))}>Remove reference {index + 1}</button>
        </figure>)}</div>}
      {(draft.source.references?.length ?? 0) < 8 && <button type="button" className="text-button" disabled={!!busy}
        onClick={() => choose("reference")}>Attach a private reference photo</button>}
      <label className="field">Source credit<input maxLength={500} value={draft.source.credit} onChange={e => update({ source: { ...draft.source, credit: e.target.value } })} /></label>
      <label className="field">Review notes<textarea rows={3} maxLength={1500} value={draft.source.note} onChange={e => update({ source: { ...draft.source, note: e.target.value } })} /></label>
    </section>
  </aside>;

  return <main tabIndex={-1} className={"shell workspace" + (guided ? " guided-editor" : "")}>
    <div className="recipe-links">
      <a href="#library" className="back">← My recipes</a>
      {!guided && recipe && !recipe.published && <a href={"#cook/" + id} className="back">Cook from this draft</a>}
      {!recipe?.published && <button type="button" className="text-button" disabled={!!busy}
        onClick={() => {
          const next = guided ? null : nextCaptureStep(draft.title, !!(draft.yield || draft.duration), !!ingredients.trim(), !!method.trim());
          if (recipe) rememberGuide(id, next);
          if (next === null) {
            movedStep.current = true;
            setStep(null);
          } else moveTo(next);
        }}>{guided ? "Show all fields" : "Edit step by step"}</button>}
      {!guided && recipe?.published && <a href={"#read/" + recipe.id} className="back">Open reader version</a>}
    </div>
    {guided ? <header className="guide-heading">
      <div className="guide-progress" aria-hidden="true">{guideSteps.map((item, index) =>
        <span key={item.name} data-filled={index <= step} />)}</div>
      <p className="guide-position" id="guide-position">Step {step + 1} of {guideSteps.length} · {guideSteps[step].name}</p>
      <h1 ref={stepHeading} tabIndex={-1} aria-describedby="guide-position">{guideSteps[step].question}</h1>
      {step === 0 && <p className="quiet">A recipe name is enough to start. Add the rest when you have it.</p>}
      {step === 1 && <p className="quiet">Add what you know. You can fill in the rest later.</p>}
      {step === lastStep && <p className="quiet">Save a private draft at any time. Add a cover photo to approve it for readers.</p>}
    </header> : <div className="page-lead">
      <h1 ref={stepHeading} tabIndex={-1}>{recipe?.draft.title || "Add a recipe"}</h1>
      {recipe?.fromAgent && <p className="quiet">Draft from agent</p>}
    </div>}
    <form onSubmit={save}>
      <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" hidden onChange={selected} />
    <fieldset className="editor" disabled={busy === "save"}>
      <section className="editor-main" aria-label="Recipe details">
        {(!guided || step === 0) && <label className="field">Recipe name<input ref={recipeName} required maxLength={140}
          value={draft.title} placeholder="Sunday tomato ragù" onChange={e => {
            if (!draft.title.trim()) setError("");
            update({ title: e.target.value });
          }} /></label>}
        {guided && step === 0 && <div className="early-source">
          {draft.source.photo && <Photo photo={draft.source.photo} className="card-thumbnail" />}
          <button type="button" className="text-button" disabled={!!busy} onClick={() => choose("source")}>
            {draft.source.photo ? "Replace original recipe card" : "Attach an original recipe card"}
          </button>
        </div>}
        {!guided && descriptionField}
        {(!guided || step === 1) && <div className="paired-fields">
          {guided ? yieldField : timeField}
          {guided ? timeField : yieldField}
        </div>}
        {guided && step === 2 && draft.source.photo && <details className="source-transcription" ref={showOriginalBesideFields}>
          <summary>Original recipe card</summary>
          <Photo photo={draft.source.photo} />
          <a className="back" href={"/api/media/" + draft.source.photo.id} target="_blank" rel="noopener noreferrer">Open full-size card in a new tab</a>
        </details>}
        {(!guided || step === 2) && <>
          <label className="field"><span id="ingredients-label">Ingredients</span>
            {guided && <span className="guide-hint" id="ingredients-hint">List one ingredient per line, including the amount.</span>}
            <textarea ref={ingredientsInput} aria-labelledby="ingredients-label" aria-invalid={lineIssue?.field === "Ingredients" || undefined}
              aria-describedby={lineIssue?.field === "Ingredients" ? "line-error" : guided ? "ingredients-hint" : undefined} rows={guided ? 4 : 7} value={ingredients} placeholder={guided ? undefined : "One ingredient per line"}
              onChange={e => updateLines("Ingredients", e.target.value)} />
            {lineIssue?.field === "Ingredients" && <span role="alert" className="notice error" id="line-error">{lineIssue.message}</span>}</label>
          <label className="field"><span id="method-label">Method</span>
            {guided && <span className="guide-hint" id="method-hint">Write one step per line. Start a smaller step with a dash.</span>}
            <textarea ref={methodInput} aria-labelledby="method-label" aria-invalid={lineIssue?.field === "Method" || undefined}
              aria-describedby={lineIssue?.field === "Method" ? "line-error" : guided ? "method-hint" : undefined} rows={guided ? 5 : 9} value={method} placeholder={guided ? undefined : "One main step per line. Use a dash for a substep."}
              onChange={e => updateLines("Method", e.target.value)} />
            {lineIssue?.field === "Method" && <span role="alert" className="notice error" id="line-error">{lineIssue.message}</span>}</label>
        </>}
        {guided && step === lastStep && descriptionField}
        {(!guided || step === lastStep) && <label className="field"><span id="chef-notes-label">Chef notes</span>
          <textarea rows={guided ? 3 : 4} maxLength={1500} value={draft.chefNotes ?? ""} aria-labelledby="chef-notes-label" aria-describedby="chef-notes-help"
            onChange={e => update({ chefNotes: e.target.value })} />
          <span className="quiet" id="chef-notes-help">Tips, substitutions, or make-ahead advice. These appear with the approved recipe.</span>
        </label>}
      </section>
      {guided ? step === lastStep && <details className="guide-attachments">
        <summary>Photos and original recipe</summary>
        {mediaFields}
      </details> : mediaFields}
      {conflict && merge && <section className="conflict" aria-label="Saved version changed">
        <h2>A newer draft is saved</h2>
        <p>{merge.conflicts.length ? "Choose what to keep for the fields changed in both drafts." : "Your changes and the saved changes can be kept together."}</p>
        <ConflictChoices conflicts={merge.conflicts} choices={choices}
          choose={(field, choice) => setChoices(current => ({ ...current, [field]: choice }))} />
        <button type="button" className="button secondary" disabled={!!busy || merge.conflicts.some(field => !choices[field.label])} onClick={() => {
          setDraft(merge.draft); setIngredients(merge.draft.ingredients.join("\n")); setMethod(merge.draft.method.join("\n"));
          original.current = conflict.draft;
          setRevision(conflict.revision); setConflict(undefined); setError(""); onDirty(true);
          setMessage(merge.coverNeedsReview ? "Changes combined. Choose a new cover before approving." : "Changes combined. Save the draft when you’re ready.");
        }}>Combine changes</button>
      </section>}
      <div className="editor-footer">
        <Notice error>{error}</Notice><Notice>{busy === "photo" ? "Uploading photo…" : message}</Notice>
        {guided && recipe && recipe.draft.ingredients.length > 0 && recipe.draft.method.length > 0 &&
          <a href={"#cook/" + id} className="back">Cook from this draft</a>}
        <div className="footer-actions">
          {guided ? <>
            {step > 0 && <button type="button" className="text-button" disabled={!!busy || !!conflict}
              onClick={() => moveTo(step - 1)}>Back</button>}
            <button type="submit" className="button" value={step === lastStep ? "preview" : "next"} disabled={!!busy || !!conflict}>
              {busy === "save" ? "Saving…" : step === lastStep ? "Save & preview" : "Continue"} <span aria-hidden="true">→</span>
            </button>
            {draft.title.trim() && <button type="submit" className="text-button guide-save" value="save"
              disabled={!!busy || !!conflict}>Save draft</button>}
          </> : <>
            <button type="submit" className="button" value="save" disabled={!!busy || !!conflict}>{busy === "save" ? "Saving…" : "Save draft"}</button>
            <button type="submit" className="text-button" value="preview" disabled={!!busy || !!conflict}>Save & preview <span aria-hidden="true">→</span></button>
          </>}
          {busy === "photo" && <button type="button" className="text-button" onClick={() => {
            activeUpload.current?.abort(); activeUpload.current = null;
            setBusy(null); setMessage("Upload cancelled. Your edits are still here.");
          }}>Cancel upload</button>}
        </div>
      </div>
    </fieldset>
    </form>
    {journal && <div hidden={guided}>{journal}</div>}
  </main>;
}
