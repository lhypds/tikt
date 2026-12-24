import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DATE_LOCALES } from "./dates.js";
import { loadMapbox } from "./mapbox.js";

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;
// Roads and labels on white — the same paper the rest of the app is printed on.
const STYLE_URL = "mapbox://styles/mapbox/light-v11";
const MAX_FIT_ZOOM = 15;
const FIT_PADDING = 32;
const FOCUS_ZOOM = 15;
// How far above its spot a card sits: clear of the pin's height.
const PIN_OFFSET = 28;

// What a card says: the knot's name, and under it when it was tied.
function cardNode(name, label) {
  const node = document.createElement("div");
  node.className = "knot-map-card";
  const title = document.createElement("strong");
  title.textContent = name;
  const time = document.createElement("span");
  time.textContent = label;
  node.append(title, time);
  return node;
}

// The pin a knot stands on the map with: a head and a point, drawn on a
// 24-unit grid with the tip at (12, 21).
const PIN_PATH = "M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11z";

const MAP_LANGUAGES = { en: "en", zh: "zh-Hans", ja: "ja" };

function boundsOf(mapboxgl, knots) {
  const bounds = new mapboxgl.LngLatBounds();
  for (const knot of knots) bounds.extend([knot.longitude, knot.latitude]);
  return bounds;
}

// `knots` are the located knots the page is currently showing — the day or month
// filter above the map narrows them, and the view follows. Each stands as a pin.
// `focus` is the one picked in the list, if any: the map goes to it. `pointed`
// is the one the pointer rests on there. Both pins are lit, and the pointed
// one, or else the picked one, gets a card saying what and when.
export default function KnotMap({ knots, focus = null, pointed = null }) {
  const { t, i18n } = useTranslation();
  const locale = DATE_LOCALES[i18n.language] || "en-US";
  const containerRef = useRef(null);
  const glRef = useRef(null);
  const mapRef = useRef(null);
  const popupRef = useRef(null);
  // id → { marker, element, knot }
  const markersRef = useRef(new Map());
  const pointedRef = useRef(pointed);
  const focusRef = useRef(focus);
  const cardRef = useRef(null);
  const carded = pointed ?? focus;
  const cardedRef = useRef(carded);
  const [failed, setFailed] = useState(false);
  // The map's own listeners outlive the render that bound them, so what they
  // read lives in refs rather than in props.
  const knotsRef = useRef(knots);
  const languageRef = useRef(MAP_LANGUAGES[i18n.language] ?? "auto");

  const timeFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }),
    [locale],
  );

  pointedRef.current = pointed;
  const timeFormatRef = useRef(timeFormat);
  timeFormatRef.current = timeFormat;
  knotsRef.current = knots;
  focusRef.current = focus;
  cardedRef.current = carded;

  // Puts the card up over the pointed or picked knot, or takes it down.
  function syncCard() {
    const map = mapRef.current;
    const mapboxgl = glRef.current;
    if (!map || !mapboxgl) return;
    cardRef.current?.remove();
    cardRef.current = null;
    const knot = cardedRef.current;
    if (!knot) return;
    popupRef.current?.remove();
    popupRef.current = null;
    cardRef.current = new mapboxgl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: PIN_OFFSET,
      className: "knot-map-card-popup",
    })
      .setLngLat([knot.longitude, knot.latitude])
      .setDOMContent(cardNode(knot.name, timeFormat.format(new Date(knot.time))))
      .addTo(map);
  }

  // Stands a pin on every knot shown, takes away those no longer shown, and
  // lights the picked and the pointed ones.
  function syncMarkers() {
    const map = mapRef.current;
    const mapboxgl = glRef.current;
    if (!map || !mapboxgl) return;
    const markers = markersRef.current;
    const shown = new Set();
    for (const knot of knotsRef.current) {
      shown.add(knot.id);
      let entry = markers.get(knot.id);
      if (!entry) {
        const element = document.createElement("button");
        element.type = "button";
        element.className = "knot-map-marker";
        element.innerHTML = `<svg viewBox="0 0 24 21.6" aria-hidden="true"><path d="${PIN_PATH}"/><circle cx="12" cy="10" r="2.5"/></svg>`;
        entry = { element, marker: new mapboxgl.Marker({ element, anchor: "bottom" }), knot };
        // A press on a pin says what and when. It is not also a press on the
        // ground under it, which would put the card away again.
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          const { knot: pressed } = entry;
          popupRef.current?.remove();
          popupRef.current = new mapboxgl.Popup({ closeButton: false, offset: PIN_OFFSET })
            .setLngLat([pressed.longitude, pressed.latitude])
            .setDOMContent(cardNode(pressed.name, timeFormatRef.current.format(new Date(pressed.time))))
            .addTo(map);
        });
        markers.set(knot.id, entry);
        entry.marker.setLngLat([knot.longitude, knot.latitude]).addTo(map);
      } else if (entry.knot.longitude !== knot.longitude || entry.knot.latitude !== knot.latitude) {
        entry.marker.setLngLat([knot.longitude, knot.latitude]);
      }
      entry.knot = knot;
      const lit = knot.id === focusRef.current?.id || knot.id === pointedRef.current?.id;
      entry.element.classList.toggle("is-lit", lit);
    }
    for (const [id, entry] of markers) {
      if (shown.has(id)) continue;
      entry.marker.remove();
      markers.delete(id);
    }
  }

  useEffect(() => {
    if (!containerRef.current || !TOKEN) return;
    let cancelled = false;
    let teardown = null;

    loadMapbox()
      .then((mapboxgl) => {
        if (cancelled || !containerRef.current) return;
        glRef.current = mapboxgl;
        const initial = knotsRef.current;
        const picked = focusRef.current;
        mapboxgl.accessToken = TOKEN;
        const map = new mapboxgl.Map({
          container: containerRef.current,
          style: STYLE_URL,
          ...(picked
            ? { center: [picked.longitude, picked.latitude], zoom: FOCUS_ZOOM }
            : initial.length
            ? {
                bounds: boundsOf(mapboxgl, initial),
                fitBoundsOptions: { padding: FIT_PADDING, maxZoom: MAX_FIT_ZOOM },
              }
            : { center: [0, 20], zoom: 1 }),
          // Set here as well as on style.load, so the first tiles already come back
          // localized instead of arriving in English and being reloaded a moment later.
          language: languageRef.current,
        });
        mapRef.current = map;
        syncMarkers();
        syncCard();

        map.on("style.load", () => map.setLanguage(languageRef.current));

        const observer = new ResizeObserver(() => map.resize());
        observer.observe(containerRef.current);

        teardown = () => {
          observer.disconnect();
          popupRef.current?.remove();
          popupRef.current = null;
          for (const entry of markersRef.current.values()) entry.marker.remove();
          markersRef.current.clear();
          cardRef.current?.remove();
          cardRef.current = null;
          map.remove();
          mapRef.current = null;
        };
      })
      .catch(() => !cancelled && setFailed(true));

    return () => {
      cancelled = true;
      teardown?.();
    };
    // Built once and torn down with the page; the effects below feed it new data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const mapboxgl = glRef.current;
    if (!map || !mapboxgl) return;
    popupRef.current?.remove();
    popupRef.current = null;
    if (focus) {
      map.flyTo({
        center: [focus.longitude, focus.latitude],
        zoom: Math.max(map.getZoom(), FOCUS_ZOOM),
        duration: 600,
      });
    } else if (knots.length) {
      map.fitBounds(boundsOf(mapboxgl, knots), {
        padding: FIT_PADDING,
        maxZoom: MAX_FIT_ZOOM,
        duration: 600,
      });
    }
  }, [knots, focus]);

  useEffect(() => {
    syncMarkers();
    syncCard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knots, carded, focus, pointed, timeFormat]);

  // The list can be far below the map; a pick brings the map back into sight.
  useEffect(() => {
    if (focus) containerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [focus?.id]);

  useEffect(() => {
    languageRef.current = MAP_LANGUAGES[i18n.language] ?? "auto";
    const map = mapRef.current;
    if (!map) return;
    if (map.isStyleLoaded()) map.setLanguage(languageRef.current);
    else map.once("style.load", () => map.setLanguage(languageRef.current));
  }, [i18n.language]);

  return (
    <section className="stats-block">
      {TOKEN && !failed ? (
        <div ref={containerRef} className="knot-map" aria-label={t("knotStats.mapAria")} />
      ) : (
        <p className="knot-map-missing">{t(failed ? "knotStats.mapFailed" : "knotStats.mapNoToken")}</p>
      )}
    </section>
  );
}
