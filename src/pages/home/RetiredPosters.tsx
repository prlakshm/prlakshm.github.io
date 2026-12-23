import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { animate, frame, motionValue, type MotionValue } from "motion";
import { beginConceptJourney, opensInNewTab } from "../../components/badges/conceptJourney.js";
import { revealOnView } from "../../motion/reveal.js";
import { prefersReducedMotion } from "./interactions.js";
import type { GalleryItem } from "./PosterGallery.js";
import "./retired.css";

/* Retired posters: a cardboard box of the prints that came off the wall.

   Hover a poster and it lifts. Click it, or grab it and drag left, and it
   comes up out of the box, turns to face you and lands whole on the left. Click
   it there and it blows up to fill the screen, turning into its page.

   The box and the prints share one 3D scene, so the box really does hide what
   is inside it. A print is placed by a handful of numbers (Print, below) and
   one function writes them as a transform. */

const ASSET = "/home/work/";
const CAM = { x: -22, y: -27 }; // how the box sits: seen from above, facing left
const TILT = 6; // prints lean back in the box
const SEAT = 0.25; // the back print stands this much of its height above the front one
const SOFT = { type: "spring", stiffness: 210, damping: 26 } as const;
const QUICK = { type: "spring", stiffness: 420, damping: 30 } as const;
const GRAB = 6; // px before a press counts as a drag
const PULL = 90; // px of drag that takes a print out (or puts it back)

type Print = {
  el: HTMLElement;
  /** 0 in the box, 1 flat on the left */
  out: MotionValue<number>;
  /** px up out of the box */
  rise: MotionValue<number>;
  /** px towards the front of the box */
  z: MotionValue<number>;
  /** the hand's drag, on screen */
  dx: MotionValue<number>;
  dy: MotionValue<number>;
  timers: number[];
  stop: () => void;
};

type Geo = {
  bay: { x: number; y: number };
  slot: { x: number; y: number };
  /** print size flat, and its scale in the box */
  w: number;
  h: number;
  inBox: number;
  box: { w: number; h: number; d: number };
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export default function RetiredPosters({ index, items }: { index: string; items: GalleryItem[] }) {
  const reduced = prefersReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const bayRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const burstRef = useRef<HTMLDivElement>(null);
  const prints = useRef(new Map<string, Print>());
  const geo = useRef<Geo | null>(null);
  const drag = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const swallowClick = useRef(false);

  // front of the box first; a print that has been out goes back in last
  const order = useRef(items.map((i) => i.id));
  const [out, setOut] = useState<string | null>(null);
  const outRef = useRef<string | null>(null);
  const [lifted, setLifted] = useState<string | null>(null);
  const [tip, setTip] = useState("");
  const [bursting, setBursting] = useState(false);

  const outItem = items.find((i) => i.id === out) ?? null;

  /* --- placing ------------------------------------------------------------- */
  const render = useCallback((p: Print) => {
    const g = geo.current;
    if (!g) return;
    const o = p.out.get();
    const back = 1 - o;
    // The further back, the higher it stands, so every print shows its top.
    const deep = (g.box.d * 0.37 - p.z.get()) / (g.box.d * 0.62);
    const rest = -g.h * g.inBox * (0.5 + SEAT * deep) - 3;
    p.el.style.transform =
      `translate3d(${lerp(g.bay.x, g.slot.x, o) + p.dx.get()}px, ${lerp(g.bay.y, g.slot.y, o) + p.dy.get()}px, 0)` +
      ` rotateX(${CAM.x * back}deg) rotateY(${CAM.y * back}deg)` +
      ` translate3d(0, ${rest * back - p.rise.get()}px, ${p.z.get() * back}px)` +
      ` rotateX(${TILT * back}deg) scale(${lerp(g.inBox, 1, o)})`;
  }, []);

  const depthOf = useCallback((id: string) => {
    const g = geo.current;
    if (!g) return 0;
    const at = order.current.indexOf(id);
    const front = g.box.d * 0.37;
    return front - (at * g.box.d * 0.62) / Math.max(1, order.current.length - 1);
  }, []);

  const register = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      if (!el) {
        prints.current.get(id)?.stop();
        prints.current.delete(id);
        return;
      }
      if (prints.current.get(id)?.el === el) return;
      const p = {
        el,
        out: motionValue(0), rise: motionValue(0), z: motionValue(0),
        dx: motionValue(0), dy: motionValue(0),
        timers: [],
      } as unknown as Print;
      const draw = () => render(p);
      const values = [p.out, p.rise, p.z, p.dx, p.dy];
      const subs = values.map((v) => v.on("change", () => frame.render(draw)));
      p.stop = () => {
        subs.forEach((u) => u());
        values.forEach((v) => v.stop());
        p.timers.forEach(window.clearTimeout);
      };
      prints.current.set(id, p);
    },
    [render]
  );
  // one stable ref callback per print
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const refFor = (id: string) => {
    if (!refs.current.has(id)) refs.current.set(id, register(id));
    return refs.current.get(id)!;
  };

  const to = useCallback(
    (v: MotionValue<number>, value: number, how: typeof SOFT | typeof QUICK = SOFT) => {
      if (reduced) v.jump(value);
      else animate(v, value, how);
    },
    [reduced]
  );

  /* The layout is CSS (.rp-slot and .rp-bay); this reads where it put them. */
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const slot = slotRef.current;
      const bay = bayRef.current;
      const view = viewRef.current;
      const box = boxRef.current;
      if (!slot || !bay || !view || !box) return;
      const w = slot.offsetWidth;
      const h = w * 1.25;
      const bw = Math.min(bay.offsetWidth * 0.62, bay.offsetHeight * 0.58, 350);
      const size = { w: bw, h: bw * 0.62, d: bw * 0.56 };
      const g: Geo = {
        w, h,
        bay: { x: bay.offsetLeft + bay.offsetWidth * 0.5, y: bay.offsetTop + bay.offsetHeight - bw * 0.22 },
        slot: { x: slot.offsetLeft + w / 2, y: slot.offsetTop + h / 2 },
        inBox: (bw * 0.86) / w,
        box: size,
      };
      geo.current = g;
      view.style.perspectiveOrigin = `${g.bay.x}px ${g.bay.y - size.h}px`;
      box.style.setProperty("--w", `${size.w}px`);
      box.style.setProperty("--h", `${size.h}px`);
      box.style.setProperty("--d", `${size.d}px`);
      box.style.transform = `translate3d(${g.bay.x}px, ${g.bay.y}px, 0) rotateX(${CAM.x}deg) rotateY(${CAM.y}deg)`;
      prints.current.forEach((p, id) => {
        p.el.style.width = `${w}px`;
        p.el.style.height = `${h}px`;
        p.el.style.margin = `${-h / 2}px 0 0 ${-w / 2}px`;
        p.z.jump(depthOf(id));
        render(p);
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [depthOf, render]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return revealOnView(
      Array.from(root.querySelectorAll<HTMLElement>(".enter")).map((el) => ({
        el,
        image: Array.from(el.querySelectorAll("img")),
      }))
    );
  }, []);

  /* --- in and out ---------------------------------------------------------- */
  const later = (p: Print, ms: number, run: () => void) => {
    if (reduced) run();
    else p.timers.push(window.setTimeout(run, ms));
  };
  const hush = (p: Print) => {
    p.timers.forEach(window.clearTimeout);
    p.timers = [];
  };

  const putBack = useCallback(
    (id: string) => {
      const p = prints.current.get(id);
      const g = geo.current;
      if (!p || !g) return;
      hush(p);
      order.current = [...order.current.filter((x) => x !== id), id];
      prints.current.forEach((q, other) => {
        if (other !== id) to(q.z, depthOf(other));
      });
      p.z.jump(depthOf(id));
      // over the rim first, then down
      to(p.rise, g.h * g.inBox * 0.95);
      to(p.out, 0);
      to(p.dx, 0);
      to(p.dy, 0);
      later(p, 430, () => to(p.rise, 0));
      if (outRef.current === id) {
        outRef.current = null;
        setOut(null);
      }
    },
    [depthOf, to]
  );

  const pull = useCallback(
    (id: string) => {
      const p = prints.current.get(id);
      const g = geo.current;
      if (!p || !g || outRef.current === id) return;
      if (outRef.current) putBack(outRef.current);
      hush(p);
      outRef.current = id;
      setOut(id);
      setLifted(null);
      // just enough to clear the rim: the back prints already stand higher
      const deep = (g.box.d * 0.37 - p.z.get()) / (g.box.d * 0.62);
      const clear = g.h * g.inBox * (0.72 - SEAT * deep);
      const already = p.rise.get() > clear * 0.6;
      to(p.rise, clear, QUICK);
      to(p.dy, 0);
      later(p, already ? 0 : 120, () => {
        to(p.out, 1);
        to(p.dx, 0);
      });
      later(p, already ? 60 : 200, () => to(p.rise, 0));
    },
    [putBack, to]
  );

  const step = (by: number) => {
    // through the prints as listed, wherever they are in the box
    const at = items.findIndex((i) => i.id === outRef.current);
    pull(items[(at + by + items.length) % items.length].id);
  };

  // Hover: up out of the box, enough to see what it is.
  useEffect(() => {
    const g = geo.current;
    if (!g) return;
    prints.current.forEach((p, id) => {
      if (id === out || drag.current?.id === id || p.out.get() > 0.02 || p.timers.length) return;
      to(p.rise, id === lifted ? g.h * g.inBox * 0.24 : 0, QUICK);
    });
  }, [lifted, out, to]);

  useEffect(() => {
    if (!out) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") putBack(out);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [out, putBack]);

  /* --- cursor chip, as on the wall above ----------------------------------- */
  const showTip = (on: boolean) => {
    const el = tipRef.current;
    if (el) animate(el, { opacity: on ? 1 : 0 }, reduced ? { duration: 0 } : { duration: 0.14 });
  };
  const moveTip = (e: React.PointerEvent, text: string) => {
    const el = tipRef.current;
    if (!el || e.pointerType !== "mouse") return;
    if (text !== tip) setTip(text);
    el.style.left = `${Math.min(e.clientX + 14, window.innerWidth - el.offsetWidth - 8)}px`;
    el.style.top = `${Math.min(e.clientY + 18, window.innerHeight - el.offsetHeight - 8)}px`;
  };
  const tipFor = (item: GalleryItem) => (outRef.current === item.id ? item.cta ?? "VIEW" : "PULL IT OUT");

  /* --- the hand ------------------------------------------------------------ */
  const onDown = (id: string, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    swallowClick.current = false;
    drag.current = { id, x: e.clientX, y: e.clientY, moved: false };
    // held from the press on, so a quick flick can't outrun the print
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (id: string, e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    const p = prints.current.get(id);
    const g = geo.current;
    if (!d || d.id !== id || !p || !g) return;
    const x = e.clientX - d.x;
    const y = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(x, y) < GRAB) return;
      d.moved = true;
      showTip(false);
      hush(p);
    }
    if (outRef.current === id) {
      p.dx.jump(x);
      p.dy.jump(y);
      return;
    }
    // Still in the box: any pull brings it up first, then it follows the hand.
    const far = Math.min(1, Math.hypot(x, y) / PULL);
    p.rise.jump(Math.max(p.rise.get(), g.h * g.inBox * lerp(0.24, 0.92, far)));
    p.dx.jump(x * far);
    p.dy.jump(Math.min(0, y * 0.2));
  };
  const onUp = (id: string, e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== id || !d.moved) return;
    swallowClick.current = true;
    const p = prints.current.get(id)!;
    const x = e.clientX - d.x;
    const y = e.clientY - d.y;
    if (e.type !== "pointercancel" && outRef.current === id && x > PULL) putBack(id);
    else if (e.type !== "pointercancel" && outRef.current !== id && (x < -PULL || y < -PULL)) pull(id);
    else {
      to(p.dx, 0);
      to(p.dy, 0);
      if (outRef.current !== id) to(p.rise, 0);
    }
  };

  /* --- the burst: the print fills the screen and becomes its page ----------- */
  const burst = (item: GalleryItem) => {
    const el = burstRef.current;
    const p = prints.current.get(item.id);
    const img = el?.querySelector<HTMLElement>(".rp-burst-print");
    const page = el?.querySelector<HTMLIFrameElement>("iframe");
    const go = () => {
      beginConceptJourney(new URL(item.href, window.location.href).pathname, { newTab: false });
      window.location.assign(item.href);
    };
    if (!el || !p || !img || reduced) return go();
    showTip(false);
    setBursting(true);
    // The page has been running since the print came out. Start it over while
    // the print still covers it, so the real one that follows picks up where
    // this leaves off. (It's cached by now.)
    let restarted = false;
    const restart = () => {
      if (restarted) return;
      restarted = true;
      try {
        page?.contentWindow?.location.reload();
      } catch {
        /* not ours to restart */
      }
    };
    const r = p.el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    img.style.left = `${r.left}px`;
    img.style.top = `${r.top}px`;
    img.style.width = `${r.width}px`;
    img.style.height = `${r.height}px`;
    const grow = Math.max(vw / r.width, vh / r.height) * 1.04;
    const mx = vw / 2 - (r.left + r.width / 2);
    const my = vh / 2 - (r.top + r.height / 2);
    el.style.visibility = "visible";
    p.el.style.visibility = "hidden";
    const fade = (from: number, at: number, till: number) => Math.min(1, Math.max(0, (from - at) / (till - at)));
    animate(0, 1, {
      duration: 0.85,
      ease: [0.7, 0, 0.16, 1],
      onUpdate: (t) => {
        if (t > 0.3) restart();
        el.style.clipPath = `inset(${r.top * (1 - t)}px ${(vw - r.right) * (1 - t)}px ${(vh - r.bottom) * (1 - t)}px ${r.left * (1 - t)}px)`;
        img.style.transform = `translate(${mx * t}px, ${my * t}px) scale(${lerp(1, grow, t)})`;
        img.style.opacity = `${1 - fade(t, 0.6, 0.99)}`;
        if (page) page.style.transform = `scale(${lerp(1.12, 1, t)})`;
      },
    }).then(go);
  };

  // Back button: the browser can bring this page back exactly as it was left.
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBursting(false);
      if (burstRef.current) burstRef.current.style.visibility = "hidden";
      prints.current.forEach((p) => (p.el.style.visibility = ""));
    };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("rp-lock", bursting);
    return () => document.documentElement.classList.remove("rp-lock");
  }, [bursting]);

  const onOpen = (item: GalleryItem, e: React.MouseEvent<HTMLAnchorElement>) => {
    const newTab = opensInNewTab(e);
    if (newTab || item.external) {
      if (!item.external) beginConceptJourney(new URL(item.href, window.location.href).pathname, { newTab });
      return; // the link does it
    }
    e.preventDefault();
    if (!bursting) burst(item);
  };
  const onPrintClick = (item: GalleryItem, e: React.MouseEvent<HTMLAnchorElement>) => {
    if (swallowClick.current) {
      swallowClick.current = false;
      e.preventDefault();
      return;
    }
    if (outRef.current === item.id) return onOpen(item, e);
    e.preventDefault();
    showTip(false);
    pull(item.id);
  };

  const link = (item: GalleryItem) =>
    item.external ? { href: item.href, target: "_blank", rel: "noreferrer" } : { href: item.href };
  const front = () => order.current.find((id) => id !== outRef.current)!;

  return (
    <div className="rp" ref={rootRef}>
      <h2 className="gl-placard rp-placard enter">
        <span className="gl-index">{index}</span>
        <span className="gl-placard-title">Retired posters</span>
      </h2>

      {/* data-out, not a class: the entrance adds its own class to this node,
          and React would wipe it on the next className change. */}
      <div className="rp-stage enter enter--slow" data-out={out ? "" : undefined} ref={stageRef}>
        {/* What's in the box. Also the keyboard's way in. */}
        <ul className="rp-list" aria-hidden={out ? true : undefined}>
          {items.map((item) => {
            const [name, ...what] = item.tag.split(" · ");
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={`rp-row${lifted === item.id ? " is-lifted" : ""}`}
                  tabIndex={out ? -1 : 0}
                  onClick={() => pull(item.id)}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setLifted(item.id)}
                  onPointerLeave={() => setLifted(null)}
                  onFocus={() => setLifted(item.id)}
                  onBlur={() => setLifted(null)}
                >
                  <span className="gl-name">{name}</span>
                  <span className="gl-meta">{what.join(" · ")}</span>
                  <span className="gl-desc">{item.title}</span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="rp-slot" ref={slotRef} aria-hidden="true" />

        <div className="rp-words" aria-live="polite">
          {outItem && (
            <div className="rp-words-in" key={outItem.id}>
              <span className="gl-name">{outItem.tag.split(" · ")[0]}</span>
              <span className="gl-meta">{outItem.tag.split(" · ").slice(1).join(" · ")}</span>
              <span className="gl-desc">{outItem.title}</span>
              <a className="rp-act rp-act--open" {...link(outItem)} onClick={(e) => onOpen(outItem, e)}>
                {outItem.cta ?? "View"}
              </a>
              <span className="rp-acts">
                <button type="button" className="rp-act" aria-label="Previous poster" onClick={() => step(-1)}>←</button>
                <button type="button" className="rp-act" aria-label="Next poster" onClick={() => step(1)}>→</button>
                <button type="button" className="rp-act" onClick={() => putBack(outItem.id)}>Put back</button>
              </span>
            </div>
          )}
        </div>

        <div className="rp-bay" ref={bayRef} aria-hidden="true" />

        <div className="rp-view" ref={viewRef}>
          <div className="rp-scene">
            <div
              className="rp-box"
              ref={boxRef}
              aria-hidden="true"
              onClick={() => {
                showTip(false);
                pull(front());
              }}
              onPointerMove={(e) => {
                if (e.pointerType !== "mouse") return;
                setLifted(front());
                moveTip(e, "PULL ONE OUT");
              }}
              onPointerEnter={(e) => e.pointerType === "mouse" && showTip(true)}
              onPointerLeave={() => {
                setLifted(null);
                showTip(false);
              }}
            >
              <span className="rp-floor" />
              <span className="rp-face rp-face--back" />
              <span className="rp-face rp-face--left" />
              <span className="rp-face rp-face--right"><i className="rp-handle" /></span>
              <span className="rp-face rp-face--front">
                <span className="rp-ink">
                  Retired<br />posters
                </span>
                <span className="rp-ink rp-ink--small">{items.length} prints</span>
              </span>
              <span className="rp-flap rp-flap--back" />
              <span className="rp-flap rp-flap--left" />
              <span className="rp-flap rp-flap--right" />
              <span className="rp-flap rp-flap--front" />
            </div>

            {items.map((item) => (
              <a
                key={item.id}
                ref={refFor(item.id)}
                className={`rp-print${out === item.id ? " is-out" : ""}`}
                {...link(item)}
                tabIndex={-1}
                aria-hidden="true"
                draggable={false}
                onClick={(e) => onPrintClick(item, e)}
                onPointerDown={(e) => onDown(item.id, e)}
                onPointerMove={(e) => {
                  onMove(item.id, e);
                  moveTip(e, tipFor(item));
                }}
                onPointerUp={(e) => onUp(item.id, e)}
                onPointerCancel={(e) => onUp(item.id, e)}
                onPointerEnter={(e) => {
                  if (e.pointerType !== "mouse") return;
                  if (outRef.current !== item.id) setLifted(item.id);
                  showTip(true);
                }}
                onPointerLeave={() => {
                  setLifted(null);
                  showTip(false);
                }}
              >
                <img src={`${ASSET}${item.id}-poster.webp`} alt="" draggable={false} decoding="async" />
              </a>
            ))}
          </div>
        </div>
      </div>

      {typeof document !== "undefined" &&
        createPortal(
          <>
            <span className="deck-tooltip wt-tip" aria-hidden="true" ref={tipRef}>
              {tip}
            </span>
            {/* The page loads behind the scenes as soon as its print is out, so
                it is ready to be what the print turns into. */}
            {outItem && !outItem.external && !reduced && (
              <div className="rp-burst" ref={burstRef} key={outItem.id} aria-hidden="true">
                <iframe src={outItem.href} title="" tabIndex={-1} />
                <img className="rp-burst-print" src={`${ASSET}${outItem.id}-poster.webp`} alt="" />
              </div>
            )}
          </>,
          document.body
        )}
    </div>
  );
}
