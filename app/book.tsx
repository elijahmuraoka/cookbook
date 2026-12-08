"use client";

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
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
  travel: number;
  started: number;
  lastMove: number;
  lastProgress: number;
  velocity: number;
  startProgress: number;
  sheet: HTMLElement;
  single: boolean;
  direction?: TurnDirection;
  active?: boolean;
};

function gripUnderPointer(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLAnchorElement>("a[data-page-grip]") : null;
}

function hasModifier(event: Pick<MouseEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">) {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

function pageUnderPointer(event: PointerEvent<HTMLDivElement>): HTMLElement | null {
  if (!(event.target instanceof Element) || (isControl(event.target) && !gripUnderPointer(event.target))) return null;
  return event.target.closest<HTMLElement>(".book-sheet, .book-cover");
}

function edgeDirection(x: number, bounds: DOMRect): TurnDirection | undefined {
  const gutter = Math.min(60, bounds.width * .15);
  if (x - bounds.left < gutter) return "previous";
  if (bounds.right - x < gutter) return "next";
}

function showTurn(book: HTMLDivElement, progress: number) {
  const fraction = Math.max(0, Math.min(1, progress));
  // A leaf's projected edge travels with the pointer instead of rotating at
  // a constant rate on screen. Clamp at the two flat positions.
  const angle = Math.acos(1 - 2 * fraction);
  book.style.setProperty("--turn-angle", (book.dataset.turn === "next" ? -angle : angle) + "rad");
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
  const front = useRef<HTMLDivElement>(null);
  const progress = useRef(0);
  const draggedGrip = useRef(false);
  const [preview, setPreview] = useState<TurnDirection | null>(null);

  useEffect(() => () => {
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
    gesture.current = null;
  }, [id]);

  useEffect(() => {
    function keyTurn(event: KeyboardEvent) {
      if (event.defaultPrevented || hasModifier(event)) return;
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
    progress.current = 0;
    delete book.dataset.turn;
    delete book.dataset.single;
    front.current?.replaceChildren();
    setPreview(null);
  }

  function prepareSheet(book: HTMLDivElement, sheet: HTMLElement) {
    book.style.setProperty("--turn-top", sheet.offsetTop + "px");
    book.style.setProperty("--turn-left", sheet.offsetLeft + "px");
    book.style.setProperty("--turn-width", sheet.offsetWidth + "px");
    book.style.setProperty("--turn-height", sheet.offsetHeight + "px");
    book.style.setProperty("--turn-preview-top", Math.max(0, -sheet.getBoundingClientRect().top) + "px");
  }

  function liftSheet(book: HTMLDivElement, sheet: HTMLElement, direction: TurnDirection, single: boolean) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Keep the reader and its controls live underneath an inert copy of the leaf.
    const copy = sheet.cloneNode(true) as HTMLElement;
    copy.classList.add("turn-face-content");
    copy.removeAttribute("id");
    for (const element of copy.querySelectorAll("[id]")) element.removeAttribute("id");
    front.current?.replaceChildren(copy);
    book.toggleAttribute("data-single", single);
    setPreview(direction);
    book.dataset.turn = direction;
    showTurn(book, progress.current);
  }

  function beginTurn(event: PointerEvent<HTMLDivElement>) {
    const book = event.currentTarget;
    if (!event.isPrimary) {
      gesture.current = null;
      clearTurn(book);
      return;
    }
    if (event.button !== 0 || hasModifier(event)) return;
    draggedGrip.current = false;
    const grip = gripUnderPointer(event.target);
    const sheet = pageUnderPointer(event);
    if (!sheet) return;
    const bounds = sheet.getBoundingClientRect();
    const direction = grip ? grip.dataset.pageGrip as TurnDirection
      : event.pointerType === "mouse" ? edgeDirection(event.clientX, bounds) : undefined;
    if (event.pointerType === "mouse" && !(direction === "next" ? next : direction === "previous" ? previous : undefined)) return;

    const catching = animation.current !== null && book.dataset.turn === direction;
    if (catching) {
      cancelAnimationFrame(animation.current!);
      animation.current = null;
    } else clearTurn(book);
    const now = performance.now();
    const initial = catching ? progress.current : 0;
    const single = matchMedia("(max-width: 760px)").matches || sheet.classList.contains("book-cover");
    const leafWidth = single ? bounds.width : bounds.width / 2;
    const inset = grip ? (direction === "next" ? bounds.right - event.clientX : event.clientX - bounds.left) : 0;
    // Keep the point actually held on a labeled corner under the pointer.
    const travel = Math.max(1, 2 * (leafWidth - inset));
    gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, width: bounds.width, travel, sheet, single,
      started: now, lastMove: now, lastProgress: initial, velocity: 0, startProgress: initial, direction, active: catching };
    prepareSheet(book, sheet);
    if (grip) {
      // Keep a stationary press on its native link. Capture there also keeps a
      // real drag tracking when it leaves the corner or the visible page.
      grip.setPointerCapture(event.pointerId);
    } else if (direction) {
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
    if (Math.abs(dx) >= 10 || dy >= 10) draggedGrip.current = true;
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
      liftSheet(book, start.sheet, direction, start.single);
    }
    const distance = start.direction === "next" ? -dx : dx;
    const fraction = Math.max(0, Math.min(1, start.startProgress + distance / start.travel));
    const now = performance.now();
    const elapsed = now - start.lastMove;
    if (elapsed > 0) start.velocity = (fraction - start.lastProgress) / elapsed * 1000;
    start.lastMove = now;
    start.lastProgress = fraction;
    progress.current = fraction;
    if (book.dataset.turn) showTurn(book, fraction);
  }

  function endTurn(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const book = event.currentTarget;
    const start = gesture.current;
    if (!start || start.pointer !== event.pointerId) return;
    gesture.current = null;
    const dx = event.clientX - start.x;
    const direction = start.direction ?? (dx < 0 ? "next" : "previous");
    const distance = Math.max(0, (direction === "next" ? -dx : dx) + start.startProgress * start.travel);
    const minimum = Math.max(82, Math.min(200, start.width * .3));
    const quick = event.pointerType !== "mouse" && performance.now() - start.started < 260 && distance >= 60;
    const route = !cancelled && (start.active || Math.abs(event.clientY - start.y) <= distance * .65)
      && (distance >= minimum || quick) ? (direction === "next" ? next : previous) : undefined;
    if (!start.active || !book.dataset.turn) {
      clearTurn(book);
      if (route) go(route);
      return;
    }
    const velocity = performance.now() - start.lastMove < 64 ? Math.max(-3, Math.min(3, start.velocity)) : 0;
    settleTurn(book, route, velocity);
  }

  function settleTurn(book: HTMLDivElement, route: string | undefined, velocity = 0) {
    const target = route ? 1 : 0;
    const initial = progress.current - target;
    const began = performance.now();
    const omega = 23;
    function settle(now: number) {
      const seconds = (now - began) / 1000;
      const offset = (initial + (velocity + omega * initial) * seconds) * Math.exp(-omega * seconds);
      progress.current = Math.max(0, Math.min(1, target + offset));
      showTurn(book, progress.current);
      if (seconds < .43 && (seconds < .075 || Math.abs(offset) > .003)) {
        animation.current = requestAnimationFrame(settle);
      } else {
        clearTurn(book);
        if (route) go(route);
      }
    }
    animation.current = requestAnimationFrame(settle);
  }

  function pressGrip(event: MouseEvent<HTMLAnchorElement>, direction: TurnDirection, route: string) {
    if (event.defaultPrevented || event.button !== 0 || hasModifier(event)) return;
    if (event.detail && draggedGrip.current) {
      event.preventDefault();
      return;
    }
    const sheet = event.currentTarget.closest<HTMLElement>(".book-sheet, .book-cover");
    const book = sheet?.closest<HTMLDivElement>(".book-area");
    if (!book || !sheet || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    event.preventDefault();
    clearTurn(book);
    prepareSheet(book, sheet);
    liftSheet(book, sheet, direction, matchMedia("(max-width: 760px)").matches || sheet.classList.contains("book-cover"));
    settleTurn(book, route);
  }

  function grip(direction: TurnDirection, route: string, label: string) {
    return <a href={route} draggable={false} className="book-grip" data-page-grip={direction}
      onKeyDown={event => {
        if (event.key !== " " || hasModifier(event)) return;
        event.preventDefault();
        if (!event.repeat) event.currentTarget.click();
      }}
      onClick={event => pressGrip(event, direction, route)}>
      <span aria-hidden="true" className="grip-fold" />{label}
    </a>;
  }
  const handles = (previous || next) && <nav className="book-grips" aria-label="Page corners">
    {previous && grip("previous", previous, index === 0 ? "Cover" : "Previous page")}
    <span className="grip-hint" aria-hidden="true"><span>Click or drag a corner</span><span>Swipe to turn</span></span>
    {next && grip("next", next, entry ? "Next page" : "Start reading")}
  </nav>;

  const firstCover = entries.map(item => coverOf(item.content)).find(Boolean);
  const key = entry && entry.id + ":" + entry.revision;
  const turnEntry = preview === "next" ? entries[index + 1] : entries[index - 1];
  const turnCover = turnEntry ? coverOf(turnEntry.content) : firstCover;
  return <div className="book-area" key={id ?? "cover"}
    onPointerDown={beginTurn} onPointerMove={trackTurn} onPointerUp={endTurn}
    onPointerCancel={event => endTurn(event, true)}
    onLostPointerCapture={event => endTurn(event, true)}
    onPointerLeave={event => { delete event.currentTarget.dataset.grab; }}>
    <div aria-hidden="true" inert className="book-motion">
      <div className="book-turn-underlay">
        {preview && <div className="book-turn-peek">
          {turnCover && <Photo photo={turnCover} className="photo" mediaBase={mediaBase} decorative />}
          <p>{turnEntry?.content.title ?? book.settings.name}</p>
        </div>}
      </div>
      <div className="book-turn-leaf">
        <div className="book-turn-front" ref={front} />
        <div className="book-turn-back" />
      </div>
    </div>
    {entry && key ? <RecipeReader key={key} content={entry.content} backHref="#book" backLabel="Book contents" privateDraft={entry.privateDraft}
      actionHref={mediaBase ? undefined : (entry.privateDraft ? "#cook/" : "#read/") + entry.id} actionLabel="Recipe view" mediaBase={mediaBase} savedChecks={checks[key] ?? []}
      onChecked={list => rememberChecks(key, list)}
      pageHandles={handles}
      pageTurns={<nav className="book-turns" aria-label="Turn pages">
        <a href={previous} className="back">{index === 0 ? "← Cover" : "← Previous"}</a>
        <span>Recipe {index + 1} of {entries.length}</span>
        {next ? <a href={next} className="back">Next recipe →</a> : <a href="#book" className="back">Contents</a>}
      </nav>} /> : <main className="shell book-home" tabIndex={-1}>
      {!mediaBase && <a className="back" href="#reader">← Recipe index</a>}
      {share}
      <section className="book-cover">
        {handles}
        <div className="cover-copy">
          <h1>{book.settings.name}</h1>
          {!next && <p className="quiet">Approved recipes will appear here.</p>}
        </div>
        {firstCover && <Photo photo={firstCover} className="cover-photo" mediaBase={mediaBase} eager />}
      </section>
      {entries.length > 0 && <section className="book-contents" aria-labelledby="contents-heading">
        <h2 id="contents-heading">Contents</h2>
        <ol>{entries.map(recipe => <li key={recipe.id}>
          <a href={bookUrl(recipe.id)}>{recipe.content.title}{recipe.privateDraft && <span className="private-draft">Private draft</span>}</a>
        </li>)}</ol>
      </section>}
    </main>}
  </div>;
}
