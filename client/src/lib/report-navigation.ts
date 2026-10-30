import { useEffect, useState } from "react";

// Wouter's hash router keeps query parameters BEFORE the hash, not inside it.
export function reportHref(id: string, section?: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete("reportSection");
  url.searchParams.delete("reportFor");
  if (section) { url.searchParams.set("reportSection", section); url.searchParams.set("reportFor", id); }
  url.hash = `/analysis/${encodeURIComponent(id)}${section === "financial" ? "/content" : ""}`;
  return url.pathname + url.search + url.hash;
}

export function useReportSection() {
  const read = () => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("reportFor");
    const route = window.location.hash;
    return id && (route === `#/analysis/${encodeURIComponent(id)}` || route === `#/analysis/${encodeURIComponent(id)}/content`)
      ? params.get("reportSection") ?? "" : "";
  };
  const [section, setSection] = useState(read);
  useEffect(() => {
    const update = () => setSection(read());
    addEventListener("hashchange", update); addEventListener("popstate", update);
    return () => { removeEventListener("hashchange", update); removeEventListener("popstate", update); };
  }, []);
  return section;
}

export function revealReportSection(id: string) {
  const node = document.getElementById(id);
  if (!node) return false;
  let parent: HTMLElement | null = node;
  while (parent) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
    parent = parent.parentElement;
  }
  node.querySelectorAll("details[data-brief-expand]").forEach(el => (el as HTMLDetailsElement).open = true);
  node.setAttribute("tabindex", "-1");
  node.focus({preventScroll: true});
  node.scrollIntoView({block: "start", behavior: "instant"});
  return true;
}
