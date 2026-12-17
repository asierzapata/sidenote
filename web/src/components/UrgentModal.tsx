// An urgent entry opens this in any open tab, on top of the push. It shows the whole entry so
// you can act on it in place, once per raise: closing remembers it in this browser until it's
// raised again. Several waiting show one after another.

import { useNavigate } from "@tanstack/react-router";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from '../design-system/primitives/Button/Button'
import { useRef, useState } from "react";

import type { Entry } from "../lib/api";
import { useAttention } from "../lib/actions";
import { authorColor, authorName, snippet, when } from "../lib/format";
import { useEntry, useEntryAction, useHome } from "../lib/queries";
import { Prose } from "./Prose";
import { SnoozePopover } from "./SnoozePopover";
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'

const STORAGE_KEY = "sidenote.seen-urgent";

function seen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

/** A raise moves surfaced_at, so the same entry raised again shows again. */
const mark = (e: Entry) => `${e.id}@${e.surfaced_at}`;

function remember(e: Entry) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([...seen().slice(-50), mark(e)]),
    );
  } catch {
    // Without storage it shows again on the next load, which is the safe side.
  }
}

const isUrgent = (e: Entry) => e.asking && e.attention === "urgent";

export const urgentWaiting = (feed: Entry[] | undefined) =>
  feed?.some(isUrgent) ?? false;

export function UrgentModal() {
  const { data } = useHome();
  const navigate = useNavigate();
  const attention = useAttention();
  const action = useEntryAction();
  const [, rerender] = useState(0);
  const seenNow = seen();
  const waiting =
    data?.feed.filter((e) => isUrgent(e) && !seenNow.includes(mark(e))) ?? [];
  const entry = waiting[0];
  // The dialog stays mounted while its exit plays, after `entry` has already gone: keep
  // showing the last one so the content doesn't empty out mid-fade.
  const last = useRef<Entry | undefined>(undefined);
  if (entry) last.current = entry;
  const shown = entry ?? last.current;

  if (!shown) return null;
  const close = () => {
    remember(shown);
    rerender((n) => n + 1);
  };
  const more = waiting.length - 1;

  return (
    <AlertDialog
      open={!!entry}
      onOpenChange={(open) => !open && entry && close()}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent className="urgent" initialFocus="[data-urgent-first]">
        <div key={shown.id} className="urgent-scroll">
          <header className="urgent-head">
            <div className="urgent-eyebrow">
              <Eyebrow render={<span />}>
                <span className="urgent-tag">Urgent · {when(shown.surfaced_at)}</span>
              </Eyebrow>
              {more > 0 && <Eyebrow render={<span />}>{more} more waiting</Eyebrow>}
            </div>
            <AlertDialogTitle className="urgent-title">
              {shown.title}
            </AlertDialogTitle>
            <span className="urgent-byline">
              <span className="urgent-author">
                <span
                  className="urgent-author-dot"
                  style={{ background: authorColor(shown.author) }}
                  aria-hidden="true"
                />
                {authorName(shown.author)}
                {shown.author.kind === "agent" && shown.author.description && (
                  <span className="urgent-author-desc" dir="auto">
                    · {shown.author.description}
                  </span>
                )}
              </span>
              {shown.labels.map((l) => (
                <span key={l} className="urgent-label">
                  #{l}
                </span>
              ))}
            </span>
          </header>
          {shown.body.trim() && <UrgentBody entry={shown} />}
        </div>
        <footer className="urgent-actions">
          <Button
            data-urgent-first=""
            variant="primary"
            onClick={() => {
              close();
              action.mutate({ kind: "read", id: shown.id });
            }}
          >
            Got it
          </Button>
          <SnoozePopover
            size="md"
            entryTitle={shown.title}
            onPick={(until) => {
              close();
              attention.snooze(shown, until);
            }}
          />
          <Button
            variant="quiet"
            onClick={() => {
              close();
              attention.dismiss(shown);
            }}
          >
            Dismiss
          </Button>
          <span className="meta-spacer" />
          <Button
            variant="quiet"
            voice="label"
            className="urgent-open"
            onClick={() => {
              close();
              navigate({
                to: "/entries/$id",
                params: { id: String(shown.id) },
              });
            }}
          >
            Open entry
          </Button>
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The feed carries markdown only; the rendered body comes from the entry itself. */
function UrgentBody({ entry }: { entry: Entry }) {
  const { data } = useEntry(entry.id);
  const html = data?.id === entry.id ? data.body_html : null;
  return (
    <div className="urgent-body">
      {html ? (
        <Prose html={html} />
      ) : (
        <p className="urgent-snippet">{snippet(entry.body)}</p>
      )}
    </div>
  );
}
