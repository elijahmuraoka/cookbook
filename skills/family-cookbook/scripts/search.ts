// Shared with the web library. Keep this file portable for standalone skill installs.
function normalize(text: string) {
  return text.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[‘’]/g, "'");
}

// Try common English inflections against whole words only. A literal fragment
// still works, but "browning" must not become a search for every brownie.
function wordForm(word: string) {
  if (/^[a-z]{3,}ies$/.test(word)) return word.slice(0, -3) + "y";
  if (/^[a-z]{3,}oes$/.test(word)) return word.slice(0, -2);
  if (/^[a-z]{4,}(ing|ed)$/.test(word)) return word.replace(/(ing|ed)$/, "");
  if (/^[a-z]{4,}s$/.test(word) && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

export function textSearch(query: string) {
  const terms = [...new Set(normalize(query).split(/\s+/).filter(Boolean))];
  const forms = terms.map(wordForm);
  function count(text: string) {
    const normalized = normalize(text);
    let words: Set<string> | undefined;
    return terms.filter((term, i) => {
      if (normalized.includes(term)) return true;
      if (term === forms[i]) return false;
      words ??= new Set((normalized.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map(wordForm));
      return words.has(forms[i]);
    }).length;
  }
  return { terms, count };
}
