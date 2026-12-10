import type { ChapterNotes } from "./api";

export function notesPageIndex(notes: ChapterNotes | null, requested: {page?: string | null; pageId?: string | null; version?: string | null} = {}) {
  const pages = notes?.pages || [];
  if (!pages.length) return 0;
  const versionChanged = Boolean(requested.version && notes?.content_version && requested.version !== notes.content_version);
  const pageId = versionChanged ? notes?.saved_page_id : requested.pageId || (!requested.page ? notes?.saved_page_id : undefined);
  const identified = pageId ? pages.findIndex(page=>page.id===pageId) : -1;
  if (identified >= 0) return identified;
  const value = Number(!versionChanged && requested.page !== null && requested.page !== undefined ? requested.page : notes?.saved_page || 0);
  return Math.max(0,Math.min(pages.length-1,Number.isFinite(value) ? Math.floor(value) : 0));
}

export function notesCompletedPageIds(notes: ChapterNotes | null) {
  const allowed = new Set((notes?.pages || []).map(page=>page.id));
  return [...new Set(notes?.completed_page_ids || [])].filter(id=>allowed.has(id));
}


export function saveNotesReturnPosition(key: string, page: HTMLElement | null) {
  if (!key || !page) return;
  try {
    const details = Array.from(page.querySelectorAll("details"));
    sessionStorage.setItem(key, JSON.stringify({
      top: document.getElementById("main-content")?.scrollTop || 0,
      windowTop: window.scrollY,
      open: details.flatMap((item, index) => item.open ? [index] : []),
    }));
  } catch { /* The bookmark still restores if session storage is unavailable. */ }
}

export function restoreNotesReturnPosition(key: string, page: HTMLElement | null) {
  if (!key || !page) return;
  try {
    const entry = sessionStorage.getItem(key);
    if (!entry) return;
    const position = JSON.parse(entry);
    sessionStorage.removeItem(key);
    page.querySelectorAll("details").forEach((details, index) => {
      details.open = Array.isArray(position.open) && position.open.includes(index);
    });
    const main = document.getElementById("main-content");
    if (main && Number.isFinite(position.top)) main.scrollTop = position.top;
    if (Number.isFinite(position.windowTop)) window.scrollTo(0, position.windowTop);
  } catch { /* The bookmark still restores if session storage is unavailable. */ }
}
