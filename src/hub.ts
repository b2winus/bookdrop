/**
 * The Bookdrop book note is the "hub" for a book: SuperLink (Supernote) and ExCalibre (Calibre)
 * write their highlights into sections of it. This module decides which notes are book notes and
 * finds the one for a book, using the same rules as SuperLink and ExCalibre:
 * Calibre id (calibre_uuid) → ISBN (ISBN-10 and -13 are the same book) → exact title.
 * No Obsidian imports, so it can be tested on its own.
 */

/** Digits and X only; an ISBN-10 becomes its ISBN-13. Anything else → "". */
export function normalizeIsbn(raw: unknown): string {
	if (typeof raw !== "string" && typeof raw !== "number") return "";
	const s = String(raw)
		.toUpperCase()
		.replace(/^URN:ISBN:/, "")
		.replace(/[^0-9X]/g, "");
	if (/^97[89]\d{10}$/.test(s)) return s;
	if (/^\d{9}[\dX]$/.test(s)) {
		const core = "978" + s.slice(0, 9);
		let sum = 0;
		for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 ? 3 : 1);
		return core + String((10 - (sum % 10)) % 10);
	}
	return "";
}

/** Title for comparison: no case, spaces, punctuation, brackets or subtitle. */
export function titleKey(title: string): string {
	return title
		.normalize("NFC")
		.toLowerCase()
		.replace(/\(.*?\)|\[.*?\]/g, "")
		.split(/[:：]/)[0]
		.replace(/[^\p{L}\p{N}]/gu, "");
}

export interface HubCandidate<F = unknown> {
	file: F;
	title: string;
	isbns: string[];
	calibreUuid: string;
	/** Made by Bookdrop (#book tag or in the book folder), not just a note with an isbn */
	isBookdrop: boolean;
}

function asArray(v: unknown): string[] {
	if (Array.isArray(v)) return v.map((x) => String(x));
	if (typeof v === "string" && v.trim()) return [v];
	return [];
}

/**
 * A book note candidate from a note's frontmatter, or null if it isn't a book note.
 * Notes that SuperLink or ExCalibre made for themselves (stand-alone highlight notes) are not book notes.
 */
export function hubCandidate<F>(file: F, path: string, basename: string, fm: Record<string, unknown> | undefined, bookFolder: string): HubCandidate<F> | null {
	if (!fm) return null;
	if (fm["source"] === "calibre") return null; // ExCalibre's own note
	if (typeof fm["superlink_book"] === "string" && "source_file" in fm) return null; // SuperLink's own note
	const tags = asArray(fm["tags"]).map((t) => t.replace(/^#/, "").toLowerCase());
	const folder = bookFolder.trim().replace(/^\/+|\/+$/g, "");
	const inFolder = folder !== "" && path.startsWith(`${folder}/`);
	const isbns = ["isbn", "isbn13", "isbn10"].map((k) => normalizeIsbn(fm[k])).filter(Boolean);
	const isBookdrop = tags.includes("book") || tags.includes("books") || inFolder;
	if (!isBookdrop && !isbns.length) return null;
	const title = typeof fm["title"] === "string" && fm["title"].trim() ? fm["title"] : basename;
	const uuid = fm["calibre_uuid"];
	return { file, title, isbns, calibreUuid: typeof uuid === "string" ? uuid.trim().toLowerCase() : "", isBookdrop };
}

export interface BookQuery {
	isbn?: string;
	calibreUuid?: string;
	title?: string;
}

export type HubMatchHow = "calibre" | "isbn" | "title";

/**
 * The book note for a book, or null. A title alone is used only when exactly one note has that
 * title, so a guess is never made between two editions or two books with the same name.
 * When several notes match, a Bookdrop-made note wins.
 */
export function findHub<F>(q: BookQuery, candidates: HubCandidate<F>[]): { file: F; how: HubMatchHow } | null {
	const pick = (list: HubCandidate<F>[]) => list.find((c) => c.isBookdrop) ?? list[0];
	const uuid = (q.calibreUuid ?? "").trim().toLowerCase();
	if (uuid) {
		const m = candidates.filter((c) => c.calibreUuid === uuid);
		if (m.length) return { file: pick(m).file, how: "calibre" };
	}
	const isbn = normalizeIsbn(q.isbn);
	if (isbn) {
		const m = candidates.filter((c) => c.isbns.includes(isbn));
		if (m.length) return { file: pick(m).file, how: "isbn" };
	}
	const key = titleKey(q.title ?? "");
	if (key.length >= 2) {
		// A note with a different ISBN or Calibre id is another edition or book, even with the same title.
		const m = candidates.filter(
			(c) => titleKey(c.title) === key && !(isbn && c.isbns.length && !c.isbns.includes(isbn)) && !(uuid && c.calibreUuid && c.calibreUuid !== uuid),
		);
		if (m.length === 1) return { file: m[0].file, how: "title" };
	}
	return null;
}
