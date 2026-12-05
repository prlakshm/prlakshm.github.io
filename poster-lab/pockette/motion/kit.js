// Shared kit for the Pockette motion prototypes (glass.html, play.html).
// Phone frames at iPhone 17 size (402 × 874 pt), the icon's card-petal flower, cards with the
// app's art, the Figma pearl glass, and a Replay button per tile. Motion is window.Motion.
const K = (() => {
  const PETAL = ['#7EB5E0', '#94C0EA', '#B3C3EF', '#C6C6EE', '#BFDCEB', '#B6E3DA'];
  const PETAL_STOPS = [0, .2, .42, .62, .82, 1];
  const INK = '#111111', GRAY = '#6B6B6B', PAGE = '#FAFAFA', PEARL = '#F2F3F5', POLLEN = '#EBD477';
  // Card art from the app (Assets.xcassets), with the tint used for each card's edge.
  const CARDS = [
    { art: 'C1', tint: '#E0C1DE', name: 'Noa Whitfield', bio: 'makes mugs, breaks hearts' },
    { art: 'C2', tint: '#BCC8EE', name: 'Theo Marsh', bio: 'kerning enthusiast' },
    { art: 'C3', tint: '#BFE2D0', name: 'Maya Ortiz', bio: 'draws buildings, mostly' },
    { art: 'C4', tint: '#F1DFA8', name: 'Juno Park', bio: 'small press, big feelings' },
    { art: 'C5', tint: '#CEC0F0', name: 'Sol Bakery', bio: 'carbs are a love language' },
    { art: 'C6', tint: '#F4C4B0', name: 'Kai Nakamura', bio: 'flowers for every mood' },
    { art: 'C7', tint: '#A9BCDD', name: 'Ruby Chen', bio: 'plays it loud on Saturdays' },
    { art: 'C12', tint: '#C7E2E3', name: 'Wren Abbott', bio: 'letterpress and paper goods' },
  ];
  const base = new URL('.', document.currentScript.src).href;
  let uid = 0;

  const css = `
  @font-face{font-family:Onest;src:url(${base}vendor/Onest-Variable.ttf);font-weight:100 900}
  @font-face{font-family:'Instrument Serif';font-style:italic;src:url(${base}vendor/InstrumentSerif-Italic.ttf)}
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#E9EAEC;font-family:Onest,system-ui;color:${INK};padding:48px 56px 80px}
  h1{font-weight:600;font-size:28px;letter-spacing:-.01em}
  .lede{color:${GRAY};font-size:15px;line-height:1.45;max-width:820px;margin:8px 0 36px}
  .grid{display:flex;flex-wrap:wrap;gap:44px}
  .tile{width:402px}
  .tile h2{font-size:12px;font-weight:600;letter-spacing:.2em;text-transform:uppercase;margin-bottom:6px}
  .tile p{font-size:13px;line-height:1.45;color:${GRAY};min-height:58px;margin-bottom:12px}
  .phone{position:relative;width:402px;height:874px;border-radius:56px;overflow:hidden;background:${PAGE};
    box-shadow:0 30px 60px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.06);isolation:isolate}
  .status{position:absolute;top:0;left:0;right:0;height:54px;z-index:50;pointer-events:none;
    font:600 17px -apple-system,system-ui;display:flex;align-items:center;padding:6px 44px 0}
  .status .island{position:absolute;left:50%;top:11px;width:124px;height:36px;margin-left:-62px;border-radius:20px;background:#000}
  .status .icons{margin-left:auto;font-size:12px;letter-spacing:1px}
  .homebar{position:absolute;bottom:8px;left:50%;width:136px;height:5px;margin-left:-68px;border-radius:3px;background:#111;z-index:50}
  .controls{display:flex;gap:8px;margin-top:14px}
  .btn{font:500 14px Onest;padding:10px 16px;border-radius:22px;border:0;cursor:pointer;color:${INK}}
  .glass{background:linear-gradient(135deg,rgba(255,255,255,.86),rgba(255,255,255,.55) 42%,rgba(255,255,255,.55) 58%,rgba(255,255,255,.8));
    box-shadow:0 10px 30px rgba(0,0,0,.08),0 1px 3px rgba(0,0,0,.06),inset 0 1px 0 rgba(255,255,255,.95),inset 0 -1px 0 rgba(0,0,0,.04);
    backdrop-filter:blur(18px) saturate(1.2);-webkit-backdrop-filter:blur(18px) saturate(1.2)}
  /* The final pill (Figma 264:382, the app's FigmaPillGlass): "Get the Pockette app",
     "Import a card", "Scan a code". Drawn, not backdrop glass. Bottom to top: the two drop
     shadows outside AND seen through the pill (flat 6% + the blurred 8% pool, low in the
     middle), the white fill at 20%, the glow inside the bottom and right edges, the white rim. */
  .pillglass{position:relative;overflow:hidden;isolation:isolate;background:rgba(0,0,0,.06);
    box-shadow:0 10px 30px rgba(0,0,0,.08),0 1px 3px rgba(0,0,0,.06)}
  .pillglass::before{content:'';position:absolute;inset:0;z-index:-2;border-radius:inherit;background:rgba(0,0,0,.08);
    filter:blur(17.5px);transform:translateY(10px)}
  .pillglass::after{content:'';position:absolute;inset:0;z-index:-1;border-radius:inherit;
    background:linear-gradient(135deg,rgba(255,255,255,.172),rgba(255,255,255,.11) 42%,rgba(255,255,255,.11) 58%,rgba(255,255,255,.16));
    box-shadow:inset 0 0 0 1px rgba(255,255,255,.92),inset 0 -1.5px 0 rgba(0,0,0,.035),
      inset -5px -6px 7px -3px rgba(255,255,255,.42),inset 0 4px 5px -3px rgba(0,0,0,.02)}
  .chip{display:inline-block;font:600 10px Onest;letter-spacing:.14em;text-transform:uppercase;padding:4px 9px;border-radius:10px;margin:0 0 8px}
  .chip.final{background:#111;color:#fff}
  .chip.proto{background:rgba(0,0,0,.07);color:${GRAY}}
  .caps{font-weight:600;font-size:12px;letter-spacing:.24em;text-transform:uppercase}
  .serif{font-family:'Instrument Serif';font-style:italic;font-weight:400}
  .card{position:absolute;border-radius:7.5%/11.8%;will-change:transform}
  .card .edge{position:absolute;inset:0;border-radius:inherit;transform:translateY(3.2%)}
  .card .face{position:absolute;inset:0;border-radius:inherit;background-size:cover;background-position:center}
  .card .shadow{position:absolute;left:8%;right:8%;bottom:-16%;height:9%;border-radius:50%;background:rgba(0,0,0,.16);filter:blur(8px)}
  `;
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);

  /** The icon's flower as SVG: five card petals in the petal gradient, white edges, pollen eye.
   *  Geometry from the 1024 icon: petal 236×300, rx 46, radius 212, edge 14; eye 104 / 70. */
  function flower(size = 120, { petals = 5, eye = true, solid = null, tilt = 0 } = {}) {
    const id = 'g' + (++uid);
    const stops = PETAL.map((c, i) => `<stop offset="${PETAL_STOPS[i]}" stop-color="${c}"/>`).join('');
    let g = '';
    for (let i = 0; i < petals; i++) {
      const a = i * 360 / petals;
      g += `<g transform="translate(512 512) rotate(${a}) rotate(${tilt} 0 -212)"><rect x="-118" y="-362" width="236" height="300" rx="46"
        fill="${solid || `url(#${id})`}" stroke="#fff" stroke-width="14"/></g>`;
    }
    if (eye) g += `<circle cx="512" cy="512" r="104" fill="#fff"/><circle cx="512" cy="512" r="70" fill="${POLLEN}"/>`;
    return `<svg width="${size}" height="${size}" viewBox="0 0 1024 1024" style="overflow:visible;display:block">
      <defs><linearGradient id="${id}" x1="0" y1="1" x2="1" y2="0">${stops}</linearGradient></defs>${g}</svg>`;
  }

  /** One petal on its own (for petals that fly separately). */
  function petal(w = 40) {
    const id = 'p' + (++uid);
    const stops = PETAL.map((c, i) => `<stop offset="${PETAL_STOPS[i]}" stop-color="${c}"/>`).join('');
    return `<svg width="${w}" height="${w * 300 / 236}" viewBox="-7 -7 250 314" style="overflow:visible;display:block">
      <defs><linearGradient id="${id}" x1="0" y1="1" x2="1" y2="0">${stops}</linearGradient></defs>
      <rect x="0" y="0" width="236" height="300" rx="46" fill="url(#${id})" stroke="#fff" stroke-width="14"/></svg>`;
  }

  /** A card element: art face, tinted edge underneath, soft float shadow. Width in pt. */
  function card(c, w, { shadow = true } = {}) {
    const el = document.createElement('div');
    el.className = 'card';
    el.style.width = w + 'px'; el.style.height = (w * 177 / 280) + 'px';
    el.innerHTML = `${shadow ? '<div class="shadow"></div>' : ''}<div class="edge" style="background:${shade(c.tint, .82)}"></div>
      <div class="face" style="background-image:url(${base}cards/${c.art}.png)"></div>`;
    return el;
  }
  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const ch = s => Math.round(((n >> s) & 255) * k).toString(16).padStart(2, '0');
    return '#' + ch(16) + ch(8) + ch(0);
  }

  /** A tile with a titled phone and Replay; `run(phone)` builds and plays the scene. */
  const STATUS = { final: 'Final · in the app', proto: 'Prototype · awaiting edits' };
  function tile(grid, { title, note, bg = PAGE, run, extra = [], status = null }) {
    const t = document.createElement('div'); t.className = 'tile';
    t.innerHTML = `${status ? `<div class="chip ${status}">${STATUS[status]}</div>` : ''}<h2>${title}</h2><p>${note}</p><div class="phone" style="background:${bg}"></div>
      <div class="controls"><button class="btn glass" data-r>Replay</button></div>`;
    grid.appendChild(t);
    const phone = t.querySelector('.phone'), controls = t.querySelector('.controls');
    let stop = null;
    const play = (opts = {}) => {
      if (stop) try { stop(); } catch (e) {}
      phone.innerHTML = `<div class="status"><span>9:41</span><div class="island"></div><span class="icons">▮▮▮ ◠ ▭</span></div><div class="homebar"></div>`;
      stop = run(phone, opts) || null;
    };
    t.querySelector('[data-r]').onclick = () => play();
    for (const b of extra) {
      const el = document.createElement('button'); el.className = 'btn glass'; el.textContent = b.label;
      el.onclick = () => b.onClick ? b.onClick(phone, play) : play(b.opts);
      controls.appendChild(el);
    }
    play();
    return { phone, play };
  }

  const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
  const add = (parent, html, style = {}) => { const n = el(html); Object.assign(n.style, style); parent.appendChild(n); return n; };
  const rand = (a, b) => a + Math.random() * (b - a);
  // Where things sit on a card page in the app (CardPage.swift, iPhone 17): the 296 pt card's
  // face top 275 pt down, "Drag to spin" 24 pt under its float, the chevron near the bottom.
  const PAGE_CARD = { w: 296, x: 53, y: 275, hintY: 532, chevronY: 802 };
  const SPIN = `<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="${GRAY}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 7a5 5 0 0 1 8.6-3.5M12 7a5 5 0 0 1-8.6 3.5"/><path d="M10.9 1.2v2.5H8.4M3.1 12.8v-2.5h2.5"/></svg>`;
  /** The open card page's quiet furniture: "Drag to spin" and the swipe chevron. */
  function pageHints(parent) {
    return [
      add(parent, `<div style="position:absolute;left:0;right:0;top:${PAGE_CARD.hintY}px;height:18px;display:flex;gap:6px;align-items:center;justify-content:center;font:500 13px Onest;color:${GRAY}">${SPIN}Drag to spin</div>`),
      add(parent, `<div style="position:absolute;left:189px;top:${PAGE_CARD.chevronY}px;width:24px;height:24px;display:flex;align-items:center;justify-content:center"><svg width="14" height="8" viewBox="0 0 14 8"><path d="M1.5 1.5 7 6.5l5.5-5" fill="none" stroke="${GRAY}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`),
    ];
  }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('reduce');

  return { flower, petal, card, CARDS, PAGE_CARD, pageHints, tile, el, add, rand, reduce, INK, GRAY, PAGE, PEARL, POLLEN, PETAL, shade };
})();
