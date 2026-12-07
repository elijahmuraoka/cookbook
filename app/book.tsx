"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { readerContent } from "../lib/model";
import { coverOf, Photo, RecipeReader, type BookView, type OwnerRecipe } from "./ui";
import "./book.css";

function bookUrl(id: string) {
  return "#book/" + id;
}

function isControl(target: EventTarget | null) {
  return target instanceof Element && !!target.closest("a, button, input, label, select, textarea, summary, [contenteditable]");
}

type TurnDirection = "next" | "previous";
type TurnGesture = {
  pointer: number;
  x: number;
  y: number;
  width: number;
  started: number;
  direction?: TurnDirection;
  active?: boolean;
  distance: number;
};

function pageUnderPointer(event: PointerEvent<HTMLDivElement>): HTMLElement | null {
  if (!(event.target instanceof Element) || isControl(event.target)) return null;
  return event.target.closest<HTMLElement>(".book-sheet, .book-cover");
}

function edgeDirection(x: number, bounds: DOMRect): TurnDirection | undefined {
  const gutter = Math.min(60, bounds.width * .15);
  if (x - bounds.left < gutter) return "previous";
  if (bounds.right - x < gutter) return "next";
}

function foldPage(book: HTMLDivElement, distance: number, width: number) {
  const cut = Math.min(distance * .55, width);
  const lip = Math.min(distance * .42, 140, width - cut);
  book.style.setProperty("--turn-cut", cut + "px");
  book.style.setProperty("--turn-lip", lip + "px");
}

export default function BookBrowser({ book, id, checks, rememberChecks, go, mediaBase, share }: {
  book: Pick<BookView, "settings"> & { recipes: (Pick<OwnerRecipe, "id" | "published"> & Partial<Pick<OwnerRecipe, "draft" | "revision">>)[] };
  id?: string; checks: Record<string, number[]>; mediaBase?: string; share?: React.ReactNode;
  rememberChecks: (key: string, checked: number[]) => void; go: (route: string) => void;
}) {
  const entries = book.recipes.flatMap(recipe => {
    if (recipe.published) return [{ id: recipe.id, content: recipe.published.content, revision: recipe.published.revision, privateDraft: false }];
    const draft = recipe.draft;
    if (!mediaBase && draft?.ingredients.length && draft.method.length) {
      return [{ id: recipe.id, content: readerContent(draft), revision: recipe.revision ?? 0, privateDraft: true }];
    }
    return [];
  });
  const index = entries.findIndex(recipe => recipe.id === id);
  const entry = entries[index];
  const previous = entry ? (index ? bookUrl(entries[index - 1].id) : "#book") : undefined;
  const next = entries[index + 1] ? bookUrl(entries[index + 1].id) : undefined;
  const gesture = useRef<TurnGesture | null>(null);
  const animation = useRef<number | null>(null);
  const [preview, setPreview] = useState<TurnDirection | null>(null);

  useEffect(() => () => {
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
    gesture.current = null;
  }, [id]);

  useEffect(() => {
    function keyTurn(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable]")) return;
      const link = event.key === "ArrowLeft" ? previous : event.key === "ArrowRight" ? next : undefined;
      if (link) {
        event.preventDefault();
        go(link);
      }
    }
    window.addEventListener("keydown", keyTurn);
    return () => window.removeEventListener("keydown", keyTurn);
  }, [previous, next, go]);

  function clearTurn(book: HTMLDivElement) {
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
    delete book.dataset.turn;
    setPreview(null);
  }

  function beginTurn(event: PointerEvent<HTMLDivElement>) {
    const book = event.currentTarget;
    if (!event.isPrimary) {
      gesture.current = null;
      clearTurn(book);
      return;
    }
    if (event.button !== 0) return;
    const sheet = pageUnderPointer(event);
    if (!sheet) return;
    const bounds = sheet.getBoundingClientRect();
    const direction = event.pointerType === "mouse" ? edgeDirection(event.clientX, bounds) : undefined;
    if (event.pointerType === "mouse" && !(direction === "next" ? next : direction === "previous" ? previous : undefined)) return;

    clearTurn(book);
    gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, width: bounds.width,
      started: performance.now(), direction, distance: 0 };
    book.style.setProperty("--turn-top", sheet.offsetTop + "px");
    book.style.setProperty("--turn-left", sheet.offsetLeft + "px");
    book.style.setProperty("--turn-width", sheet.offsetWidth + "px");
    book.style.setProperty("--turn-height", sheet.offsetHeight + "px");
    book.style.setProperty("--turn-peek-top", Math.max(12, event.clientY - bounds.top - 90) + "px");
    if (direction) {
      event.preventDefault();
      book.setPointerCapture(event.pointerId);
    }
  }

  function trackTurn(event: PointerEvent<HTMLDivElement>) {
    const book = event.currentTarget;
    const start = gesture.current;
    if (!start) {
      if (event.pointerType !== "mouse") return;
      const sheet = pageUnderPointer(event);
      const edge = sheet && edgeDirection(event.clientX, sheet.getBoundingClientRect());
      book.toggleAttribute("data-grab", Boolean(edge === "next" ? next : edge === "previous" && previous));
      return;
    }
    if (start.pointer !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = Math.abs(event.clientY - start.y);
    if (!start.active) {
      if (dy > 10 && dy > Math.abs(dx)) {
        gesture.current = null;
        return;
      }
      if (Math.abs(dx) < 10 || dy > Math.abs(dx) * .65) return;
      const direction = start.direction ?? (dx < 0 ? "next" : "previous");
      const route = direction === "next" ? next : previous;
      if (!route || (direction === "next" ? dx > 0 : dx < 0)) return;
      start.direction = direction;
      start.active = true;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setPreview(direction);
        book.dataset.turn = direction;
      }
    }
    start.distance = Math.min(start.width, Math.max(0, start.direction === "next" ? -dx : dx));
    foldPage(book, start.distance, start.width);
  }

  function endTurn(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const book = event.currentTarget;
    const start = gesture.current;
    if (!start || start.pointer !== event.pointerId) return;
    gesture.current = null;
    const dx = event.clientX - start.x;
    const direction = start.direction ?? (dx < 0 ? "next" : "previous");
    const distance = Math.max(0, direction === "next" ? -dx : dx);
    const minimum = Math.max(72, Math.min(155, start.width * .2));
    // A quick swipe may travel less than a deliberate turn.
    const quick = event.pointerType !== "mouse" && performance.now() - start.started < 260 && distance >= 60;
    const route = !cancelled && (start.active || Math.abs(event.clientY - start.y) <= distance * .65)
      && (distance >= minimum || quick) ? (direction === "next" ? next : previous) : undefined;
    if (!start.active || !book.dataset.turn) {
      clearTurn(book);
      if (route) go(route);
      return;
    }
    const target = route ? start.width / .55 : 0;
    const initial = start.distance;
    const width = start.width;
    const began = performance.now();
    const duration = route ? 210 : 180;
    function settle(now: number) {
      const elapsed = Math.min(1, (now - began) / duration);
      const remaining = 1 - elapsed;
      foldPage(book, target + (initial - target) * remaining * remaining * remaining, width);
      if (elapsed < 1) animation.current = requestAnimationFrame(settle);
      else {
        clearTurn(book);
        if (route) go(route);
      }
    }
    animation.current = requestAnimationFrame(settle);
  }

  const firstCover = entries.map(item => coverOf(item.content)).find(Boolean);
  const key = entry && entry.id + ":" + entry.revision;
  const turnEntry = preview === "next" ? entries[index + 1] : entries[index - 1];
  const turnCover = turnEntry ? coverOf(turnEntry.content) : firstCover;
  return <div className="book-area" key={id ?? "cover"}
    onPointerDown={beginTurn} onPointerMove={trackTurn} onPointerUp={endTurn}
    onPointerCancel={event => endTurn(event, true)}
    onLostPointerCapture={event => { if (event.target === event.currentTarget) endTurn(event, true); }}
    onPointerLeave={event => { delete event.currentTarget.dataset.grab; }}>
    {preview && <>
      <div aria-hidden="true" className="book-turn-underlay"><div className="book-turn-peek">
        {turnCover && <Photo photo={turnCover} className="photo" mediaBase={mediaBase} decorative />}
        <p>{turnEntry?.content.title ?? book.settings.name}</p>
      </div></div>
      <div aria-hidden="true" className="book-turn-fold" />
    </>}
    {entry && key ? <RecipeReader key={key} content={entry.content} backHref="#book" backLabel="Book contents"
      actionHref={mediaBase ? undefined : (entry.privateDraft ? "#cook/" : "#read/") + entry.id} actionLabel="Recipe view" mediaBase={mediaBase} savedChecks={checks[key] ?? []}
      onChecked={list => rememberChecks(key, list)}
      pageTurns={<nav className="book-turns" aria-label="Turn pages">
        <a href={previous} className="back">{index === 0 ? "← Cover" : "← Previous"}</a>
        <span>Recipe {index + 1} of {entries.length}</span>
        {next ? <a href={next} className="back">Next recipe →</a> : <a href="#book" className="back">Contents</a>}
      </nav>} /> : <main className="shell book-home" tabIndex={-1}>
      {!mediaBase && <a className="back" href="#reader">← Recipe index</a>}
      {share}
      <section className="book-cover">
        <div className="cover-copy">
          <h1>{book.settings.name}</h1>
          {next ? <a href={next} className="button">Start reading <span aria-hidden="true">→</span></a>
            : <p className="quiet">Approved recipes will appear here.</p>}
        </div>
        {firstCover && <Photo photo={firstCover} className="cover-photo" mediaBase={mediaBase} eager />}
      </section>
      {entries.length > 0 && <section className="book-contents" aria-labelledby="contents-heading">
        <h2 id="contents-heading">Contents</h2>
        <ol>{entries.map(recipe => <li key={recipe.id}>
          <a href={bookUrl(recipe.id)}>{recipe.content.title}</a>
        </li>)}</ol>
      </section>}
    </main>}
  </div>;
}
