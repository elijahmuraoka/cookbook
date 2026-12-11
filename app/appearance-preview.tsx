"use client";

import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import type { Theme } from "../lib/model";
import { coverOf, Photo, recipeSteps, splitDescription, type OwnerRecipe } from "./ui";

type Props = {
  sheet: RefObject<HTMLElement | null>;
  recipes: OwnerRecipe[];
  name: string;
  theme: Theme;
  dark: boolean;
  palette?: CSSProperties;
};

// Local display copy for a new book. It never becomes a saved recipe.
const sample = {
  title: "Buttered toast", summary: "A good use for the last slice of a loaf.", duration: "5 minutes", yield: "Serves 1",
  ingredients: ["1 slice of bread", "1 tsp butter"], method: ["Toast the bread, then butter it while warm."],
};

function preferredRecipe(recipes: OwnerRecipe[]) {
  return recipes.find(recipe => {
    const content = recipe.published?.content ?? recipe.draft;
    return originalOf(recipe) && content.ingredients.length && content.method.length;
  }) ?? recipes.find(recipe => coverOf(recipe.published?.content ?? recipe.draft))
    ?? recipes.find(recipe => {
      const content = recipe.published?.content ?? recipe.draft;
      return content.ingredients.length || content.method.length;
    }) ?? recipes[0];
}

function originalOf(recipe: OwnerRecipe) {
  if (recipe.published && recipe.published.revision !== recipe.revision) return null;
  return recipe.draft.source.photo;
}

export default function AppearancePreview({ sheet, recipes, name, theme, dark, palette }: Props) {
  const [selection, setSelection] = useState("");
  const recipe = recipes.find(item => item.id === selection) ?? preferredRecipe(recipes);
  const edition = recipe?.published?.content ?? recipe?.draft;
  const content = edition ?? sample;
  const description = splitDescription(content.summary)[0];
  const dishPhoto = edition && coverOf(edition);
  const original = !dishPhoto && recipe && originalOf(recipe);
  const photo = dishPhoto || original;
  const step = recipeSteps(content.method)[0];

  // A short page can stay beside the controls. Leave a tall page in normal flow,
  // including when magnification or an on-screen keyboard reduces the viewport.
  useEffect(() => {
    const page = sheet.current;
    if (!page) return;
    const viewport = window.visualViewport;
    function measure() {
      if (page) page.toggleAttribute("data-pin", page.offsetHeight < (viewport?.height ?? window.innerHeight) * .46);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    viewport?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      viewport?.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
    };
  }, [sheet]);

  return <aside ref={sheet} aria-label="Recipe appearance preview" className="theme-preview"
    data-theme={theme} data-mode={dark ? "dark" : "light"} style={palette}>
    <div className="proof-running">
      <span>{name.trim() || "Your cookbook"}</span>
      {recipes.length > 1 ? <label className="proof-picker">
        <span aria-hidden="true">Change recipe <span className="picker-arrow">▾</span></span>
        <select aria-label="Change recipe" value={recipe?.id} onChange={event => setSelection(event.target.value)}>
          {recipes.map(item => <option key={item.id} value={item.id}>{item.published?.content.title ?? item.draft.title}</option>)}
        </select>
      </label> : <span className="proof-label">{recipe ? "Book preview" : "Sample recipe"}</span>}
    </div>
    <div key={recipe?.id ?? "sample"}>
      <div className="proof-spread" data-photo={photo ? "" : undefined}>
        <h3 className="proof-title">{content.title}</h3>
        <div>
          {description && <p className="proof-description">{description}</p>}
          {(content.duration || content.yield) && <p className="proof-facts">{[content.duration, content.yield].filter(Boolean).join(" · ")}</p>}
          {!content.ingredients.length && !content.method.length && <p className="proof-facts">Ingredients and steps haven’t been added yet.</p>}
          {content.ingredients.length > 0 && <>
            <h4 className="proof-subtitle">Ingredients</h4>
            <ul className="proof-lines">{content.ingredients.slice(0, 2).map((line, index) =>
              <li key={index}><label><input type="checkbox" /><span>{line}</span></label></li>)}</ul>
          </>}
        </div>
        {photo && <figure className={"proof-figure" + (dishPhoto ? " dish" : "")}>
          {original ? <a href={"/api/media/" + original.id} target="_blank" rel="noopener noreferrer" aria-label="Open original recipe card in a new tab">
            <Photo photo={original} eager /><span>Open card ↗</span>
          </a> : <Photo photo={photo} eager />}
        </figure>}
      </div>
      {step && <p className="proof-method"><span aria-hidden="true">1</span><span className="sr-only">Step 1. </span>{step.instruction}</p>}
    </div>
  </aside>;
}
