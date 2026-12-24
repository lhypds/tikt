import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IntensityMeter } from "../../ui/index.js";

const DELETE_WIDTH = 84;
const DELETE_GUTTER = 12;
const REVEAL_WIDTH = DELETE_WIDTH + DELETE_GUTTER;

const pad = (value) => String(value).padStart(2, "0");

// The value a datetime-local input wants: local time, to the minute.
function toInputValue(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// The row swipes on pointer events and captures the pointer; keep the time controls out of that.
const stopSwipe = (event) => event.stopPropagation();

// `onSelect` is given where there is a map to show the knot on: a tap on a located row asks for it.
export default function HistoryKnotItem({ knot, formattedTime, onDelete, onEditTime, onSelect, onPoint, selected = false }) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [draftTime, setDraftTime] = useState(null);
  const [savingTime, setSavingTime] = useState(false);
  const editing = draftTime !== null;
  const offsetRef = useRef(0);
  const dragRef = useRef(null);
  const hasLocation = knot.latitude != null && knot.longitude != null;
  const selectable = Boolean(onSelect) && hasLocation;
  const pointable = Boolean(onPoint) && hasLocation;
  const coordinates = hasLocation ? `${knot.latitude.toFixed(4)}, ${knot.longitude.toFixed(4)}` : "";

  function moveTo(nextOffset) {
    const next = Math.max(-REVEAL_WIDTH, Math.min(0, nextOffset));
    offsetRef.current = next;
    setOffset(next);
  }

  function startSwipe(event) {
    if (event.button !== 0) return;
    dragRef.current = {
      active: true,
      dragging: false,
      startX: event.clientX,
      startY: event.clientY,
      startOffset: offsetRef.current,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function moveSwipe(event) {
    const drag = dragRef.current;
    if (!drag?.active) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.dragging) {
      if (Math.abs(deltaX) < 6) return;
      if (Math.abs(deltaX) <= Math.abs(deltaY)) return;
      drag.dragging = true;
    }
    moveTo(drag.startOffset + deltaX);
  }

  function finishSwipe(event) {
    const drag = dragRef.current;
    if (!drag?.active) return;
    drag.active = false;
    moveTo(offsetRef.current <= -REVEAL_WIDTH / 2 ? -REVEAL_WIDTH : 0);
    // A press that never became a swipe, on a row that was resting, is a tap.
    const tapped = event?.type === "pointerup" && !drag.dragging && drag.startOffset === 0;
    if (tapped && selectable) onSelect(knot);
  }

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    try {
      await onDelete(knot.id);
    } catch {
      setDeleting(false);
      moveTo(-REVEAL_WIDTH);
    }
  }

  async function commitTime() {
    if (!editing || savingTime) return;
    const next = new Date(draftTime);
    const unchanged = draftTime === toInputValue(new Date(knot.time));
    if (unchanged || Number.isNaN(next.getTime()) || next.getTime() > Date.now()) {
      setDraftTime(null);
      return;
    }
    setSavingTime(true);
    try {
      await onEditTime(knot.id, next.toISOString());
    } catch {
      // the page shows the error; the row falls back to the saved time
    }
    setSavingTime(false);
    setDraftTime(null);
  }

  return (
    <li className={`history-knot-item${selected ? " is-selected" : ""}`}>
      <button
        className="history-delete"
        type="button"
        disabled={deleting}
        style={{ opacity: offset === 0 ? 0 : 1 }}
        onFocus={() => moveTo(-REVEAL_WIDTH)}
        onClick={handleDelete}
        aria-label={`${t("history.delete")} ${knot.name}`}
      >
        {deleting ? t("history.deleting") : t("history.delete")}
      </button>
      <div
        className="history-knot-row"
        style={offset ? { transform: `translateX(${offset}px)` } : undefined}
        onPointerDown={startSwipe}
        onPointerMove={moveSwipe}
        onPointerUp={finishSwipe}
        onPointerCancel={finishSwipe}
        onPointerEnter={pointable ? (event) => event.pointerType === "mouse" && onPoint(knot, true) : undefined}
        onPointerLeave={pointable ? () => onPoint(knot, false) : undefined}
      >
        <div className="knot-copy">
          <strong>{knot.name}</strong>
          <span className="knot-time-row">
            {editing ? (
              <input
                className="knot-time-input"
                type="datetime-local"
                value={draftTime}
                max={toInputValue(new Date())}
                disabled={savingTime}
                autoFocus
                aria-label={t("history.editTime")}
                onPointerDown={stopSwipe}
                onChange={(event) => setDraftTime(event.target.value)}
                onBlur={commitTime}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commitTime();
                  if (event.key === "Escape") setDraftTime(null);
                }}
              />
            ) : (
              <time dateTime={knot.time}>{formattedTime}</time>
            )}
            {hasLocation && (
              <span className="knot-geo" title={coordinates} aria-label={`${t("location.title")} ${coordinates}`}>
                <svg viewBox="0 0 24 24">
                  <path d="M12 21c4-5 6-8.2 6-11a6 6 0 1 0-12 0c0 2.8 2 6 6 11Z" />
                  <circle cx="12" cy="10" r="2" />
                </svg>
              </span>
            )}
            {onEditTime && !editing && (
              <button
                className="knot-time-edit"
                type="button"
                aria-label={t("history.editTime")}
                title={t("history.editTime")}
                onPointerDown={stopSwipe}
                onClick={() => {
                  moveTo(0);
                  setDraftTime(toInputValue(new Date(knot.time)));
                }}
              >
                <svg viewBox="0 0 24 24">
                  <path d="M4 20h4L19 9l-4-4L4 16v4Z" />
                  <path d="m13 7 4 4" />
                </svg>
              </button>
            )}
          </span>
        </div>
        <IntensityMeter value={knot.intensity} compact />
      </div>
    </li>
  );
}
