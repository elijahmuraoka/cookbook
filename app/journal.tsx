"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { emptyTaste, feedbackForCook, hasFeedback, type Cook, type CookInput, type Observation, type Taste } from "../lib/journal";
import { maxUploadBytes, type Media } from "../lib/model";
import { reconcileCook, type Choice } from "../lib/reconcile";
import { smallerPhoto } from "./photo-upload";
import { ApiError, ConflictChoices, Notice, Photo, request, type BookView } from "./ui";

type SavedCook = Cook & { feedback?: ReturnType<typeof feedbackForCook> };
type Update = (patch: Partial<BookView>) => void;

function CookDate({ day }: { day: string | null }) {
  return day ? <time dateTime={day}>{new Intl.DateTimeFormat("en", {
    dateStyle: "long", timeZone: "UTC",
  }).format(new Date(day))}</time> : <>Past cook</>;
}

function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, "0")).join("-");
}

function errorMessage(error: unknown, onExpired: () => void) {
  if (error instanceof ApiError && error.status === 401) onExpired();
  return error instanceof Error ? error.message : "Try again.";
}

function CookForm({ recipeId, recipeRevision, cook, save, refreshCook, close, onDirty, onExpired }: {
  recipeId: string; recipeRevision: number; cook: Cook | null; save: (cook: SavedCook) => void; close: () => void;
  refreshCook: (cook: SavedCook) => void; onDirty: (dirty: boolean) => void; onExpired: () => void;
}) {
  const [id] = useState(() => cook?.id ?? crypto.randomUUID());
  const [cookedRevision] = useState(cook?.recipeRevision ?? recipeRevision);
  const [content, setContent] = useState<CookInput>(cook ?? {
    recipeId, cookedOn: today(), changes: "", notes: "", rating: null, photos: [],
  });
  const [busy, setBusy] = useState<"save" | "photo" | null>(null);
  const [error, setError] = useState("");
  const [converted, setConverted] = useState(false);
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState<Cook>();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const original = useRef(cook);
  const unconfirmedCreate = useRef<CookInput | undefined>(undefined);
  const changed = useRef(false);
  const saving = useRef(false);
  const mounted = useRef(false);
  const activeUpload = useRef<AbortController | null>(null);
  const comparisonBase = original.current ?? unconfirmedCreate.current;
  const comparison = conflict && comparisonBase && reconcileCook(comparisonBase, content, conflict, choices);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeUpload.current?.abort();
      activeUpload.current = null;
    };
  }, []);

  function markChanged(value: boolean) {
    changed.current = value;
    onDirty(value);
  }

  function change(patch: Partial<CookInput> | ((current: CookInput) => Partial<CookInput>)) {
    setContent(current => ({ ...current, ...(typeof patch === "function" ? patch(current) : patch) }));
    setMessage("");
    markChanged(true);
  }

  async function upload(files: File[]) {
    if (activeUpload.current || saving.current) return;
    const controller = new AbortController();
    activeUpload.current = controller;
    setError(""); setMessage(""); setBusy("photo");
    markChanged(true);
    try {
      let remaining = 8 - content.photos.length;
      const attached = new Set(content.photos.map(item => item.id));
      for (const file of files) {
        if (remaining <= 0) throw new Error("A cook can have up to eight photos.");
        const form = new FormData();
        const image = await smallerPhoto(file);
        if (controller.signal.aborted) return;
        if (!image.size || image.size > maxUploadBytes) throw new Error("Choose a photo under 3.8 MB.");
        form.set("image", image);
        if (image !== file) form.set("converted", "true");
        const photo = await request<Media>("media", "POST", form, controller.signal);
        if (controller.signal.aborted) return;
        if (attached.has(photo.id)) continue;
        attached.add(photo.id);
        remaining--;
        if (image !== file) setConverted(true);
        setContent(current => ({ ...current, photos: [...current.photos, { ...photo, alt: "" }] }));
      }
    } catch (fault) {
      if (activeUpload.current === controller) setError(errorMessage(fault, onExpired));
    } finally {
      if (activeUpload.current === controller) {
        activeUpload.current = null; setBusy(null);
      }
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving.current || activeUpload.current || conflict) return;
    saving.current = true;
    setBusy("save"); setError(""); setMessage("");
    function put(expectedRevision: number, content: CookInput) {
      return request<SavedCook>("cooks/" + id, "PUT", { expectedRevision, recipeRevision: cookedRevision, content });
    }
    try {
      const base = original.current;
      const possibleCreate = unconfirmedCreate.current;
      let saved: SavedCook;
      try {
        saved = await put(base?.revision ?? 0, content);
      } catch (fault) {
        if (!mounted.current || !(fault instanceof ApiError)) throw fault;
        const uncertain = fault.status === 0 || fault.status >= 500 || (fault.status >= 200 && fault.status < 300);
        if (!base && !possibleCreate && uncertain) unconfirmedCreate.current = content;
        const compareTo = base ?? possibleCreate;
        if (!compareTo || fault.status !== 409) throw fault;
        const snapshot = await request<BookView>("book");
        const latest = snapshot.cooks?.find(item => item.id === id);
        if (!mounted.current) return;
        if (!latest || latest.recipeId !== recipeId || latest.recipeRevision !== cookedRevision || latest.revision <= (base?.revision ?? 0)) throw fault;
        refreshCook({ ...latest, feedback: feedbackForCook(snapshot, id) });
        const merged = reconcileCook(compareTo, content, latest);
        if (merged.conflicts.length) {
          setConflict(latest); setChoices({});
          return;
        }
        original.current = latest;
        setContent(merged.content);
        saved = await put(latest.revision, merged.content);
      }
      if (!mounted.current) return;
      markChanged(false);
      save(saved);
    } catch (fault) {
      if (!mounted.current) return;
      setError(errorMessage(fault, onExpired));
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  return <form className="journal-form" onSubmit={submit}>
    <fieldset disabled={busy === "save" || !!conflict}>
      <legend>{cook ? "Edit cook" : "Log a cook"}</legend>
      <div className="journal-facts">
        <label className="field">Cooked on<input type="date" value={content.cookedOn ?? ""}
          onChange={event => change({ cookedOn: event.target.value || null })} /></label>
        <label className="field">Rating
          <select value={content.rating ?? ""} onChange={event => change({ rating: Number(event.target.value) || null })}>
            <option value="">Unrated</option>{[5, 4, 3, 2, 1].map(rating => <option key={rating} value={rating}>{rating} of 5</option>)}
          </select>
        </label>
      </div>
      <label className="field">What changed?<textarea rows={3} maxLength={2400} value={content.changes}
        onChange={event => change({ changes: event.target.value })} /></label>
      <label className="field">How did it turn out?<textarea rows={3} maxLength={2400} value={content.notes}
        onChange={event => change({ notes: event.target.value })} /></label>
      <label className="field">Add cook photos
        <input type="file" accept="image/*" multiple disabled={!!busy || content.photos.length >= 8}
          onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ""; if (files.length) void upload(files); }} />
      </label>
      {content.photos.length > 0 && <div className="journal-photos">{content.photos.map((photo, index) => <div key={photo.id}>
        <Photo photo={photo} decorative />
        <label className="field">Caption for photo {index + 1}<input value={photo.alt} maxLength={500}
          onChange={event => {
            const caption = event.target.value;
            change(current => ({ photos: current.photos.map(item => item.id === photo.id ? { ...item, alt: caption } : item) }));
          }} /></label>
        <button type="button" className="text-button" disabled={busy === "photo"}
          onClick={() => change(current => ({ photos: current.photos.filter(item => item.id !== photo.id) }))}>
          Remove photo {index + 1}
        </button>
      </div>)}</div>}
    </fieldset>
    {comparison && conflict && <section className="conflict" aria-label="Newer cook changes">
      <h3>A newer cook is saved</h3>
      <p>Choose what to keep for the fields you both changed.</p>
      <ConflictChoices conflicts={comparison.conflicts} choices={choices}
        choose={(field, choice) => setChoices(current => ({ ...current, [field]: choice }))} />
      <button type="button" className="button secondary" disabled={comparison.conflicts.some(field => !choices[field.label])}
        onClick={() => {
          original.current = conflict; setContent(comparison.content);
          setConflict(undefined); setError(""); setMessage("Changes combined. Save the cook when you’re ready.");
          markChanged(true);
        }}>Combine changes</button>
    </section>}
    <Notice error>{error}</Notice>
    <Notice>{busy === "photo" ? "Uploading cook photos…" : message}</Notice>
    {converted && <Notice>Large or HEIC photos may be attached as smaller copies.</Notice>}
    <div className="inline-actions">
      <button type="submit" disabled={!!busy || !!conflict} className="button">{busy === "save" ? "Saving…" : "Save cook"}</button>
      {busy === "photo" ? <button type="button" className="text-button" onClick={() => {
        activeUpload.current?.abort(); activeUpload.current = null;
        setBusy(null); setMessage("Upload cancelled. Your cook edits are still here.");
      }}>Cancel upload</button> : <button type="button" disabled={!!busy} className="text-button" onClick={() => {
        if (changed.current && !window.confirm("Discard the unsaved changes to this cook?")) return;
        markChanged(false); close();
      }}>Cancel</button>}
    </div>
  </form>;
}

export function RecipeJournal({ recipeId, recipeRevision, cooks, pending, refreshCook, onDirty, onExpired }: {
  pending?: Observation[];
  recipeId: string; recipeRevision: number; cooks: Cook[]; refreshCook: (cook: SavedCook) => void;
  onDirty: (dirty: boolean) => void; onExpired: () => void;
}) {
  const [editing, setEditing] = useState<Cook | null | undefined>(undefined);
  const rows = cooks.filter(cook => cook.recipeId === recipeId).sort((left, right) =>
    (right.cookedOn ?? "").localeCompare(left.cookedOn ?? "") || right.editedAt.localeCompare(left.editedAt));
  return <section className="cook-journal" aria-label="Cook history">
    <div className="reading-head"><h2>Cook history</h2>
      {editing === undefined && <button type="button" className="text-button" onClick={() => setEditing(null)}>Log a cook</button>}
    </div>
    {editing !== undefined && <CookForm key={editing?.id ?? "new"} recipeId={recipeId} recipeRevision={recipeRevision} cook={editing} close={() => setEditing(undefined)}
      onExpired={onExpired} onDirty={onDirty} refreshCook={refreshCook}
      save={cook => { refreshCook(cook); setEditing(undefined); }} />}
    {rows.map(cook => <article className="cook-entry" key={cook.id} id={"cook-" + cook.id} tabIndex={-1}>
      <div className="reading-head"><h3><CookDate day={cook.cookedOn} /></h3>
        {editing === undefined && <button className="text-button" type="button" onClick={() => setEditing(cook)}>Edit cook</button>}
      </div>
      {cook.rating && <p className="quiet">{cook.rating} of 5</p>}
      {cook.changes && <p><strong>Changes</strong> {cook.changes}</p>}
      {cook.notes && <p>{cook.notes}</p>}
      {pending?.some(item => item.cookId === cook.id) && <p className="quiet">
        The feedback changed. <a className="back" href={"#settings/review/" + cook.id}>Review what the cookbook learned</a>
      </p>}
      {cook.photos.length > 0 && <div className="journal-photos">{cook.photos.map(photo => <figure key={photo.id}>
        <Photo photo={photo} decorative={!!photo.alt} />
        {photo.alt && <figcaption>{photo.alt}</figcaption>}
      </figure>)}</div>}
    </article>)}
  </section>;
}

const tasteFields: Record<keyof Taste, string> = {
  likes: "Things I like", avoids: "Things I avoid", equipment: "Equipment I use", notes: "How I like to cook",
};

export function CookingSettings({ book, update, onExpired }: { book: BookView; update: Update; onExpired: () => void }) {
  const [taste, setTaste] = useState(book.taste ?? emptyTaste);
  const [editingObservation, setEditingObservation] = useState<{
    id: string; expectedText: string; text: string; expectedCookRevision?: number;
  } | null>(null);
  const observations = [
    ...(book.pendingObservations ?? []).map(note => ({ ...note, pending: true })),
    ...(book.observations ?? []).map(note => ({ ...note, pending: false })),
  ];
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function perform(action: () => Promise<void>) {
    setBusy(true); setError(""); setMessage("");
    try { await action(); }
    catch (error) { setError(errorMessage(error, onExpired)); }
    finally { setBusy(false); }
  }

  return <>
    <section className="agent-settings" aria-labelledby="taste-title">
      <h2 id="taste-title" tabIndex={-1}>Cooking preferences</h2>
      <form className="journal-form" onSubmit={event => {
        event.preventDefault();
        void perform(async () => {
          const saved = await request<{ taste: Taste }>("taste", "PUT", taste);
          setTaste(saved.taste); update(saved); setMessage("Cooking preferences saved.");
        });
      }}>
        <div className="taste-fields">{(Object.keys(tasteFields) as (keyof Taste)[]).map(field => <label className="field" key={field}>
          {tasteFields[field]}<textarea maxLength={1600} rows={2} value={taste[field]} disabled={busy}
            onChange={event => setTaste(current => ({ ...current, [field]: event.target.value }))} />
        </label>)}</div>
        <button className="button secondary" type="submit" disabled={busy}>Save preferences</button>
      </form>
      {!!observations.length && <div className="taste-observations">
        <h3>Learned from your cooks</h3>
        {observations.map(observation => {
          const cook = book.cooks?.find(item => item.id === observation.cookId);
          const recipe = book.recipes.find(item => item.id === cook?.recipeId);
          const editing = editingObservation?.id === observation.id ? editingObservation : null;
          const pending = observation.pending;
          const canReview = !!cook && hasFeedback(cook);
          const firstForCook = pending && book.pendingObservations?.find(item => item.cookId === cook?.id)?.id === observation.id;
          const source = cook && <div className="note-source">
            {recipe && <a href={"#edit/" + recipe.id + "/cook/" + cook.id}>{recipe.draft.title}</a>}
            <p className="quiet"><CookDate day={cook.cookedOn} />{cook.rating && " · " + cook.rating + " of 5"}</p>
            {cook.changes && <p><strong>Changes</strong> {cook.changes}</p>}
            {cook.notes && <p>{cook.notes}</p>}
          </div>;
          return <article className={pending ? "cook-entry note-review" : "cook-entry"} key={observation.id} tabIndex={pending ? -1 : undefined}
            id={firstForCook ? "review-" + observation.cookId : undefined}>
            {pending && source}
            <div>
              {pending && <p className="quiet"><strong>Note paused</strong><br />{canReview
                ? "The feedback changed. This note won’t guide suggestions until you review it."
                : "Add feedback to this cook before using this note again."}</p>}
              {editing ? <form className="journal-form" onSubmit={event => {
                event.preventDefault();
                void perform(async () => {
                  const saved = await request<Observation>("observations/" + observation.id, "PATCH",
                    { expectedText: editing.expectedText, text: editing.text, expectedCookRevision: editing.expectedCookRevision });
                  update({
                    observations: pending ? [...(book.observations ?? []), saved]
                      : book.observations?.map(item => item.id === saved.id ? saved : item),
                    pendingObservations: book.pendingObservations?.filter(item => item.id !== saved.id),
                  });
                  setEditingObservation(null); setMessage(pending ? "Note saved." : "Observation saved.");
                });
              }}>
                <label className="field">Observation<textarea required maxLength={400} rows={2} value={editing.text}
                  disabled={busy} onChange={event => setEditingObservation({ ...editing, text: event.target.value })} /></label>
                <div className="inline-actions">
                  <button type="submit" className="button secondary" disabled={busy || !editing.text.trim()}>{pending ? "Use this note" : "Save observation"}</button>
                  <button type="button" className="text-button" disabled={busy} onClick={() => setEditingObservation(null)}>Cancel</button>
                </div>
              </form> : <>
                <p>{observation.text}</p>
                <div className="inline-actions">
                  {(!pending || canReview) && <button className={pending ? "button secondary" : "text-button"} type="button" disabled={busy || !!editingObservation}
                    onClick={() => setEditingObservation({ id: observation.id, expectedText: observation.text,
                      text: observation.text, expectedCookRevision: cook?.revision })}>
                    {pending ? "Review note" : "Edit observation"}
                  </button>}
                  <button className="text-button" type="button" disabled={busy} onClick={() => void perform(async () => {
                    await request("observations/" + observation.id, "DELETE");
                    update({
                      observations: book.observations?.filter(item => item.id !== observation.id),
                      pendingObservations: book.pendingObservations?.filter(item => item.id !== observation.id),
                    });
                    setMessage(pending ? "Note forgotten." : "Observation forgotten.");
                  })}>{pending ? "Forget note" : "Forget observation"}</button>
                </div>
              </>}
            </div>
            {!pending && source && <details>
              <summary>View cook feedback</summary>
              {source}
            </details>}
          </article>;
        })}
      </div>}
    </section>
    <section className="agent-settings" aria-labelledby="cooking-pair-title">
      <h2 id="cooking-pair-title" tabIndex={-1}>Cooking agent</h2>
      <p className="lede">Connect a trusted agent to read recipes and save drafts, cook photos, and feedback.</p>
      <div className="inline-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={() => void perform(async () => {
          const result = await request<{ token: string }>("agent/cooking-pair", "POST");
          setToken(result.token); update({ cookingAgentPaired: true });
        })}>{book.cookingAgentPaired ? "Replace cooking token" : "Pair a cooking agent"}</button>
        {book.cookingAgentPaired && <button type="button" className="text-button" disabled={busy} onClick={() => void perform(async () => {
          await request("agent/cooking-pair", "DELETE"); setToken(""); update({ cookingAgentPaired: false });
          setMessage("Cooking token revoked.");
        })}>Revoke cooking access</button>}
      </div>
      {token && <div className="agent-token">
        <label className="field">Cooking token<input readOnly value={token} onFocus={event => event.currentTarget.select()} /></label>
        <button className="text-button" type="button" onClick={() => void perform(async () => {
          await navigator.clipboard.writeText(token); setMessage("Cooking token copied.");
        })}>Copy cooking token</button>
      </div>}
      <Notice>{message}</Notice><Notice error>{error}</Notice>
    </section>
  </>;
}
