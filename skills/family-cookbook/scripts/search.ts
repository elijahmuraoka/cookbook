// Shared with the web library. Keep this file portable for standalone skill installs.
function normalize(text: string) {
  return text.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[‘’]/g, "'");
}

// Literal fragments still work. Only try inflections against whole words:
// "browning" should match "browned", never "brownie".
function alternatives(term: string) {
  if (!/^[a-z]{3,}$/.test(term)) return [];
  if (term.endsWith("s") && term.length >= 4 && !/(ss|us|is)$/.test(term)) {
    const forms = [term.slice(0, -1)]; // cookies
    if (term.endsWith("ies")) forms.push(term.slice(0, -3) + "y"); // berries
    if (/(ch|sh|ss|x|o)es$/.test(term)) forms.push(term.slice(0, -2)); // peaches
    return forms;
  }
  if (term.endsWith("y")) return [term.slice(0, -1) + "ies", term.slice(0, -1) + "ied"];
  if (term.endsWith("e") && term.length >= 4) return [term.slice(0, -1) + "ing"];
  if (/^[a-z]{2,}ied$/.test(term)) {
    const base = term.slice(0, -3) + "y";
    return [base, base + "ing"];
  }
  const stem = term.replace(/(ing|ed)$/, "");
  if (stem === term || stem.length < 3) return [];
  const forms = [stem, stem + "e", stem + (term.endsWith("ed") ? "ing" : "ed")];
  if (stem.endsWith("y")) forms.push(stem.slice(0, -1) + "ied"); // frying
  if (stem.length >= 5 && /([bdgmnprt])\1$/.test(stem)) forms.push(stem.slice(0, -1)); // chopped
  return forms;
}

export function textSearch(query: string) {
  const terms = [...new Set(normalize(query).split(/\s+/).filter(Boolean))];
  const forms = terms.map(alternatives);
  function count(text: string) {
    const normalized = normalize(text);
    let words: Set<string> | undefined;
    return terms.filter((term, i) => {
      if (normalized.includes(term)) return true;
      if (!forms[i].length) return false;
      words ??= new Set(normalized.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
      for (const form of forms[i]) if (words.has(form)) return true;
      return false;
    }).length;
  }
  return { terms, count };
}
