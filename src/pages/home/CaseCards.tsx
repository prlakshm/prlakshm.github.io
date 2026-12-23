import { useEffect, useRef, useState } from "react";
import { revealOnView } from "../../motion/reveal.js";
import { prefersReducedMotion } from "./interactions.js";
import { ExternalArrow } from "./WtNav.js";
import { POSTERS, type Poster } from "./posters.js";
import "./gallery.css";
import "./cases.css";

/* MOCK (#/?cards=cases): the homepage for someone with ten seconds.
   Four case studies as square white cards, drawn like the folder at the end of
   the Textile case study: thin gray line, soft corners, the picture set just
   inside, and the gallery's own museum label under it; then every poster in one open spread, all in view at once. */

type CaseCard = {
  id: string;
  name: string;
  meta: string;
  /** What it is, then the result. The numbers come from the case studies. */
  line: string;
  href: string;
  image: string;
  size: [number, number];
  /** Drawn inside a device, straight on the card. The phone is the one from
      Mixr's case study; the TV is made of the same metal. */
  device?: "phone" | "tv";
  alt: string;
};

const CASES: CaseCard[] = [
  {
    id: "personalized-descriptions",
    name: "Personalized Descriptions",
    meta: "HBO Max · 2025",
    line: "Designing AI agents to write descriptions for 128M viewers",
    href: "/personalized-descriptions/",
    image: "/personalized-descriptions/art/tv.webp?v=4",
    size: [1596, 896],
    device: "tv",
    alt: "The HBO Max TV home screen featuring House of the Dragon, with its description circled.",
  },
  {
    id: "textile",
    name: "Textile",
    meta: "Figma shader · 2026",
    line: "Turning layers into cross stitch or quilt patterns, 400+ users",
    href: "/textile/",
    image: "/textile/art/hero-split.webp?v=3",
    size: [1024, 586],
    alt: "A swan painting beside the same painting in cross stitch and in quilt.",
  },
  {
    id: "origami-motion",
    name: "Origami Motion",
    meta: "Figma plugin · 2026",
    line: "Folding frames into origami shapes, 4.4K+ views on X",
    href: "/origami-motion/",
    image: "/home/work/wide/origami-four.webp",
    size: [1280, 720],
    alt: "Four origami shapes in a grid: a plane, a bird, a present and a capybara.",
  },
  {
    id: "mixr",
    name: "Mixr",
    meta: "iOS DJ app · 2026",
    line: "Building a DJ app for beginners, live on App Store",
    href: "/mixr/",
    image: "/home/work/wide/mixr-two-tracks.jpg",
    size: [1900, 874],
    device: "phone",
    alt: "Mixr on iPhone: two songs, STAY and Heat Waves, on the timeline as colored waveforms, with effects below.",
  },
];

function Card({ item }: { item: CaseCard }) {
  return (
    <a className="cc-card enter" href={item.href}>
      <span className="cc-stage">
        <span className={`cc-shot${item.device ? ` cc-shot--${item.device}` : ""}`}>
          <img src={item.image} width={item.size[0]} height={item.size[1]} alt={item.alt} decoding="async" />
        </span>
      </span>
      <span className="gl-label">
        <span className="gl-name">{item.name}</span>
        <span className="gl-meta">{item.meta}</span>
        <span className="gl-desc">{item.line}</span>
      </span>
    </a>
  );
}

export default function CaseCards({ boxed = false }: { boxed?: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null);
  // the poster being pulled out of the box: its name goes on the box's label
  const [picked, setPicked] = useState<Poster | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const spread = root.querySelector<HTMLElement>(".ps-spread");
    return revealOnView(
      Array.from(root.querySelectorAll<HTMLElement>(".enter")).map((el) => ({
        el,
        image: el === spread ? Array.from(el.querySelectorAll("img")) : el.querySelector("img"),
      }))
    );
  }, []);

  /* The posters wait in one stack and spread once, when the row is properly on
     screen. After that they hold still. */
  useEffect(() => {
    const spread = rootRef.current?.querySelector<HTMLElement>(".ps-spread");
    if (!spread) return;
    if (prefersReducedMotion()) {
      spread.classList.add("is-open");
      return;
    }
    let timer = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        io.disconnect();
        // a beat to see the stack first
        timer = window.setTimeout(() => spread.classList.add("is-open"), 380);
      },
      { threshold: 0.5 }
    );
    io.observe(spread);
    return () => {
      io.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div className="cc" ref={rootRef}>
      <h2 className="gl-placard">
        <span className="gl-index">01</span>
        <span className="gl-placard-title">Case studies</span>
      </h2>
      <div className="cc-grid">
        {CASES.map((item) => (
          <Card key={item.id} item={item} />
        ))}
      </div>

      <h2 className="gl-placard ps-placard">
        <span className="gl-index">02</span>
        <span className="gl-placard-title">Posters</span>
      </h2>
      <div className={boxed ? "bx" : undefined}>
        <ul className="ps-spread enter enter--slow">
          {POSTERS.map((p, i) => (
            <li
              key={p.id}
              className="ps-item"
              onPointerEnter={() => setPicked(p)}
              onPointerLeave={() => setPicked(null)}
              onFocus={() => setPicked(p)}
              onBlur={() => setPicked(null)}
              /* -1 at the left end, 1 at the right: the fan's lean and dip */
              style={{ "--i": i, "--t": ((i / (POSTERS.length - 1)) * 2 - 1).toFixed(3) } as React.CSSProperties}
            >
              <a
                className="ps-print"
                href={p.href}
                aria-label={p.name}
                {...(p.external ? { target: "_blank", rel: "noreferrer" } : {})}
              >
                <img src={`/home/work/${p.id}-poster.webp`} alt="" decoding="async" />
                <span className="ps-name" aria-hidden="true">
                  {p.name}
                  {p.external && <ExternalArrow />}
                </span>
              </a>
            </li>
          ))}
        </ul>
        {boxed && (
          <div className="bx-front" aria-hidden="true">
            <span className="bx-label">
              {picked ? picked.name : `All ${POSTERS.length} posters`}
              {picked?.external && <ExternalArrow />}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
