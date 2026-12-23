/* MOCK: every poster, in the order the spread shows them. */

export type Poster = { id: string; name: string; href: string; external?: boolean };

export const POSTERS: Poster[] = [
  { id: "surprise-rail", name: "Personalized Descriptions", href: "/personalized-descriptions/" },
  { id: "textile", name: "Textile", href: "/textile/" },
  { id: "origami-motion", name: "Origami Motion", href: "/origami-motion/" },
  { id: "surprise-eye", name: "Surprise Rail", href: "/surprise-rail/" },
  { id: "mixr", name: "Mixr", href: "/mixr/" },
  { id: "pinnables", name: "Pinnables", href: "https://github.com/prlakshm/pinnables", external: true },
  { id: "figma-sound", name: "Figma Sound", href: "/figma/" },
  { id: "codex-bookmarks", name: "Codex Bookmarks", href: "/codex/" },
];
